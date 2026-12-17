import { listLocations, setLocationActive } from "./locations.js";
import { checkSession, goToPage, isAdmin, signOutUser } from "./session.js";
import { loadRolePermissions, permissionLabels, roleHasPermission, saveRolePermissions } from "./role-permissions.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { prepareProfilePhoto } from "./profile-photo.js";
import { attendanceVisibilityOptions, loadAttendanceVisibility, saveAttendanceVisibility } from "./attendance-visibility.js";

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
        void initializeAttendanceVisibilityEditor();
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

async function initializeAttendanceVisibilityEditor() {
    const section = document.getElementById("attendanceVisibilitySection");
    const controls = document.getElementById("attendanceVisibilityControls");
    const status = document.getElementById("attendanceVisibilityStatus");
    const save = document.getElementById("saveAttendanceVisibility");
    const labels = { admin: "Admin", host: "Host", moderator: "Moderator", member: "Member" };
    let values;
    try {
        values = await loadAttendanceVisibility();
    } catch {
        section.hidden = false;
        status.textContent = "Could not load attendance visibility settings.";
        return;
    }
    section.hidden = false;
    for (const role of Object.keys(labels)) {
        const row = document.createElement("label");
        row.className = "attendance-visibility-row";
        const title = document.createElement("span");
        title.textContent = labels[role];
        const select = document.createElement("select");
        select.setAttribute("aria-label", `${labels[role]} personal attendance visibility`);
        for (const [value, optionLabel] of Object.entries(attendanceVisibilityOptions)) {
            select.add(new Option(optionLabel, value));
        }
        select.value = values[role];
        select.addEventListener("change", () => { values[role] = select.value; });
        row.append(title, select);
        controls.append(row);
    }
    save.disabled = false;
    save.addEventListener("click", async () => {
        save.disabled = true;
        status.textContent = "Saving attendance visibility…";
        try {
            values = await saveAttendanceVisibility(values);
            status.textContent = "Attendance visibility saved.";
        } catch {
            status.textContent = "Could not save attendance visibility. Check the Firestore rules and try again.";
        } finally { save.disabled = false; }
    });
}

async function initializeHomeAppearance() {
    const brandingForm = document.getElementById("brandingForm");
    const logoFile = document.getElementById("brandingFile");
    const logoPreview = document.getElementById("brandingPreview");
    const logoStatus = document.getElementById("brandingStatus");
    const logoSave = brandingForm.querySelector('[type="submit"]');
    try {
        const branding = await getDoc(doc(db, "siteSettings", "branding"));
        const logo = branding.data()?.photoDataUrl;
        if (logo) { logoPreview.src = logo; logoPreview.hidden = false; }
        logoSave.disabled = false;
    } catch {
        logoStatus.textContent = "Could not load the organization logo. Reload before saving.";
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

}
