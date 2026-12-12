import {
    addDoc, collection, doc, documentId, getDocs, query,
    serverTimestamp, updateDoc, where
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
    EmailAuthProvider, reauthenticateWithCredential, updatePassword
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { auth, callFunction, db, getMemberAttendance } from "./firebase.js";
import { getSessionDate } from "./date.js";
import { getAttendanceStatus } from "./attendance-model.js";

export function updatePersonalProfile(uid, profile) {
    return updateDoc(doc(db, "users", uid), profile);
}

export async function changeAccountPassword(currentPassword, newPassword) {
    const user = auth.currentUser;
    if (!user?.email) throw new Error("Please sign in again before changing your password.");
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword));
    await updatePassword(user, newPassword);
}

export function submitBugReport(uid, report) {
    return addDoc(collection(db, "bugReports"), {
        ...report,
        reportedBy: uid,
        status: "open",
        createdAt: serverTimestamp()
    });
}

function countsAsClass(session) {
    return session.status === "ended" || session.hasPhysicalAttendance === true || session.hasManualAttendance === true;
}

export function getMonthlyClassStats() {
    return callFunction("getDashboardStatistics");
}

export async function getRecordedAttendanceCounts(date) {
    const snapshot = await getDocs(collection(db, "sessions", date, "attendance"));
    const counts = { present: 0, absent: 0 };
    for (const entry of snapshot.docs) {
        const status = getAttendanceStatus(entry.data());
        if (Object.hasOwn(counts, status)) counts[status]++;
    }
    return counts;
}

function getMembershipDate(user) {
    const joinedAt = user.joinedAt ?? user.createdAt;
    if (!joinedAt) return null;
    const date = joinedAt.toDate?.() ?? new Date(joinedAt);
    return Number.isFinite(date.getTime()) ? getSessionDate(date) : null;
}

export async function getPersonalAttendance(user, today = getSessionDate()) {
    const start = getMembershipDate(user);
    const constraints = [where(documentId(), "<=", today)];
    if (start) constraints.push(where(documentId(), ">=", start));
    const snapshot = await getDocs(query(collection(db, "sessions"), ...constraints));
    const days = snapshot.docs.filter((item) => countsAsClass(item.data()));
    const rows = [];

    // Limit concurrent reads. The user's own attendance is protected by document rules.
    for (let index = 0; index < days.length; index += 15) {
        const batch = await Promise.all(days.slice(index, index + 15).map(async ({ id }) => ({
            date: id,
            record: await getMemberAttendance(user.uid, id)
        })));
        rows.push(...batch);
    }
    return rows;
}
