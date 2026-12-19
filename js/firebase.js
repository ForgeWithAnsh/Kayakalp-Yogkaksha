import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import {
    createUserWithEmailAndPassword,
    getAuth,
    sendPasswordResetEmail,
    signInWithEmailAndPassword
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import {
    collection,
    doc,
    getCountFromServer,
    getDoc,
    getDocs,
    getFirestore,
    query,
    serverTimestamp,
    setDoc,
    updateDoc,
    where
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
    getFunctions,
    httpsCallable
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-functions.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import { getSessionDate } from "./date.js";
import { developerEmail } from "./developer-access.js";
import { createAnnouncementRepository } from "./firestore-announcements.js";

const app = initializeApp({
    apiKey: "AIzaSyCBHVrl8Z5Sm-zrPQKr2z6jVeHNoFecjHI",
    authDomain: "kayakalp-yogkaksha.firebaseapp.com",
    projectId: "kayakalp-yogkaksha",
    storageBucket: "kayakalp-yogkaksha.firebasestorage.app",
    messagingSenderId: "130698594967",
    appId: "1:130698594967:web:5ee192fb0a46223a21b7d2"
});

export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app);
export const storage = getStorage(app);
export const hostProfileOwnerKey = (user) => user.uid;
export { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

export async function callFunction(name, payload) {
    const result = await httpsCallable(functions, name)(payload);
    return result.data;
}

export async function signUp(email, password) {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    return credential.user;
}

export async function loginUser(email, password) {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    return credential.user;
}

export function resetPassword(email) {
    return sendPasswordResetEmail(auth, email);
}

export async function saveUserData(uid, { fullName, dob, gender, phone, address, park, health, photoDataUrl }) {
    const user = auth.currentUser;
    if (!user?.email || user.uid !== uid) {
        throw new Error("Sign in again before submitting the registration.");
    }

    await setDoc(doc(db, "users", uid), {
        fullName,
        dob,
        gender,
        phone,
        address,
        park,
        health,
        ...(photoDataUrl ? { photoDataUrl } : {}),
        email: user.email,
        role: "member",
        approvalStatus: "pending",
        createdAt: serverTimestamp()
    });
}

function usersByApprovalStatus(status, park, emailDirection) {
    const filters = [where("approvalStatus", "==", status)];
    if (park) filters.push(where("park", "==", park));
    // Split the `email != developerEmail` condition into two explicit ranges.
    // Firestore rules can reliably prove each query excludes the hidden
    // developer profile, whereas a not-equal filter may be denied by rules.
    filters.push(where("email", emailDirection === "before" ? "<" : ">", developerEmail));
    return query(collection(db, "users"), ...filters);
}

export async function getUsersByApprovalStatus(status, park) {
    const snapshots = await Promise.all([
        getDocs(usersByApprovalStatus(status, park, "before")),
        getDocs(usersByApprovalStatus(status, park, "after"))
    ]);
    return snapshots.flatMap((snapshot) => snapshot.docs.map((entry) => ({ ...entry.data(), uid: entry.id })));
}

async function countUsers(status, park) {
    if (park === "") return 0;
    const snapshots = await Promise.all([
        getCountFromServer(usersByApprovalStatus(status, park, "before")),
        getCountFromServer(usersByApprovalStatus(status, park, "after"))
    ]);
    return snapshots.reduce((count, snapshot) => count + snapshot.data().count, 0);
}

export function getPendingRequestCount(park) {
    return countUsers("pending", park);
}

export function getApprovedMemberCount() {
    return countUsers("approved");
}

export async function updateApprovalStatus(uid, status) {
    return callFunction("setMemberApproval", { uid, status });
}

export async function updateMemberRole(uid, role) {
    await updateDoc(doc(db, "users", uid), { role });
}

export async function getMemberAttendance(uid, date = getSessionDate()) {
    const snapshot = await getDoc(doc(db, "sessions", date, "attendance", uid));
    return snapshot.data() ?? null;
}

export const {
    announcementViewerKey,
    createAnnouncement,
    deleteAnnouncement,
    loadAnnouncementMedia,
    markAnnouncementRead,
    pinAnnouncement,
    setAnnouncementReaction,
    subscribeToAnnouncementReactions,
    subscribeToAnnouncementReads,
    subscribeToAnnouncements,
    subscribeToImportantAnnouncements,
    unloadAnnouncementMedia,
    updateAnnouncement,
    uploadAnnouncementMedia
} = createAnnouncementRepository(db, storage);
