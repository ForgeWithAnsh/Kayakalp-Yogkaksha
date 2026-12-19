import {
    collection, doc, getDocs, orderBy, query, setDoc, updateDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { deleteObject, getBlob, ref, uploadBytes } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import { db, storage } from "./firebase.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";
import { describeFirebaseFailure } from "./firebase-errors.js";

const starterAsanas = [
    "Sukhasana", "Surya Namaskar", "Tadasana", "Vrikshasana", "Bhujangasana", "Vajrasana",
    "Trikonasana", "Padmasana", "Anulom Vilom Pranayama", "Kapalbhati Pranayama", "Meditation", "Shavasana"
];
const idFor = (name) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const byId = (id) => document.getElementById(id);
const status = byId("yogaStatus");
const list = byId("asanaList");
const videoDialog = byId("asanaVideoDialog");
const video = byId("asanaVideo");
const search = byId("asanaSearch");
const searchStatus = byId("asanaSearchStatus");
const deleteVideo = byId("deleteAsanaVideo");
const videoStatus = byId("asanaVideoStatus");
const searchKey = (value) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
const maxVideoBytes = 200 * 1024 * 1024;

const user = await checkSession().catch(() => null);
if (user) initialize(user);

async function initialize(user) {
    const canUpload = await roleHasPermission(user.role, "uploadYogaVideos").catch(() => false);
    const canEditLibrary = await roleHasPermission(user.role, "manageYogaLibrary").catch(() => false);
    const template = byId("asanaTemplate");
    const editButton = byId("editAsanas");
    const editor = byId("asanaEditor");
    let asanas = [];
    let editorAsanas = [];
    let openRequest = 0;
    let videoObjectUrl = "";

    async function loadAsanas() {
        status.textContent = "Loading asanas…";
        try {
            let snapshot = await getDocs(query(collection(db, "asanas"), orderBy("order")));
            if (snapshot.empty && user.role === "admin") {
                await Promise.all(starterAsanas.map((name, order) => setDoc(doc(db, "asanas", idFor(name)), {
                    name, order, videoPath: null, uploadedBy: null
                })));
                snapshot = await getDocs(query(collection(db, "asanas"), orderBy("order")));
            }
            asanas = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
            render();
            status.textContent = asanas.length ? "" : "The asana library is empty. An admin can add asana cards.";
        } catch (error) {
            console.error("Could not load asanas", error);
            status.textContent = "Could not load the asana library. Check Firestore access and reload.";
        }
    }

    function render() {
        const term = searchKey(search.value);
        const matches = asanas.filter((asana) => searchKey(asana.name).includes(term));
        searchStatus.textContent = term ? (matches.length ? `${matches.length} matching asanas` : "No asanas match your search.") : "";
        list.replaceChildren(...matches.map((asana) => {
            const card = template.content.firstElementChild.cloneNode(true);
            const button = card.querySelector(".asana-open");
            card.querySelector(".asana-name").textContent = asana.name;
            button.disabled = !asana.videoPath;
            button.setAttribute("aria-label", `Open ${asana.name} tutorial video`);
            card.classList.toggle("asana-unavailable", !asana.videoPath);
            card.dataset.actionable = String(Boolean(asana.videoPath));
            button.addEventListener("click", () => asana.videoPath ? openVideo(asana) : undefined);
            card.querySelector(".asana-empty").hidden = Boolean(asana.videoPath) || canUpload;
            const actions = card.querySelector(".asana-actions");
            actions.hidden = !canUpload;
            const file = card.querySelector(".asana-file");
            const upload = card.querySelector(".asana-upload");
            upload.hidden = Boolean(asana.videoPath);
            upload.addEventListener("click", () => file.click());
            file.addEventListener("change", () => uploadVideo(asana, file, upload));

            return card;
        }));
        editButton.hidden = !canEditLibrary;
    }

    async function openVideo(asana) {
        const request = ++openRequest;
        const canDelete = canUpload && (user.role === "admin" || asana.uploadedBy === user.uid);
        const download = byId("downloadAsanaVideo");
        try {
            const blob = await getBlob(ref(storage, asana.videoPath));
            if (request !== openRequest) return;
            if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
            videoObjectUrl = URL.createObjectURL(blob);
            byId("asanaVideoTitle").textContent = asana.name;
            video.hidden = false;
            video.src = videoObjectUrl;
            download.hidden = false;
            download.href = videoObjectUrl;
            download.download = `${idFor(asana.name)}-tutorial`;
            deleteVideo.hidden = !canDelete;
            deleteVideo.textContent = asana.uploadedBy === user.uid ? "Delete my video" : "Delete video";
            deleteVideo.onclick = () => removeVideo(asana, deleteVideo);
            videoStatus.textContent = "";
            videoDialog.showModal();
        } catch (error) {
            if (request !== openRequest) return;
            if (error.code === "storage/object-not-found" && canDelete) {
                byId("asanaVideoTitle").textContent = asana.name;
                video.hidden = true;
                download.hidden = true;
                deleteVideo.hidden = false;
                deleteVideo.textContent = "Delete video entry";
                deleteVideo.onclick = () => removeVideo(asana, deleteVideo);
                videoStatus.textContent = "The video file is missing. You can remove its entry.";
                videoDialog.showModal();
                return;
            }
            status.textContent = "The tutorial video is unavailable. Ask an admin to check Storage access.";
        }
    }

    async function uploadVideo(asana, fileInput, button) {
        const file = fileInput.files?.[0];
        if (!file) return;
        if (asana.videoPath) {
            status.textContent = "A video is already uploaded for this asana. Delete it before adding another.";
            fileInput.value = "";
            return;
        }
        if (!/^video\/(mp4|webm|quicktime)$/.test(file.type) || file.size > maxVideoBytes) {
            status.textContent = "Choose an MP4, WebM, or MOV video under 200 MB.";
            fileInput.value = "";
            return;
        }
        button.disabled = true;
        status.textContent = `Uploading ${asana.name} video…`;
        const path = `asanaVideos/${asana.id}/tutorial`;
        let stage = "video upload";
        try {
            await uploadBytes(ref(storage, path), file, {
                contentType: file.type,
                customMetadata: { uploadedBy: user.uid }
            });
            stage = "video library update";
            await updateDoc(doc(db, "asanas", asana.id), { videoPath: path, uploadedBy: user.uid });
            asana.videoPath = path;
            asana.uploadedBy = user.uid;
            status.textContent = `${asana.name} video uploaded.`;
            render();
        } catch (error) {
            console.error("Asana video upload failed", stage, error.code || "unknown");
            status.textContent = `Could not complete the ${stage}. ${describeFirebaseFailure(error)}`;
        } finally { button.disabled = false; fileInput.value = ""; }
    }

    async function removeVideo(asana, button) {
        if (!window.confirm(`Delete the tutorial video for ${asana.name}?`)) return;
        button.disabled = true;
        videoStatus.textContent = "Deleting video…";
        try {
            try {
                await deleteObject(ref(storage, asana.videoPath));
            } catch (error) {
                if (error.code !== "storage/object-not-found") throw error;
            }
            await updateDoc(doc(db, "asanas", asana.id), { videoPath: null, uploadedBy: null });
            asana.videoPath = null;
            asana.uploadedBy = null;
            videoDialog.close();
            status.textContent = `${asana.name} video deleted.`;
            render();
        } catch (error) {
            console.error("Asana video delete failed", error);
            status.textContent = "Could not delete this video. Check your permissions and Storage rules.";
            videoStatus.textContent = status.textContent;
        } finally { button.disabled = false; }
    }

    function openEditor() {
        editorAsanas = asanas.map((asana) => ({ ...asana }));
        renderEditorRows();
        byId("asanaEditorStatus").textContent = "";
        editor.showModal();
    }

    function renderEditorRows() {
        const target = byId("asanaEditorRows");
        const rowTemplate = byId("asanaEditorRowTemplate");
        target.replaceChildren(...editorAsanas.map((asana) => {
            const row = rowTemplate.content.firstElementChild.cloneNode(true);
            row.dataset.asanaId = asana.id;
            row.querySelector("strong").textContent = asana.name;
            const handle = row.querySelector(".asana-reorder-handle");
            handle.setAttribute("aria-label", `Reorder ${asana.name}. Use arrow keys or drag.`);
            let dragPointerId = null;
            const finishDrag = (pointerId) => {
                if (dragPointerId !== pointerId) return;
                dragPointerId = null;
                row.classList.remove("is-dragging");
                document.body.classList.remove("asana-reordering");
                if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId);
                handle.focus({ preventScroll: true });
            };
            handle.addEventListener("keydown", (event) => {
                if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    if (event.key === "ArrowUp") row.previousElementSibling?.before(row);
                    else row.nextElementSibling?.after(row);
                    handle.focus();
                }
            });
            row.addEventListener("pointerdown", (event) => {
                if (event.button !== 0 || !event.isPrimary || event.target.closest("[data-remove]")) return;
                event.preventDefault();
                dragPointerId = event.pointerId;
                row.setPointerCapture(event.pointerId);
                row.classList.add("is-dragging");
                document.body.classList.add("asana-reordering");
            });
            row.addEventListener("pointermove", (event) => {
                if (dragPointerId !== event.pointerId || !row.hasPointerCapture(event.pointerId)) return;
                event.preventDefault();
                const other = document.elementFromPoint(event.clientX, event.clientY)?.closest(".asana-editor-row");
                if (!other || other === row || other.parentElement !== target) return;
                const bounds = other.getBoundingClientRect();
                if (event.clientY < bounds.top + bounds.height / 2) other.before(row);
                else other.after(row);
            });
            row.addEventListener("pointerup", (event) => finishDrag(event.pointerId));
            row.addEventListener("pointercancel", (event) => finishDrag(event.pointerId));
            row.addEventListener("lostpointercapture", (event) => finishDrag(event.pointerId));
            row.querySelector("[data-remove]").addEventListener("click", () => {
                const item = editorAsanas.find((entry) => entry.id === asana.id);
                if (item.videoPath && !window.confirm("This card has a video. Remove the card and its uploaded video?")) return;
                row.remove();
            });
            return row;
        }));
    }

    byId("addAsana").addEventListener("click", () => {
        const nameInput = byId("newAsanaName");
        const name = nameInput.value.trim().replace(/\s+/g, " ");
        const displayed = [...byId("asanaEditorRows").children]
            .map((row) => editorAsanas.find((asana) => asana.id === row.dataset.asanaId));
        if (!name || displayed.some((asana) => asana.name.toLowerCase() === name.toLowerCase())) {
            byId("asanaEditorStatus").textContent = "Enter a unique asana name.";
            return;
        }
        editorAsanas = [...displayed, { id: crypto.randomUUID().replaceAll("-", "").toLowerCase(), name,
            order: displayed.length, videoPath: null, uploadedBy: null }];
        nameInput.value = "";
        renderEditorRows();
    });

    byId("asanaForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const orderIds = [...byId("asanaEditorRows").children].map((row) => row.dataset.asanaId);
        const ordered = orderIds.map((id) => editorAsanas.find((asana) => asana.id === id));
        const statusBox = byId("asanaEditorStatus");
        const save = event.submitter;
        save.disabled = true;
        statusBox.textContent = "Saving library…";
        try {
            const keep = new Set(orderIds);
            const removed = asanas.filter((asana) => !keep.has(asana.id));
            const batch = writeBatch(db);
            for (const item of removed) batch.delete(doc(db, "asanas", item.id));
            ordered.forEach((asana, order) => {
                asana.order = order;
                batch.set(doc(db, "asanas", asana.id), {
                    name: asana.name, order,
                    videoPath: asana.videoPath ?? null,
                    uploadedBy: asana.uploadedBy ?? null
                });
            });
            await batch.commit();
            const cleanup = await Promise.allSettled(removed.filter((item) => item.videoPath)
                .map((item) => deleteObject(ref(storage, item.videoPath))));
            asanas = ordered;
            editor.close(); render();
            status.textContent = cleanup.some((result) => result.status === "rejected")
                ? "Cards saved, but a removed video could not be deleted from Storage."
                : "Asana cards saved.";
        } catch (error) {
            console.error("Could not save asana cards", error);
            statusBox.textContent = "Could not save the cards. Check Firestore and Storage permissions.";
        } finally { save.disabled = false; }
    });

    editButton.addEventListener("click", openEditor);
    byId("cancelAsanaEdit").addEventListener("click", () => { editor.close(); void loadAsanas(); });
    search.addEventListener("input", render);
    videoDialog.addEventListener("close", () => {
        openRequest++;
        video.pause();
        video.removeAttribute("src");
        video.load();
        if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
        videoObjectUrl = "";
    });
    editor.addEventListener("click", (event) => { if (event.target === editor) editor.close(); });
    await loadAsanas();
}
