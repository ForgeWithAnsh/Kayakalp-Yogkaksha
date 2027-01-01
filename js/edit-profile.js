import { untranslatedOption } from "./language-locale.js";
import { prepareProfilePhoto, renderProfilePhoto } from "./profile-photo.js";
import { updatePersonalProfile } from "./app-data.js";
import { getSessionDate } from "./date.js";
import { checkSession, goToPage } from "./session.js";
import { bindCurrentLocationButton } from "./current-location.js";
import { listLocations } from "./locations.js";

const user = await checkSession().catch(() => null);
if (user) void initializeForm(user);

async function initializeForm(profile) {
    const byId = (id) => document.getElementById(id);
    const avatar = byId("editProfilePhoto");
    const photoInput = byId("editPhotoInput");
    const changePhotoButton = byId("changeProfilePhotoButton");
    const saveButton = byId("saveProfileButton");
    const cancelButton = byId("cancelProfileButton");
    const backButton = byId("backButton");
    const status = byId("profileFormStatus");
    bindCurrentLocationButton("useCurrentLocationButton", "addressInput", "currentLocationStatus");
    const locationInput = byId("parkInput");
    const locations = await listLocations({ includeInactive: true }).catch((error) => {
        console.error("Could not load profile locations", error);
        status.textContent = "Could not load locations. Check your connection and reload.";
        return [];
    });
    for (const location of locations) {
        const option = untranslatedOption(`${location.name}${location.active ? "" : " (inactive)"}`, location.id);
        option.disabled = !location.active && location.id !== profile.park;
        locationInput.add(option);
    }
    if (profile.park && !locations.some((location) => location.id === profile.park)) {
        locationInput.add(untranslatedOption(profile.park, profile.park));
    }
    locationInput.value = profile.park ?? "";
    const isHost = profile.role === "host" && !profile.isDeveloper;
    byId("hostLocationHelp").hidden = !isHost;
    const inputs = Object.fromEntries(
        ["fullName", "dob", "gender", "phone", "address", "park"].map((field) => [field, byId(field === "park" ? "parkInput" : field + "Input")])
    );
    for (const [field, input] of Object.entries(inputs)) input.value = profile[field] ?? "";
    renderProfilePhoto(avatar, profile.fullName, profile.photoDataUrl);
    byId("emailInput").value = profile.email ?? "";
    inputs.dob.max = getSessionDate();

    const readFields = () => Object.fromEntries(
        Object.entries(inputs).map(([field, input]) => [field, input.value.trim()])
    );
    const initialValues = readFields();
    const getChanges = (values) => Object.fromEntries(
        Object.entries(values).filter(([field, value]) => value !== initialValues[field])
    );
    let stagedPhoto = "";
    let photoRequest = 0;
    let preparingPhoto = false;
    let saving = false;

    function updateActions() {
        const dirty = Boolean(stagedPhoto) || Object.keys(getChanges(readFields())).length > 0;
        cancelButton.hidden = !dirty && !preparingPhoto;
        saveButton.disabled = !dirty || preparingPhoto || saving;
        cancelButton.disabled = backButton.disabled = photoInput.disabled = saving;
        changePhotoButton.disabled = saving;
        for (const [field, input] of Object.entries(inputs)) input.disabled = saving || (field === "park" && isHost);
    }

    const returnToProfile = () => goToPage("../pages/profile.html");
    backButton.addEventListener("click", returnToProfile);
    cancelButton.addEventListener("click", returnToProfile);
    changePhotoButton.addEventListener("click", () => photoInput.click());
    for (const input of Object.values(inputs)) {
        input.addEventListener("input", updateActions);
        input.addEventListener("change", updateActions);
    }

    photoInput.addEventListener("change", async () => {
        const request = ++photoRequest;
        const file = photoInput.files[0];
        preparingPhoto = Boolean(file);
        status.textContent = preparingPhoto ? "Preparing photo…" : "";
        updateActions();
        try {
            const photo = await prepareProfilePhoto(file);
            if (request !== photoRequest) return;
            stagedPhoto = photo;
            renderProfilePhoto(avatar, inputs.fullName.value, stagedPhoto || profile.photoDataUrl);
            status.textContent = "";
        } catch (error) {
            if (request !== photoRequest) return;
            photoInput.value = "";
            status.textContent = error.message;
        } finally {
            if (request === photoRequest) {
                preparingPhoto = false;
                updateActions();
            }
        }
    });

    saveButton.addEventListener("click", async () => {
        if (saveButton.disabled) return;
        const values = readFields();
        const changes = getChanges(values);
        const phoneChanged = "phone" in changes;
        const dobChanged = "dob" in changes;
        if (("fullName" in changes && (!values.fullName || values.fullName.length > 100)) ||
            (phoneChanged && !/^\d{10}$/.test(values.phone)) ||
            (dobChanged && (!values.dob || values.dob > inputs.dob.max)) ||
            ("gender" in changes && !values.gender) ||
            ("address" in changes && values.address.length > 500) ||
            ("park" in changes && (!values.park || values.park.length > 100))) {
            status.textContent = "Check the name, phone, date of birth, gender, and class location. Keep the address under 500 characters.";
            return;
        }

        if (stagedPhoto) changes.photoDataUrl = stagedPhoto;
        saving = true;
        updateActions();
        status.textContent = "Saving changes…";
        try {
            await updatePersonalProfile(profile.uid, changes);
            returnToProfile();
        } catch {
            status.textContent = "We couldn’t save your changes. Try again.";
            saving = false;
            updateActions();
        }
    });
    updateActions();
}
