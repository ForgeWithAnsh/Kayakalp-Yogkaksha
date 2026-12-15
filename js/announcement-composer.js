import {
    createAnnouncement, unloadAnnouncementMedia, updateAnnouncement, uploadAnnouncementMedia
} from "./announcement-data.js";
import { announcementTemplates, canEditAnnouncement } from "./announcement-options.js";
import { describeFirebaseFailure } from "./firebase-errors.js";

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export function initializeAnnouncementComposer(uid) {
    const byId = (id) => document.getElementById(id);
    const editor = byId("announcementEditor");
    const form = byId("announcementForm");
    const draft = byId("announcementDraft");
    const heading = byId("announcementEditorTitle");
    const submit = byId("sendAnnouncementButton");
    const cancel = byId("cancelAnnouncementButton");
    const priorityButton = byId("announcementPriority");
    const templatesButton = byId("announcementTemplatesButton");
    const templates = byId("announcementTemplates");
    const mic = byId("recordAnnouncement");
    const photos = byId("attachAnnouncementPhoto");
    const photoInput = byId("announcementPhotoInput");
    const preview = byId("announcementDraftMedia");
    const status = byId("announcementFormStatus");
    const controls = [draft, priorityButton, templatesButton, photos, photoInput, cancel];
    const blobs = new Map();
    const urls = new Map();
    let existingMedia = {};
    let editing;
    let recorder;
    let waitingForMic = false;
    let saving = false;
    let important = false;

    editor.hidden = false;

    function setPriority(value) {
        important = value;
        priorityButton.setAttribute("aria-label", value ? "Important announcement" : "Normal importance");
        priorityButton.title = value ? "Important announcement" : "Normal importance";
        priorityButton.dataset.important = String(value);
        priorityButton.setAttribute("aria-pressed", String(value));
    }

    function setRecording(value) {
        mic.dataset.recording = String(value);
        mic.setAttribute("aria-label", value ? "Stop recording" : "Record voice message");
        mic.title = value ? "Stop recording" : "Record voice message";
    }

    function setSubmitMode(isEditing) {
        submit.setAttribute("aria-label", isEditing ? "Save announcement changes" : "Publish announcement");
        submit.title = isEditing ? "Save announcement changes" : "Publish announcement";
    }

    function parseDraft() {
        const value = draft.value.trim();
        const separator = value.indexOf("\n");
        if (separator < 0) return { title: value, message: "" };
        return { title: value.slice(0, separator).trim(), message: value.slice(separator + 1).trim() };
    }

    function refreshControls() {
        submit.disabled = saving || Boolean(recorder) || waitingForMic;
        mic.disabled = saving || waitingForMic;
        for (const control of controls) control.disabled = saving;
        cancel.hidden = !editing && !draft.value && !important && !blobs.size && !recorder && !waitingForMic;
    }

    function showTemplates(open) {
        templates.hidden = !open;
        templatesButton.setAttribute("aria-expanded", String(open));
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
                if (saving) return;
                blobs.delete(kind);
                delete existingMedia[kind];
                renderDraftMedia();
                refreshControls();
            });
            row.append(remove);
            items.push(row);
        }
        preview.replaceChildren(...items);
    }

    function reset() {
        if (recorder?.state === "recording") {
            recorder.onstop = null;
            recorder.stream.getTracks().forEach((track) => track.stop());
            recorder.stop();
        }
        recorder = undefined;
        setRecording(false);
        form.reset();
        heading.textContent = "New announcement";
        setSubmitMode(false);
        editing = undefined;
        existingMedia = {};
        blobs.clear();
        status.textContent = "";
        setPriority(false);
        showTemplates(false);
        renderDraftMedia();
        refreshControls();
    }

    function edit(announcement) {
        if (saving || recorder || waitingForMic || !canEditAnnouncement(announcement, uid)) return;
        if ((draft.value || blobs.size) && !window.confirm("Discard the current draft?")) return;
        reset();
        editing = announcement;
        draft.value = `${announcement.title}\n${announcement.message}`.trimEnd();
        existingMedia = { ...announcement.media };
        setPriority(Boolean(announcement.important));
        heading.textContent = "Edit announcement";
        setSubmitMode(true);
        renderDraftMedia();
        refreshControls();
        draft.focus();
    }

    for (const [templateTitle, text] of announcementTemplates) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = templateTitle;
        button.addEventListener("click", () => {
            if (saving) return;
            if (draft.value && !window.confirm("Replace the current draft with this template?")) return;
            draft.value = `${templateTitle}\n${text}`;
            showTemplates(false);
            refreshControls();
            draft.focus();
        });
        templates.append(button);
    }
    templatesButton.addEventListener("click", () => showTemplates(templates.hidden));
    priorityButton.addEventListener("click", () => { setPriority(!important); refreshControls(); });
    form.addEventListener("input", refreshControls);
    cancel.addEventListener("click", () => { if (!waitingForMic) reset(); });
    photos.addEventListener("click", () => photoInput.click());
    photoInput.addEventListener("change", () => {
        const file = photoInput.files[0];
        photoInput.value = "";
        if (!file) return;
        if (!imageTypes.has(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
            status.textContent = "Choose a JPG, PNG, WebP, or GIF up to 10 MB.";
            return;
        }
        blobs.set("image", file);
        status.textContent = "";
        renderDraftMedia();
        refreshControls();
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
            const capture = new MediaRecorder(stream);
            const chunks = [];
            capture.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
            capture.onstop = () => {
                stream.getTracks().forEach((track) => track.stop());
                if (recorder !== capture) return;
                const type = (capture.mimeType || chunks[0]?.type || "audio/webm").split(";")[0].replace(/^video\//, "audio/");
                if (chunks.length) blobs.set("audio", new Blob(chunks, { type }));
                recorder = undefined;
                setRecording(false);
                status.textContent = chunks.length ? "" : "No audio was recorded.";
                renderDraftMedia();
                refreshControls();
            };
            capture.onerror = () => {
                stream.getTracks().forEach((track) => track.stop());
                recorder = undefined;
                setRecording(false);
                status.textContent = "Could not finish recording. Try again.";
                refreshControls();
            };
            capture.start(1000);
            recorder = capture;
            setRecording(true);
            status.textContent = "Recording…";
        } catch {
            stream?.getTracks().forEach((track) => track.stop());
            status.textContent = "Could not start recording. Check microphone access.";
        } finally {
            waitingForMic = false;
            refreshControls();
        }
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        if (editing && !canEditAnnouncement(editing, uid)) {
            status.textContent = "The 24-hour editing window has closed.";
            return;
        }

        const content = { ...parseDraft(), important };
        if (content.title.length > 120 || content.message.length > 2000) {
            status.textContent = "Keep the title under 120 characters and the announcement under 2,000 characters.";
            return;
        }
        if (!content.title || (!content.message && !blobs.size && !Object.keys(existingMedia).length)) {
            status.textContent = "Enter a title and add a message, photo, or recording.";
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
                media[kind] = await uploadAnnouncementMedia(uid, kind, blob);
                uploaded.push(media[kind]);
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
            status.textContent = `Could not save the ${stage}. ${describeFirebaseFailure(error)}`;
        } finally {
            saving = false;
            refreshControls();
        }
    });

    window.addEventListener("pagehide", (event) => {
        if (!event.persisted) recorder?.stream.getTracks().forEach((track) => track.stop());
    });
    refreshControls();
    return { edit, closeIfEditing: (id) => { if (!saving && editing?.id === id) reset(); } };
}
