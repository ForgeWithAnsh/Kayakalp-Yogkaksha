import { listLocations, setLocationActive } from "./locations.js";
import { checkSession, goToPage, isAdmin, signOutUser } from "./session.js";
import { loadRolePermissions, permissionLabels, roleHasPermission, saveRolePermissions } from "./role-permissions.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { prepareProfilePhoto } from "./profile-photo.js";

const user = await checkSession().catch(() => null);
if (user) {
    document.getElementById("backButton").addEventListener("click", () => goToPage("../index.html"));
    document.getElementById("settingsSignOut").addEventListener("click", async (event) => {
        if (!window.confirm("Sign out of Patanjali Kayakalp Yogkaksha?")) return;
        const button = event.currentTarget;
        button.disabled = true;
        try {
            await signOutUser();
            goToPage("../pages/login.html");
        } catch {
            button.disabled = false;
            document.getElementById("settingsStatus").textContent = "We couldn’t sign you out. Try again.";
        }
    });
    void initializeSettings(user);
}

async function initializeSettings(user) {
    if (await roleHasPermission(user.role, "manageLocations").catch(() => false)) initializeLocationSettings();
    if (isAdmin()) {
        document.getElementById("adminControlCenter").hidden = false;
        document.getElementById("homeAppearanceSettings").hidden = false;
        void initializeHomeAppearance();
        initializePermissionEditor();
    }
}

function initializeLocationSettings() {
    const admin = document.getElementById("adminSettings");
    const locationName = document.getElementById("newLocation");
    const locationList = document.getElementById("locationList");
    const status = document.getElementById("adminSettingsStatus");
    admin.hidden = false;

    async function showLocations() {
        const locations = await listLocations({ includeInactive: true });
        locationList.replaceChildren(...locations.map((location, index) => {
            const entry = document.createElement("li");
            const label = document.createElement("span");
            label.textContent = location.name + (location.active ? "" : " (inactive)");
            const controls = document.createElement("div");
            controls.className = "location-controls";
            for (const [offset, text] of [[-1, "Move up"], [1, "Move down"]]) {
                const move = document.createElement("button");
                move.type = "button";
                move.textContent = text;
                move.disabled = index + offset < 0 || index + offset >= locations.length;
                move.setAttribute("aria-label", text + " " + location.name);
                move.addEventListener("click", async () => {
                    const reordered = [...locations];
                    [reordered[index], reordered[index + offset]] = [reordered[index + offset], reordered[index]];
                    move.disabled = true;
                    try {
                        await Promise.all(reordered.map((item, order) => setLocationActive(item.name, item.active, order)));
                        await showLocations();
                        status.textContent = "Location order saved.";
                    } catch {
                        status.textContent = "Could not change the location order.";
                    }
                });
                controls.append(move);
            }
            const active = document.createElement("button");
            active.type = "button";
            active.textContent = location.active ? "Deactivate" : "Reactivate";
            active.addEventListener("click", async () => {
                if (location.active && !window.confirm("Remove " + location.name + " from new registrations?")) return;
                active.disabled = true;
                try {
                    await setLocationActive(location.name, !location.active, location.order);
                    await showLocations();
                    status.textContent = location.name + (location.active ? " deactivated." : " reactivated.");
                } catch {
                    status.textContent = "We couldn’t update that location. Try again.";
                }
            });
            controls.append(active);
            entry.append(label, controls);
            return entry;
        }));
    }

    showLocations().catch(() => { status.textContent = "We couldn’t load locations."; });
    document.getElementById("locationSettings").addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = event.submitter;
        button.disabled = true;
        try {
            const current = await listLocations({ includeInactive: true });
            const enteredName = locationName.value.trim().replace(/\s+/g, " ");
            const existing = current.find((item) => item.name.toLowerCase() === enteredName.toLowerCase());
            await setLocationActive(existing?.name ?? enteredName, true, existing?.order ?? current.length);
            await showLocations();
            status.textContent = existing ? "That location is already listed; it is now active." : "Location saved.";
            locationName.value = "";
        } catch {
            status.textContent = "We couldn’t save the location. Check the name and try again.";
        } finally { button.disabled = false; }
    });

}

async function initializePermissionEditor() {
    const section = document.getElementById("rolePermissionsSection");
    const matrix = document.getElementById("rolePermissionMatrix");
    const status = document.getElementById("permissionStatus");
    const roles = await loadRolePermissions().catch(() => null);
    if (!roles) { status.textContent = "Could not load role permissions."; section.hidden = false; return; }
    section.hidden = false;

    const heading = document.createElement("div");
    heading.className = "permission-row permission-heading";
    heading.append(Object.assign(document.createElement("strong"), { textContent: "Permission" }));
    for (const role of ["admin", "host", "moderator", "member"]) {
        const label = document.createElement("strong");
        label.textContent = role[0].toUpperCase() + role.slice(1);
        heading.append(label);
    }
    matrix.replaceChildren(heading);

    for (const [permission, title] of Object.entries(permissionLabels)) {
        const row = document.createElement("div");
        row.className = "permission-row";
        const name = document.createElement("span");
        name.textContent = title;
        row.append(name);
        for (const role of ["admin", "host", "moderator", "member"]) {
            const label = document.createElement("label");
            label.className = "permission-cell";
            label.dataset.role = role[0].toUpperCase() + role.slice(1);
            const input = document.createElement("input");
            input.type = "checkbox";
            input.checked = roles[role][permission];
            input.disabled = role === "admin";
            input.setAttribute("aria-label", `${title}: ${role}`);
            if (role !== "admin") input.addEventListener("change", () => { roles[role][permission] = input.checked; });
            label.append(input);
            row.append(label);
        }
        matrix.append(row);
    }

    const save = document.createElement("button");
    save.type = "button";
    save.className = "settings-button";
    save.textContent = "Save role permissions";
    save.addEventListener("click", async () => {
        save.disabled = true;
        status.textContent = "Saving permissions…";
        try {
            await saveRolePermissions(roles);
            status.textContent = "Role permissions saved.";
        } catch {
            status.textContent = "Could not save permissions. Check the Firestore rules and try again.";
        } finally { save.disabled = false; }
    });
    matrix.after(save);
}

async function prepareGreetingImage(file) {
    if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error("Choose a JPG, PNG or WebP image up to 10 MB.");
    }
    const bitmap = await createImageBitmap(file);
    try {
        const scale = Math.min(1, 900 / bitmap.width, 300 / bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.85, 0.7, 0.55, 0.4, 0.25]) {
            const image = canvas.toDataURL("image/jpeg", quality);
            if (image.length <= 47000) return image;
        }
        throw new Error("This image is too detailed. Choose a simpler image.");
    } finally { bitmap.close(); }
}

async function initializeHomeAppearance() {
    const byId = (id) => document.getElementById(id);
    const brandingForm = byId("brandingForm");
    const logoFile = byId("brandingFile");
    const logoPreview = byId("brandingPreview");
    const logoStatus = byId("brandingStatus");
    const form = byId("greetingForm");
    const mode = byId("greetingMode");
    const text = byId("greetingText");
    const font = byId("greetingFont");
    const color = byId("greetingColor");
    const size = byId("greetingSize");
    const imageFile = byId("greetingImage");
    const preview = byId("greetingPreview");
    const status = byId("greetingStatus");
    const save = form.querySelector('[type="submit"]');
    const logoSave = brandingForm.querySelector('[type="submit"]');
    const reset = byId("resetGreeting");
    let imageData = "";
    let imageRequest = 0;
    let preparing = false;
    let loaded = false;
    const defaults = { mode: "text", text: "{greeting}, {name}", fontFamily: "serif", color: "#143b2a", fontSize: 48, imageDataUrl: "" };

    function updateMode() {
        byId("greetingTextOptions").hidden = mode.value !== "text";
        byId("greetingImageOptions").hidden = mode.value !== "image";
        size.disabled = mode.value !== "text";
        save.disabled = preparing || !loaded;
    }
    function populate(value) {
        mode.value = value.mode || "text";
        text.value = value.text || defaults.text;
        font.value = value.fontFamily || defaults.fontFamily;
        color.value = value.color || defaults.color;
        size.value = value.fontSize || defaults.fontSize;
        imageData = value.imageDataUrl || "";
        preview.hidden = !imageData;
        if (imageData) preview.src = imageData;
        else preview.removeAttribute("src");
        imageFile.value = "";
        updateMode();
    }
    populate(defaults);
    try {
        const [branding, greeting] = await Promise.all([
            getDoc(doc(db, "siteSettings", "branding")),
            getDoc(doc(db, "siteSettings", "greeting"))
        ]);
        const logo = branding.data()?.photoDataUrl;
        if (logo) { logoPreview.src = logo; logoPreview.hidden = false; }
        if (greeting.exists()) populate({ ...defaults, ...greeting.data() });
        loaded = true;
        logoSave.disabled = false;
        reset.disabled = false;
        updateMode();
    } catch {
        status.textContent = "Could not load the current appearance settings. Reload before saving.";
        save.disabled = true;
        brandingForm.querySelector('[type="submit"]').disabled = true;
        return;
    }

    brandingForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = brandingForm.querySelector('[type="submit"]');
        button.disabled = true;
        logoStatus.textContent = "Saving logo…";
        try {
            const photoDataUrl = await prepareProfilePhoto(logoFile.files[0]);
            if (!photoDataUrl) throw new Error("Choose a logo first.");
            await setDoc(doc(db, "siteSettings", "branding"), { photoDataUrl });
            logoPreview.src = photoDataUrl;
            logoPreview.hidden = false;
            logoFile.value = "";
            logoStatus.textContent = "Organization logo saved.";
        } catch (error) {
            logoStatus.textContent = error.message?.startsWith("Choose") || error.message?.startsWith("This")
                ? error.message : "Could not save the logo. Try again.";
        } finally { button.disabled = false; }
    });

    mode.addEventListener("change", updateMode);
    imageFile.addEventListener("change", async () => {
        const request = ++imageRequest;
        if (!imageFile.files[0]) return;
        preparing = true;
        updateMode();
        status.textContent = "Preparing image…";
        try {
            const image = await prepareGreetingImage(imageFile.files[0]);
            if (request !== imageRequest) return;
            imageData = image;
            preview.src = image;
            preview.hidden = false;
            status.textContent = "Image ready to save.";
        } catch (error) {
            if (request !== imageRequest) return;
            imageFile.value = "";
            status.textContent = error.message || "Could not prepare this image.";
        } finally {
            if (request === imageRequest) { preparing = false; updateMode(); }
        }
    });
    reset.addEventListener("click", () => {
        imageRequest++;
        preparing = false;
        populate(defaults);
        status.textContent = "Standard greeting selected. Save to apply it.";
    });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (preparing) return;
        if (mode.value === "image" && !imageData) {
            status.textContent = "Choose a greeting image first.";
            imageFile.focus();
            return;
        }
        const greeting = {
            mode: mode.value, text: text.value.trim(), fontFamily: font.value,
            color: color.value, fontSize: Number(size.value), imageDataUrl: imageData
        };
        save.disabled = true;
        status.textContent = "Saving greeting…";
        try {
            await setDoc(doc(db, "siteSettings", "greeting"), greeting);
            status.textContent = "Home greeting saved.";
        } catch { status.textContent = "Could not save the greeting. Try again."; }
        finally { updateMode(); }
    });
}
