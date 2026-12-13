import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";

export const permissionLabels = Object.freeze({
    manageLocations: "Edit locations",
    manageRoutine: "Edit class routines",
    manageYogaLibrary: "Add, remove, and reorder asanas",
    uploadYogaVideos: "Upload or remove asana videos",
    manageAttendance: "Mark attendance",
    submitWellness: "Submit personal wellness log",
    manageWellness: "View and edit wellness records",
    publishAnnouncements: "Publish announcements",
    manageMembers: "View members and manage roles"
});

export const defaultRolePermissions = Object.freeze({
    admin: Object.fromEntries(Object.keys(permissionLabels).map((key) => [key, true])),
    host: { manageLocations: false, manageRoutine: true, manageYogaLibrary: false, uploadYogaVideos: true, manageAttendance: true, submitWellness: true, manageWellness: true, publishAnnouncements: true, manageMembers: true },
    moderator: { manageLocations: false, manageRoutine: false, manageYogaLibrary: false, uploadYogaVideos: false, manageAttendance: true, submitWellness: true, manageWellness: false, publishAnnouncements: false, manageMembers: false },
    member: { ...Object.fromEntries(Object.keys(permissionLabels).map((key) => [key, false])), submitWellness: true }
});

const permissionRef = doc(db, "rolePermissions", "config");

export async function loadRolePermissions() {
    const snapshot = await getDoc(permissionRef);
    const stored = snapshot.data()?.roles ?? {};
    return Object.fromEntries(Object.entries(defaultRolePermissions).map(([role, defaults]) => [
        role,
        Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [
            key,
            role === "admin" ? true : (typeof stored[role]?.[key] === "boolean" ? stored[role][key] : fallback)
        ]))
    ]));
}

export async function saveRolePermissions(roles) {
    const safeRoles = await loadRolePermissions();
    for (const role of ["host", "moderator", "member"]) {
        for (const permission of Object.keys(permissionLabels)) {
            if (typeof roles?.[role]?.[permission] === "boolean") safeRoles[role][permission] = roles[role][permission];
        }
    }
    await setDoc(permissionRef, { roles: safeRoles });
    return safeRoles;
}

export async function roleHasPermission(role, permission) {
    if (!Object.hasOwn(permissionLabels, permission)) return false;
    const roles = await loadRolePermissions();
    return roles[role]?.[permission] === true;
}
