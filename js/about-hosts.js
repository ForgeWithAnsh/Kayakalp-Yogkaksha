import {
    collection, deleteDoc, doc, getDoc, getDocs, runTransaction, setDoc
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db, hostProfileOwnerKey } from "./firebase.js";
import { getSessionDate } from "./date.js";
import { ageOnDate, formatHostExperience, hostExperienceMonths } from "./host-profile.js";
import { listLocations } from "./locations.js";
import { prepareProfilePhoto, renderProfilePhoto } from "./profile-photo.js";
import { checkSession } from "./session.js";

const user = await checkSession().catch(() => null);
if (user) initializeHosts(user);

function sortHosts(records, hostIds) {
    const positions = new Map(hostIds.map((id, index) => [id, index]));
    return [...records].sort((first, second) => (
        (positions.get(first.id) ?? hostIds.length) - (positions.get(second.id) ?? hostIds.length) ||
        first.name.localeCompare(second.name) || first.id.localeCompare(second.id)
    ));
}

function initializeHosts(user) {
    const byId = (id) => document.getElementById(id);
    const hosts = collection(db, "hosts");
    const orderRef = doc(db, "hostSettings", "ordering");
    const status = byId("hostsStatus");
    const list = byId("hostsList");
    const template = byId("hostCardTemplate");
    const editor = byId("hostEditor");
    const editorTitle = byId("hostEditorTitle");
    const form = byId("hostForm");
    const fieldset = form.querySelector("fieldset");
    const { hostName, hostLocation, hostAge, hostYears, hostMonths, hostIntroduction } = form.elements;
    const photoInput = byId("hostPhotoInput");
    const photoPreview = byId("hostPhotoPreview");
    const formStatus = byId("hostFormStatus");
    const add = byId("addBioButton");
    const save = byId("saveBioButton");
    const cancel = byId("cancelBioButton");
    const deleteEdited = byId("deleteEditedHost");
    const isAdmin = user.role === "admin";
    const isDeveloper = user.isDeveloper === true;
    const canPublish = isAdmin || user.role === "host";
    const owner = hostProfileOwnerKey(user);
    const removing = new Set();
    let locationNames = new Map();

    add.hidden = isDeveloper;

    let profiles = [];
    let order = [];
    let editing;
    let photoDataUrl;
    let initialExperience = 0;
    let saving = false;
    let moving = false;
    let draggedHostId = null;
    let preparingPhoto = false;
    let photoRequest = 0;
    let loadVersion = 0;
    let lastRenderDate;

    function updateEditorControls() {
        fieldset.disabled = saving;
        cancel.disabled = saving;
        save.disabled = saving || preparingPhoto;
    }

    function openEditor(host) {
        if (!canPublish || saving || (!host && isDeveloper) || (host && host.id !== owner && !isAdmin)) return;
        if (host && removing.has(host.id)) return;
        if (!host && profiles.some(({ id }) => id === owner)) return;

        editing = host;
        photoRequest++;
        preparingPhoto = false;
        form.reset();
        const today = getSessionDate();
        editorTitle.textContent = host ? "Edit host profile" : "Add host profile";
        deleteEdited.hidden = !host;
        hostName.value = host?.name ?? user.fullName ?? "";
        const savedLocation = host?.location ?? user.park ?? "";
        hostLocation.value = locationNames.get(savedLocation) || savedLocation;
        hostAge.value = host ? (host.age ?? "") : (ageOnDate(user.dob, today) ?? "");
        initialExperience = hostExperienceMonths(host ?? {}, today) ?? 0;
        hostYears.value = Math.floor(initialExperience / 12);
        hostMonths.value = initialExperience % 12;
        hostIntroduction.value = host?.introduction ?? "";
        photoDataUrl = host ? host.photoDataUrl : user.photoDataUrl;
        renderProfilePhoto(photoPreview, hostName.value, photoDataUrl);
        formStatus.textContent = "";
        updateEditorControls();
        editor.showModal();
    }

    function createCard(host, index, count, today) {
        const card = template.content.firstElementChild.cloneNode(true);
        renderProfilePhoto(card.querySelector(".host-avatar"), host.name, host.photoDataUrl);
        card.querySelector("h2").textContent = host.name;
        card.querySelector(".host-branch").textContent = locationNames.get(host.location) || host.location || "";
        card.querySelector(".host-age").textContent = Number.isInteger(host.age) ? "Age: " + host.age : "";
        const experience = hostExperienceMonths(host, today);
        card.querySelector(".host-experience").textContent = experience === null
            ? (host.experience ?? "")
            : "Experience: " + formatHostExperience(experience);
        card.querySelector(".host-introduction").textContent = host.introduction ?? "";

        const own = canPublish && host.id === owner;
        const edit = card.querySelector(".edit-host");
        const remove = card.querySelector(".delete-host");
        const dragHandle = card.querySelector(".host-drag-handle");
        edit.hidden = !own && !isAdmin;
        remove.hidden = own || !isAdmin;
        dragHandle.hidden = !isAdmin;
        card.querySelector(".host-actions").hidden = !own && !isAdmin;
        remove.disabled = removing.has(host.id);
        card.dataset.hostId = host.id;
        dragHandle.disabled = moving || count < 2;
        dragHandle.draggable = isAdmin && count > 1;
        edit.addEventListener("click", () => openEditor(host));
        remove.addEventListener("click", () => void removeHost(host));
        dragHandle.addEventListener("dragstart", (event) => {
            if (!isAdmin || moving) { event.preventDefault(); return; }
            draggedHostId = host.id;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", host.id);
            card.classList.add("is-dragging");
        });
        dragHandle.addEventListener("dragend", () => {
            card.classList.remove("is-dragging");
            if (draggedHostId) void persistDraggedOrder();
        });

        let holdTimer;
        let touchDragging = false;
        dragHandle.addEventListener("pointerdown", (event) => {
            if (!isAdmin || event.pointerType !== "touch" || moving) return;
            holdTimer = window.setTimeout(() => {
                touchDragging = true;
                draggedHostId = host.id;
                card.classList.add("is-dragging");
                dragHandle.setPointerCapture(event.pointerId);
                status.textContent = "Moving profile. Drag it to a new position and release.";
            }, 350);
        });
        dragHandle.addEventListener("pointermove", (event) => {
            if (!touchDragging) return;
            event.preventDefault();
            placeCardAtPoint(event.clientX, event.clientY, host.id);
        });
        const finishTouchDrag = () => {
            window.clearTimeout(holdTimer);
            if (!touchDragging) return;
            touchDragging = false;
            card.classList.remove("is-dragging");
            void persistDraggedOrder();
        };
        dragHandle.addEventListener("pointerup", finishTouchDrag);
        dragHandle.addEventListener("pointercancel", finishTouchDrag);
        return card;
    }

    function renderHosts() {
        const records = sortHosts(profiles, order);
        lastRenderDate = getSessionDate();
        list.replaceChildren(...records.map((host, index) => createCard(host, index, records.length, lastRenderDate)));
        add.hidden = !canPublish || records.some(({ id }) => id === owner);
        status.textContent = records.length ? "" : "No host profiles have been added.";
    }

    async function loadHosts() {
        const version = ++loadVersion;
        try {
            const [snapshot, ordering, locations] = await Promise.all([
                getDocs(hosts),
                getDoc(orderRef).catch((error) => {
                    console.error("Could not load host ordering", error);
                    return null;
                }),
                listLocations({ includeInactive: true }).catch(() => [])
            ]);
            if (version !== loadVersion) return;
            locationNames = new Map(locations.map((location) => [location.id, location.name]));
            if (canPublish) {
                byId("hostLocationOptions").replaceChildren(...locations
                    .filter((location) => location.active)
                    .map((location) => new Option(location.name, location.name)));
            }
            profiles = snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }))
                .filter(({ name }) => typeof name === "string" && name.trim());
            order = ordering?.data()?.hostIds ?? [];
            renderHosts();
        } catch (error) {
            console.error("Could not load host profiles", error);
            if (version === loadVersion) status.textContent = `Could not load the host profiles${error.code ? ` (${error.code})` : ""}. Reload the page to try again.`;
        }
    }

    function placeCardAtPoint(x, y, id) {
        const target = document.elementFromPoint(x, y)?.closest("#hostsList .host-card");
        if (!target || target.dataset.hostId === id) return;
        const dragged = [...list.children].find((card) => card.dataset.hostId === id);
        if (!dragged) return;
        const bounds = target.getBoundingClientRect();
        list.insertBefore(dragged, y < bounds.top + bounds.height / 2 ? target : target.nextSibling);
    }

    list.addEventListener("dragover", (event) => {
        if (!isAdmin || !draggedHostId) return;
        event.preventDefault();
        placeCardAtPoint(event.clientX, event.clientY, draggedHostId);
    });

    async function persistDraggedOrder() {
        if (!isAdmin || moving || !draggedHostId) return;
        const ids = [...list.children].map((card) => card.dataset.hostId).filter(Boolean);
        draggedHostId = null;
        moving = true;
        status.textContent = "Saving host profile order…";
        try {
            await runTransaction(db, (transaction) => transaction.set(orderRef, { hostIds: ids }));
            order = ids;
        } catch {
            moving = false;
            renderHosts();
            status.textContent = "Could not reorder the profiles. Please try again.";
            return;
        }
        moving = false;
        renderHosts();
    }

    async function removeHost(host) {
        if ((!isAdmin && !(canPublish && host.id === owner)) || removing.has(host.id) ||
            !window.confirm("Remove the host profile for " + host.name + "?")) return;
        removing.add(host.id);
        let failed = false;
        renderHosts();
        try {
            await deleteDoc(doc(db, "hosts", host.id));
            if (editing?.id === host.id) editor.close();
            await loadHosts();
        } catch {
            failed = true;
        } finally {
            removing.delete(host.id);
            if (failed) {
                renderHosts();
                status.textContent = "Could not remove the profile. Please try again.";
            }
        }
    }

    async function saveHost(event) {
        event.preventDefault();
        if (!canPublish || saving || preparingPhoto) return;
        const today = getSessionDate();
        const experience = Number(hostYears.value) * 12 + Number(hostMonths.value);
        const preserveExperience = experience === initialExperience && Number.isInteger(editing?.experienceMonths) && editing.experienceSince;
        const host = {
            name: hostName.value.trim(),
            location: hostLocation.value.trim(),
            age: hostAge.value === "" ? null : Number(hostAge.value),
            introduction: hostIntroduction.value.trim(),
            experienceMonths: preserveExperience ? editing.experienceMonths : experience,
            experienceSince: preserveExperience ? editing.experienceSince : today,
            ...(photoDataUrl ? { photoDataUrl } : {})
        };
        if (!host.name) {
            formStatus.textContent = "Enter the host’s name.";
            return;
        }
        saving = true;
        updateEditorControls();
        formStatus.textContent = "Saving…";
        try {
            await setDoc(doc(db, "hosts", editing?.id ?? owner), host);
            editor.close();
            await loadHosts();
        } catch {
            formStatus.textContent = "Could not save the profile. Please try again.";
        } finally {
            saving = false;
            updateEditorControls();
        }
    }

    add.addEventListener("click", () => openEditor());
    deleteEdited.addEventListener("click", () => { if (editing) void removeHost(editing); });
    cancel.addEventListener("click", () => editor.close());
    editor.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
    editor.addEventListener("close", () => { photoRequest++; preparingPhoto = false; });
    form.addEventListener("submit", saveHost);
    byId("hostPhotoButton").addEventListener("click", () => photoInput.click());
    photoInput.addEventListener("change", async () => {
        const file = photoInput.files[0];
        if (!file) return;
        const request = ++photoRequest;
        preparingPhoto = true;
        updateEditorControls();
        try {
            const photo = await prepareProfilePhoto(file);
            if (request !== photoRequest) return;
            photoDataUrl = photo;
            renderProfilePhoto(photoPreview, hostName.value, photo);
            formStatus.textContent = "";
        } catch (error) {
            if (request === photoRequest) formStatus.textContent = error.message;
        } finally {
            if (request === photoRequest) {
                preparingPhoto = false;
                photoInput.value = "";
                updateEditorControls();
            }
        }
    });

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && lastRenderDate && lastRenderDate !== getSessionDate()) renderHosts();
    });
    void loadHosts();
}
