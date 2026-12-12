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
    const isAdmin = user.role === "admin";
    const canPublish = isAdmin || user.role === "host";
    const owner = hostProfileOwnerKey(user);
    const removing = new Set();

    let profiles = [];
    let order = [];
    let editing;
    let photoDataUrl;
    let initialExperience = 0;
    let saving = false;
    let moving = false;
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
        if (!canPublish || saving || (host && host.id !== owner)) return;
        if (host && removing.has(host.id)) return;
        if (!host && profiles.some(({ id }) => id === owner)) return;

        editing = host;
        photoRequest++;
        preparingPhoto = false;
        form.reset();
        const today = getSessionDate();
        editorTitle.textContent = host ? "Edit host profile" : "Add host profile";
        hostName.value = host?.name ?? user.fullName ?? "";
        hostLocation.value = host?.location ?? user.park ?? "";
        hostAge.value = host ? (host.age ?? "") : (ageOnDate(user.dob, today) ?? "");
        initialExperience = hostExperienceMonths(host ?? {}, today) ?? 0;
        hostYears.value = Math.floor(initialExperience / 12);
        hostMonths.value = initialExperience % 12;
        hostIntroduction.value = host?.introduction ?? "";
        photoDataUrl = host?.photoDataUrl ?? user.photoDataUrl;
        renderProfilePhoto(photoPreview, hostName.value, photoDataUrl);
        formStatus.textContent = "";
        updateEditorControls();
        editor.showModal();
    }

    function createCard(host, index, count, today) {
        const card = template.content.firstElementChild.cloneNode(true);
        renderProfilePhoto(card.querySelector(".host-avatar"), host.name, host.photoDataUrl);
        card.querySelector("h2").textContent = host.name;
        card.querySelector(".host-branch").textContent = host.location ?? "";
        card.querySelector(".host-age").textContent = Number.isInteger(host.age) ? "Age: " + host.age : "";
        const experience = hostExperienceMonths(host, today);
        card.querySelector(".host-experience").textContent = experience === null
            ? (host.experience ?? "")
            : "Experience: " + formatHostExperience(experience);
        card.querySelector(".host-introduction").textContent = host.introduction ?? "";

        const own = canPublish && host.id === owner;
        const edit = card.querySelector(".edit-host");
        const remove = card.querySelector(".delete-host");
        const up = card.querySelector(".move-host-up");
        const down = card.querySelector(".move-host-down");
        edit.hidden = !own;
        remove.hidden = !own && !isAdmin;
        up.hidden = down.hidden = !isAdmin || count < 2;
        card.querySelector(".host-actions").hidden = !own && !isAdmin;
        remove.disabled = removing.has(host.id);
        up.disabled = moving || index === 0;
        down.disabled = moving || index === count - 1;
        edit.addEventListener("click", () => openEditor(host));
        remove.addEventListener("click", () => void removeHost(host));
        up.addEventListener("click", () => void moveHost(host.id, -1));
        down.addEventListener("click", () => void moveHost(host.id, 1));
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
            const [snapshot, ordering] = await Promise.all([getDocs(hosts), getDoc(orderRef)]);
            if (version !== loadVersion) return;
            profiles = snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }))
                .filter(({ name }) => typeof name === "string" && name.trim());
            order = ordering.data()?.hostIds ?? [];
            renderHosts();
        } catch {
            if (version === loadVersion) status.textContent = "Could not load the host profiles. Reload the page to try again.";
        }
    }

    async function moveHost(id, direction) {
        if (!isAdmin || moving) return;
        moving = true;
        renderHosts();
        try {
            order = await runTransaction(db, async (transaction) => {
                const prior = (await transaction.get(orderRef)).data()?.hostIds ?? [];
                const ids = sortHosts(profiles, prior).map((host) => host.id);
                const from = ids.indexOf(id);
                const to = from + direction;
                if (from === -1 || to < 0 || to >= ids.length) return prior;
                [ids[from], ids[to]] = [ids[to], ids[from]];
                transaction.set(orderRef, { hostIds: ids });
                return ids;
            });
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
            await setDoc(doc(db, "hosts", owner), host);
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

    if (canPublish) {
        listLocations().then((locations) => {
            byId("hostLocationOptions").replaceChildren(...locations.map((location) => new Option(location, location)));
        }).catch(() => {});
    }
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && lastRenderDate && lastRenderDate !== getSessionDate()) renderHosts();
    });
    void loadHosts();
}
