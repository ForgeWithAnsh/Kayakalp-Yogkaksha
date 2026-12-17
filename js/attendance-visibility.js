import { doc, getDoc, onSnapshot, setDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";

export const attendanceVisibilityOptions = Object.freeze({
    all: "Full attendance details",
    today: "Today’s status only",
    none: "Hide attendance entirely"
});

const roles = ["admin", "host", "moderator", "member"];
const reference = doc(db, "attendanceVisibility", "config");

function normalizeVisibility(value = {}) {
    return Object.fromEntries(roles.map((role) => [role,
        Object.hasOwn(attendanceVisibilityOptions, value[role]) ? value[role] : "all"
    ]));
}

export async function loadAttendanceVisibility() {
    const snapshot = await getDoc(reference);
    return normalizeVisibility(snapshot.data()?.roles);
}

export async function getAttendanceVisibility(role) {
    const settings = await loadAttendanceVisibility();
    return settings[role] || "all";
}

export function watchAttendanceVisibility(role, onValue, onError) {
    return onSnapshot(reference, (snapshot) => {
        const settings = normalizeVisibility(snapshot.data()?.roles);
        onValue(settings[role] || "all");
    }, onError);
}

export async function saveAttendanceVisibility(settings) {
    const roles = normalizeVisibility(settings);
    await setDoc(reference, { roles });
    return roles;
}
