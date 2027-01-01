import {
    collection,
    doc,
    getDocsFromServer,
    query,
    where
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { callFunction, db } from "./firebase.js";
import { developerEmail } from "./developer-access.js";

function documents(snapshot) {
    return snapshot.docs.map((document) => ({ ...document.data(), uid: document.id }));
}

export async function loadMembers({ park, role }) {
    const collectionName = role === "admin" || role === "host" ? "users" : "attendanceRoster";
    const filters = [where("approvalStatus", "==", "approved")];
    if (collectionName === "users") filters.push(where("email", "!=", developerEmail));
    if (park) filters.push(where("park", "==", park));
    try {
        const snapshot = await getDocsFromServer(query(collection(db, collectionName), ...filters));
        return documents(snapshot);
    } catch (error) {
        if (role !== "host" || error.code !== "permission-denied") throw error;
        const roster = await getDocsFromServer(query(
            collection(db, "attendanceRoster"),
            where("approvalStatus", "==", "approved"),
            where("park", "==", park)
        ));
        return documents(roster);
    }
}

export async function loadAttendanceRecords({ date, park }) {
    const filters = park ? [where("park", "==", park)] : [];
    const snapshot = await getDocsFromServer(query(collection(doc(db, "sessions", date), "attendance"), ...filters));
    return documents(snapshot);
}

export async function loadAttendanceDay({ date, park, role }) {
    const locationFilters = park ? [where("park", "==", park)] : [];
    const sessionRef = doc(db, "sessions", date);
    const attendance = query(collection(sessionRef, "attendance"), ...locationFilters);
    const [members, records] = await Promise.all([
        loadMembers({ park, role }),
        getDocsFromServer(attendance)
    ]);

    return {
        members,
        records: documents(records)
    };
}

export function saveAttendanceDay({ date, changes }) {
    return callFunction("saveManualAttendance", { date, changes });
}

