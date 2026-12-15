import {
    collection, doc, getDocs, orderBy, query, setDoc, updateDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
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
        list.replaceChildren(...asanas.map((asana) => {
            const card = template.content.firstElementChild.cloneNode(true);
            const button = card.querySelector(".asana-name");
            button.textContent = asana.name;
            card.classList.toggle("asana-unavailable", !asana.videoPath);
            button.addEventListener("click", () => asana.videoPath ? openVideo(asana) : undefined);
            card.querySelector(".asana-empty").hidden = Boolean(asana.videoPath) || canUpload;
            const actions = card.querySelector(".asana-actions");
            actions.hidden = !canUpload;
            const file = card.querySelector(".asana-file");
            const upload = card.querySelector(".asana-upload");
            upload.hidden = Boolean(asana.videoPath);
            upload.addEventListener("click", () => file.click());
            file.addEventListener("change", () => uploadVideo(asana, file, upload));

            const deleteVideo = card.querySelector(".asana-delete-video");
            const canDeleteThis = asana.videoPath && (user.role === "admin" || asana.uploadedBy === user.uid);
            deleteVideo.hidden = !canDeleteThis;
            deleteVideo.textContent = user.role === "admin" && asana.uploadedBy !== user.uid ? "Delete video" : "Delete my video";
            deleteVideo.addEventListener("click", () => removeVideo(asana, deleteVideo));
            return card;
        }));
        editButton.hidden = !canEditLibrary;
    }

    async function openVideo(asana) {
        try {
            const url = await getDownloadURL(ref(storage, asana.videoPath));
            byId("asanaVideoTitle").textContent = asana.name;
            video.src = url;
            const download = byId("downloadAsanaVideo");
            download.href = url;
            download.download = `${idFor(asana.name)}-tutorial`;
            videoDialog.showModal();
        } catch {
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
        try {
            await deleteObject(ref(storage, asana.videoPath));
            await updateDoc(doc(db, "asanas", asana.id), { videoPath: null, uploadedBy: null });
            asana.videoPath = null;
            asana.uploadedBy = null;
            status.textContent = `${asana.name} video deleted.`;
            render();
        } catch (error) {
            console.error("Asana video delete failed", error);
            status.textContent = "Could not delete this video. Check your permissions and Storage rules.";
            button.disabled = false;
        }
    }

    function openEditor() {
        renderEditorRows();
        byId("asanaEditorStatus").textContent = "";
        editor.showModal();
    }

    function renderEditorRows() {
        const target = byId("asanaEditorRows");
        const rowTemplate = byId("asanaEditorRowTemplate");
        target.replaceChildren(...asanas.map((asana, index) => {
            const row = rowTemplate.content.firstElementChild.cloneNode(true);
            row.dataset.asanaId = asana.id;
            row.querySelector("strong").textContent = asana.name;
            row.querySelector('[data-move="-1"]').disabled = index === 0;
            row.querySelector('[data-move="1"]').disabled = index === asanas.length - 1;
            row.querySelector('[data-move="-1"]').addEventListener("click", () => {
                row.previousElementSibling?.before(row); updateEditorControls();
            });
            row.querySelector('[data-move="1"]').addEventListener("click", () => {
                row.nextElementSibling?.after(row); updateEditorControls();
            });
            row.querySelector("[data-remove]").addEventListener("click", () => {
                const item = asanas.find((entry) => entry.id === asana.id);
                if (item.videoPath && !window.confirm("This card has a video. Remove the card and its uploaded video?")) return;
                row.remove(); updateEditorControls();
            });
            return row;
        }));
    }

    function updateEditorControls() {
        const rows = [...byId("asanaEditorRows").children];
        rows.forEach((row, index) => {
            row.querySelector('[data-move="-1"]').disabled = index === 0;
            row.querySelector('[data-move="1"]').disabled = index === rows.length - 1;
        });
    }

    byId("addAsana").addEventListener("click", () => {
        const nameInput = byId("newAsanaName");
        const name = nameInput.value.trim().replace(/\s+/g, " ");
        if (!name || asanas.some((asana) => asana.name.toLowerCase() === name.toLowerCase())) {
            byId("asanaEditorStatus").textContent = "Enter a unique asana name.";
            return;
        }
        asanas.push({ id: crypto.randomUUID().replaceAll("-", "").toLowerCase(), name, order: asanas.length, videoPath: null, uploadedBy: null });
        nameInput.value = "";
        renderEditorRows();
    });

    byId("asanaForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const orderIds = [...byId("asanaEditorRows").children].map((row) => row.dataset.asanaId);
        const ordered = orderIds.map((id) => asanas.find((asana) => asana.id === id));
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
    videoDialog.addEventListener("close", () => { video.pause(); video.removeAttribute("src"); video.load(); });
    editor.addEventListener("click", (event) => { if (event.target === editor) editor.close(); });
    await loadAsanas();
}
