import { prepareProfilePhoto, renderProfilePhoto } from "./profile-photo.js";
import { updatePersonalProfile } from "./app-data.js";
import { getSessionDate } from "./date.js";
import { checkSession, goToPage } from "./session.js";
import { bindCurrentLocationButton } from "./current-location.js";

const user = await checkSession().catch(() => null);
if (user) initializeForm(user);

function initializeForm(profile) {
    const byId = (id) => document.getElementById(id);
    const avatar = byId("editProfilePhoto");
    const photoInput = byId("editPhotoInput");
    const changePhotoButton = byId("changeProfilePhotoButton");
    const saveButton = byId("saveProfileButton");
    const cancelButton = byId("cancelProfileButton");
    const backButton = byId("backButton");
    const status = byId("profileFormStatus");
    bindCurrentLocationButton("useCurrentLocationButton", "addressInput", "profileFormStatus");
    const inputs = Object.fromEntries(
        ["fullName", "dob", "gender", "phone", "address"].map((field) => [field, byId(field + "Input")])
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
        for (const input of Object.values(inputs)) input.disabled = saving;
    }

    const returnToProfile = () => goToPage("../pages/profile.html");
    backButton.addEventListener("click", returnToProfile);
    cancelButton.addEventListener("click", returnToProfile);
    changePhotoButton.addEventListener("click", () => photoInput.click());
    for (const input of Object.values(inputs)) {
        input.addEventListener("input", updateActions);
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
            ("address" in changes && values.address.length > 500)) {
            status.textContent = "Check the name, phone number, date of birth, and gender. Keep the address under 500 characters.";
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
