import {
    collection,
    doc,
    getDocs,
    getDocsFromServer,
    query,
    where
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { callFunction, db } from "./firebase.js";

function documents(snapshot) {
    return snapshot.docs.map((document) => ({ ...document.data(), uid: document.id }));
}

export async function loadAttendanceDay({ date, park, role }) {
    const locationFilters = park ? [where("park", "==", park)] : [];
    const sessionRef = doc(db, "sessions", date);
    const attendance = query(collection(sessionRef, "attendance"), ...locationFilters);
    const [roster, records] = await Promise.all([
        role === "admin"
            ? getDocs(query(collection(db, "users"), where("approvalStatus", "==", "approved")))
                .then((snapshot) => ({ members: documents(snapshot) }))
            : callFunction("getAttendanceMembers", {}),
        getDocsFromServer(attendance)
    ]);

    return {
        members: roster.members ?? [],
        records: documents(records)
    };
}

export function saveAttendanceDay({ date, changes }) {
    return callFunction("saveManualAttendance", { date, changes });
}

