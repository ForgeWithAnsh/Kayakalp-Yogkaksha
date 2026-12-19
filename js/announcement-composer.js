import {
    createAnnouncement, unloadAnnouncementMedia, updateAnnouncement, uploadAnnouncementMedia
} from "./announcement-data.js";
import { announcementTemplates, canEditAnnouncement } from "./announcement-options.js";
import {
    announcementContent, announcementDraftMarkup, bindAnnouncementSend, plainAnnouncementText
} from "./announcement-draft.js";
import { describeFirebaseFailure } from "./firebase-errors.js";

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function encodeAnnouncementImage(bitmap, maxDimension, quality) {
    const scale = Math.min(1, maxDimension / bitmap.width, maxDimension / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not compress this photo."));
    }, "image/jpeg", quality));
}

async function makeAnnouncementImageVariants(file) {
    const bitmap = await createImageBitmap(file);
    try {
        const full = file.type === "image/gif" ? file : await encodeAnnouncementImage(bitmap, 1440, 0.82);
        const preview = await encodeAnnouncementImage(bitmap, 480, 0.64);
        return { full, preview };
    } finally {
        bitmap.close();
    }
}

export function initializeAnnouncementComposer(uid, { isAdmin = false } = {}) {
    const byId = (id) => document.getElementById(id);
    const editor = byId("announcementEditor");
    const form = byId("announcementForm");
    const draft = byId("announcementDraft");
    const submit = byId("sendAnnouncementButton");
    const cancel = byId("cancelAnnouncementButton");
    const templatesButton = byId("announcementTemplatesButton");
    const templates = byId("announcementTemplates");
    const mediaTools = byId("announcementMediaTools");
    const mic = byId("recordAnnouncement");
    const camera = byId("announcementCameraButton");
    const photos = byId("attachAnnouncementPhoto");
    const photoInput = byId("announcementPhotoInput");
    const cameraInput = byId("announcementCameraInput");
    const cameraDialog = byId("announcementCameraDialog");
    const cameraPreview = byId("announcementCameraPreview");
    const cameraStatus = byId("announcementCameraStatus");
    const capturePhoto = byId("captureAnnouncementPhoto");
    const preview = byId("announcementDraftMedia");
    const status = byId("announcementFormStatus");
    const formatToolbar = byId("announcementFormatToolbar");
    const blobs = new Map();
    const imagePreviews = new Map();
    const urls = new Map();
    let existingMedia = {};
    let editing;
    let recorder;
    let waitingForMic = false;
    let processingImage = false;
    let saving = false;
    let cameraStream;
    let cameraSession = 0;
    let savedRange;
    const canEdit = (announcement) => isAdmin || canEditAnnouncement(announcement, uid);

    editor.hidden = false;

    function resizeDraft() {
        draft.style.height = "auto";
        draft.style.height = Math.min(draft.scrollHeight, 150) + "px";
    }

    function showTemplates(open) {
        templates.hidden = !open;
        templatesButton.setAttribute("aria-expanded", String(open));
    }

    function refreshControls() {
        const hasText = Boolean(draft.textContent.trim());
        const hasMedia = Boolean(blobs.size || Object.keys(existingMedia).length);
        const recording = Boolean(recorder);
        const busy = saving || waitingForMic || processingImage;
        templatesButton.hidden = hasText || hasMedia || recording;
        mediaTools.hidden = hasText || hasMedia;
        if (recording) mediaTools.hidden = false;
        camera.hidden = photos.hidden = recording;
        submit.hidden = !(hasText || hasMedia) || recording;
        submit.disabled = busy || recording;
        draft.contentEditable = String(!(busy || recording));
        draft.setAttribute("aria-disabled", String(busy || recording));
        draft.dataset.empty = String(!draft.textContent.trim());
        for (const control of [templatesButton, camera, photos, photoInput, cameraInput, cancel]) control.disabled = busy || recording;
        mic.disabled = busy;
        cancel.hidden = !editing;
        mic.dataset.recording = String(recording);
        mic.setAttribute("aria-label", recording ? "Stop recording" : "Record voice message");
        mic.title = recording ? "Stop recording" : "Record voice message";
        if (templatesButton.hidden) showTemplates(false);
    }

    function renderDraftMedia() {
        const items = [];
        for (const kind of ["image", "audio"]) {
            const blob = blobs.get(kind);
            const oldUrl = urls.get(kind);
            if (oldUrl) URL.revokeObjectURL(oldUrl);
            urls.delete(kind);
            if (!blob && !existingMedia[kind]) continue;
            const row = document.createElement("div");
            row.className = "announcement-actions announcement-draft-attachment";
            const label = document.createElement("span");
            label.textContent = kind === "audio" ? "Voice message" : "Photo";
            row.append(label);
            if (blob) {
                const url = URL.createObjectURL(blob);
                urls.set(kind, url);
                const media = document.createElement(kind === "audio" ? "audio" : "img");
                media.src = url;
                if (kind === "audio") media.controls = true;
                else media.alt = "Selected photo";
                row.append(media);
            }
            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "Remove";
            remove.addEventListener("click", () => {
                if (saving || recorder || waitingForMic || processingImage) return;
                blobs.delete(kind);
                if (kind === "image") {
                    imagePreviews.delete("imagePreview");
                    delete existingMedia.imagePreview;
                }
                delete existingMedia[kind];
                renderDraftMedia();
                refreshControls();
            });
            row.append(remove);
            items.push(row);
        }
        preview.replaceChildren(...items);
    }

    function stopCamera() {
        cameraSession++;
        cameraStream?.getTracks().forEach((track) => track.stop());
        cameraStream = undefined;
        cameraPreview.srcObject = null;
        capturePhoto.disabled = true;
    }

    function reset() {
        if (recorder) {
            recorder.onstop = null;
            recorder.onerror = null;
            recorder.stream.getTracks().forEach((track) => track.stop());
            if (recorder.state !== "inactive") recorder.stop();
        }
        recorder = undefined;
        form.reset();
        draft.innerHTML = "";
        formatToolbar.hidden = true;
        savedRange = undefined;
        editing = undefined;
        existingMedia = {};
        blobs.clear();
        imagePreviews.clear();
        status.textContent = "";
        showTemplates(false);
        renderDraftMedia();
        resizeDraft();
        refreshControls();
    }

    function edit(announcement) {
        if (saving || recorder || waitingForMic || !canEdit(announcement)) return;
        if ((draft.textContent.trim() || blobs.size || editing) && !window.confirm("Discard the current draft?")) return;
        reset();
        editing = announcement;
        draft.innerHTML = announcementDraftMarkup(announcement);
        existingMedia = { ...announcement.media };
        renderDraftMedia();
        resizeDraft();
        refreshControls();
        draft.focus();
    }

    for (const [templateTitle, text] of announcementTemplates) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = templateTitle;
        button.addEventListener("click", () => {
            if (saving || recorder || waitingForMic) return;
            if (draft.textContent.trim() && !window.confirm("Replace the current draft with this template?")) return;
            draft.textContent = templateTitle + "\n" + text;
            showTemplates(false);
            resizeDraft();
            refreshControls();
            draft.focus();
        });
        templates.append(button);
    }
    templatesButton.addEventListener("click", () => showTemplates(templates.hidden));
    function captureDraftSelection() {
        const selection = window.getSelection();
        const inDraft = selection?.rangeCount && draft.contains(selection.anchorNode) && draft.contains(selection.focusNode);
        if (inDraft && !selection.isCollapsed && selection.toString().trim()) {
            savedRange = selection.getRangeAt(0).cloneRange();
            formatToolbar.hidden = false;
            updateFormatButtons();
        } else if (!formatToolbar.contains(document.activeElement)) {
            savedRange = undefined;
            formatToolbar.hidden = true;
        }
    }
    document.addEventListener("selectionchange", captureDraftSelection);
    function matchesFormat(element, kind) {
        if (kind === "bigger") return element.matches("span.announcement-text-bigger");
        return kind === "bold" ? ["B", "STRONG"].includes(element.tagName)
            : kind === "italic" ? ["I", "EM"].includes(element.tagName)
                : ["S", "STRIKE", "DEL"].includes(element.tagName);
    }
    function selectionIsFormatted(range, kind) {
        const contents = range.cloneContents();
        const walker = document.createTreeWalker(contents, NodeFilter.SHOW_TEXT);
        let found = false;
        let allFormatted = true;
        while (walker.nextNode()) {
            const textNode = walker.currentNode;
            if (!textNode.textContent.length) continue;
            found = true;
            let parent = textNode.parentElement;
            let formatted = false;
            while (parent && parent !== contents) {
                if (matchesFormat(parent, kind)) { formatted = true; break; }
                parent = parent.parentElement;
            }
            if (!formatted) { allFormatted = false; break; }
        }
        return found && allFormatted;
    }
    function updateFormatButtons() {
        if (!savedRange) return;
        for (const button of formatToolbar.querySelectorAll("[data-format]")) {
            const active = selectionIsFormatted(savedRange, button.dataset.format);
            button.setAttribute("aria-pressed", String(active));
        }
    }
    function unwrapFormat(root, kind) {
        const selectors = {
            bold: "b, strong", italic: "i, em", strikethrough: "s, strike, del",
            bigger: "span.announcement-text-bigger"
        };
        for (const element of root.querySelectorAll(selectors[kind])) {
            element.replaceWith(...element.childNodes);
        }
    }
    function formatSelection(kind) {
        if (!savedRange || !draft.contains(savedRange.commonAncestorContainer)) return;
        const range = savedRange.cloneRange();
        if (range.collapsed || !range.toString().trim()) return;
        const removeFormat = selectionIsFormatted(range, kind);
        const fragment = range.extractContents();
        unwrapFormat(fragment, kind);
        if (!removeFormat) {
            const wrapper = document.createElement(kind === "bold" ? "strong"
            : kind === "italic" ? "em" : kind === "strikethrough" ? "s" : "span");
            if (kind === "bigger") wrapper.className = "announcement-text-bigger";
            wrapper.append(fragment);
            range.insertNode(wrapper);
            range.selectNodeContents(wrapper);
        } else {
            const nodes = [...fragment.childNodes];
            range.insertNode(fragment);
            if (nodes.length) {
                range.setStartBefore(nodes[0]);
                range.setEndAfter(nodes[nodes.length - 1]);
            }
        }
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
        updateFormatButtons();
        draft.focus({ preventScroll: true });
        draft.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "format" }));
    }
    for (const button of formatToolbar.querySelectorAll("[data-format]")) {
        button.addEventListener("pointerdown", (event) => event.preventDefault());
        button.addEventListener("click", () => formatSelection(button.dataset.format));
    }
    draft.addEventListener("input", () => {
        if (plainAnnouncementText(draft.innerHTML).length > 2000) {
            draft.textContent = plainAnnouncementText(draft.innerHTML).slice(0, 2000);
            const selection = window.getSelection();
            selection.selectAllChildren(draft);
            selection.collapseToEnd();
        }
        resizeDraft();
        refreshControls();
    });
    cancel.addEventListener("click", () => {
        if (!saving && !recorder && !waitingForMic && window.confirm("Discard this edit?")) reset();
    });

    async function stagePhoto(file) {
        if (!file) return;
        if (!imageTypes.has(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
            status.textContent = "Choose a JPG, PNG, WebP, or GIF up to 10 MB.";
            return;
        }
        processingImage = true;
        status.textContent = "Preparing photo preview…";
        refreshControls();
        try {
            const variants = await makeAnnouncementImageVariants(file);
            blobs.set("image", variants.full);
            imagePreviews.set("imagePreview", variants.preview);
            delete existingMedia.imagePreview;
            status.textContent = "Photo optimized for quicker loading.";
            renderDraftMedia();
        } catch (error) {
            status.textContent = error.message || "Could not prepare this photo. Try another image.";
        } finally {
            processingImage = false;
            refreshControls();
        }
    }

    photos.addEventListener("click", () => photoInput.click());
    for (const input of [photoInput, cameraInput]) {
        input.addEventListener("change", () => {
            const file = input.files[0];
            input.value = "";
            void stagePhoto(file);
        });
    }

    camera.addEventListener("click", async () => {
        if (!cameraDialog.showModal) {
            cameraInput.click();
            return;
        }
        cameraStatus.textContent = "Opening camera…";
        cameraDialog.showModal();
        const session = ++cameraSession;
        if (!navigator.mediaDevices?.getUserMedia) {
            cameraStatus.textContent = "Camera preview is unavailable. Try the device camera.";
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
            if (session !== cameraSession || !cameraDialog.open) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            cameraStream = stream;
            cameraPreview.srcObject = stream;
            await cameraPreview.play();
            if (session !== cameraSession) return;
            capturePhoto.disabled = false;
            cameraStatus.textContent = "";
        } catch {
            if (session !== cameraSession) return;
            stopCamera();
            cameraStatus.textContent = "Could not open the camera. Check permission or try the device camera.";
        }
    });
    cameraDialog.addEventListener("close", stopCamera);
    byId("closeAnnouncementCamera").addEventListener("click", () => cameraDialog.close());
    byId("useDeviceCamera").addEventListener("click", () => {
        cameraDialog.close();
        cameraInput.click();
    });
    capturePhoto.addEventListener("click", () => {
        if (!cameraPreview.videoWidth || !cameraPreview.videoHeight) return;
        const canvas = document.createElement("canvas");
        canvas.width = cameraPreview.videoWidth;
        canvas.height = cameraPreview.videoHeight;
        canvas.getContext("2d").drawImage(cameraPreview, 0, 0);
        const session = cameraSession;
        canvas.toBlob((blob) => {
            if (session !== cameraSession || !cameraDialog.open) return;
            if (!blob) {
                cameraStatus.textContent = "Could not capture the photo. Try again.";
                return;
            }
            void stagePhoto(blob);
            cameraDialog.close();
        }, "image/jpeg", 0.9);
    });

    mic.addEventListener("click", async () => {
        if (recorder?.state === "recording") {
            mic.disabled = true;
            recorder.stop();
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
            status.textContent = "Recording needs a microphone-capable browser on HTTPS or localhost.";
            return;
        }
        waitingForMic = true;
        refreshControls();
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const supported = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
                .find((type) => MediaRecorder.isTypeSupported(type));
            const capture = supported
                ? new MediaRecorder(stream, { mimeType: supported, audioBitsPerSecond: 48000 })
                : new MediaRecorder(stream, { audioBitsPerSecond: 48000 });
            const chunks = [];
            capture.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
            capture.onstop = () => {
                stream.getTracks().forEach((track) => track.stop());
                if (recorder !== capture) return;
                const type = (capture.mimeType || chunks[0]?.type || "audio/webm").split(";")[0].replace(/^video\//, "audio/");
                if (chunks.length) blobs.set("audio", new Blob(chunks, { type }));
                recorder = undefined;
                status.textContent = chunks.length ? "" : "No audio was recorded.";
                renderDraftMedia();
                refreshControls();
            };
            capture.onerror = () => {
                stream.getTracks().forEach((track) => track.stop());
                recorder = undefined;
                status.textContent = "Could not finish recording. Try again.";
                refreshControls();
            };
            capture.start(1000);
            recorder = capture;
            status.textContent = "Recording…";
        } catch {
            stream?.getTracks().forEach((track) => track.stop());
            status.textContent = "Could not start recording. Check microphone access.";
        } finally {
            waitingForMic = false;
            refreshControls();
        }
    });

    async function send(important) {
        if (saving || recorder || waitingForMic || processingImage) return;
        if (editing && !canEdit(editing)) {
            status.textContent = "The 24-hour editing window has closed.";
            return;
        }
        const kinds = [...new Set([...Object.keys(existingMedia), ...blobs.keys()])];
        if ((blobs.get("audio")?.size ?? 0) > 10 * 1024 * 1024) {
            status.textContent = "Voice messages must be 10 MB or smaller. Record a shorter message and try again.";
            return;
        }
        const content = announcementContent(draft.innerHTML, kinds, important || Boolean(editing?.important));
        if (content.message.length > 5000 || (!plainAnnouncementText(content.message).trim() && !kinds.length)) {
            status.textContent = "Enter a message, photo, or voice recording up to 2,000 characters.";
            return;
        }
        saving = true;
        refreshControls();
        status.textContent = "Saving…";
        const uploaded = [];
        let stage = "announcement";
        try {
            const media = { ...existingMedia };
            for (const [kind, blob] of blobs) {
                stage = kind === "image" ? "photo upload" : "voice upload";
                media[kind] = await uploadAnnouncementMedia(editing?.createdBy ?? uid, kind, blob);
                uploaded.push(media[kind]);
            }
            const previewBlob = imagePreviews.get("imagePreview");
            if (previewBlob) {
                stage = "photo preview upload";
                media.imagePreview = await uploadAnnouncementMedia(editing?.createdBy ?? uid, "imagePreview", previewBlob);
                uploaded.push(media.imagePreview);
            }
            stage = "announcement";
            if (editing) await updateAnnouncement(editing.id, { ...content, media });
            else await createAnnouncement({ ...content, media }, uid);
            const replaced = Object.entries(editing?.media ?? {}).filter(([kind, path]) => media[kind] !== path);
            void unloadAnnouncementMedia(replaced.map(([, path]) => path));
            reset();
        } catch (error) {
            void unloadAnnouncementMedia(uploaded);
            console.error("Announcement save failed", stage, error.code || "unknown");
            status.textContent = "Could not save the " + stage + ". " + describeFirebaseFailure(error);
        } finally {
            saving = false;
            refreshControls();
        }
    }

    bindAnnouncementSend(submit, send);
    form.addEventListener("submit", (event) => { event.preventDefault(); if (!submit.hidden && !submit.disabled) void send(false); });
    window.addEventListener("pagehide", (event) => {
        if (event.persisted) return;
        stopCamera();
        recorder?.stream.getTracks().forEach((track) => track.stop());
        for (const url of urls.values()) URL.revokeObjectURL(url);
    });
    refreshControls();
    return { edit, closeIfEditing: (id) => { if (!saving && editing?.id === id) reset(); } };
}
