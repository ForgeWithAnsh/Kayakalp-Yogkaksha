import {
    addDoc, collection, deleteDoc, doc, limit, onSnapshot, orderBy, query,
    serverTimestamp, setDoc, Timestamp, updateDoc, where
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
    deleteObject, getBlob, ref, uploadBytes
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";

export function createAnnouncementRepository(db, storage) {
    const announcements = collection(db, "announcements");
    const announcementRef = (id) => doc(announcements, id);
    const readCollection = (uid) => collection(db, "users", uid, "announcementReads");
    const reactions = (id) => collection(announcementRef(id), "reactions");
    const documents = (snapshot) => snapshot.docs.map((item) => ({ ...item.data(), id: item.id }));

    function subscribeToAnnouncements(onData, onError) {
        let recent = [];
        let pinned = [];
        const emit = () => onData([...new Map([...recent, ...pinned].map((item) => [item.id, item])).values()]);
        const stopRecent = onSnapshot(query(announcements, orderBy("createdAt", "desc"), limit(50)), (snapshot) => {
            recent = documents(snapshot);
            emit();
        }, onError);
        const stopPinned = onSnapshot(query(announcements, where("pinnedUntil", ">", Timestamp.now())), (snapshot) => {
            pinned = documents(snapshot);
            emit();
        }, onError);
        return () => { stopRecent(); stopPinned(); };
    }

    function subscribeToImportantAnnouncements(onData, onError) {
        const important = query(announcements, where("important", "==", true), orderBy("createdAt", "desc"), limit(1));
        return onSnapshot(important, (snapshot) => onData(documents(snapshot)), onError);
    }

    function createAnnouncement(content, uid) {
        return addDoc(announcements, {
            ...content,
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    }

    function updateAnnouncement(id, content) {
        return updateDoc(announcementRef(id), { ...content, updatedAt: serverTimestamp() });
    }

    async function unloadMedia(paths) {
        await Promise.allSettled(paths.map((path) => deleteObject(ref(storage, path))));
    }

    function subscribeToAnnouncementReads(uid, onData, onError) {
        return onSnapshot(readCollection(uid), (snapshot) => {
            onData(new Set(snapshot.docs.map(({ id }) => id)));
        }, onError);
    }

    function markAnnouncementRead(uid, id) {
        return setDoc(doc(readCollection(uid), id), { readAt: serverTimestamp() });
    }

    function subscribeToAnnouncementReactions(id, onData, onError) {
        return onSnapshot(reactions(id), (snapshot) => {
            onData(new Map(snapshot.docs.map((item) => [item.id, item.data().choice])));
        }, onError);
    }

    function setAnnouncementReaction(id, uid, choice) {
        const reaction = doc(reactions(id), uid);
        return choice ? setDoc(reaction, { choice }) : deleteDoc(reaction);
    }

    async function uploadAnnouncementMedia(uid, kind, blob) {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
        const path = "announcementMedia/" + uid + "/" + id + "/" + kind;
        await uploadBytes(ref(storage, path), blob, { contentType: blob.type });
        return path;
    }

    return {
        announcementViewerKey: (user) => user.uid,
        createAnnouncement,
        deleteAnnouncement: (id) => deleteDoc(announcementRef(id)),
        loadAnnouncementMedia: (path) => getBlob(ref(storage, path)),
        markAnnouncementRead,
        pinAnnouncement: (id, pinnedUntil) => updateDoc(announcementRef(id), { pinnedUntil }),
        setAnnouncementReaction,
        subscribeToAnnouncementReactions,
        subscribeToAnnouncementReads,
        subscribeToAnnouncements,
        subscribeToImportantAnnouncements,
        unloadAnnouncementMedia: unloadMedia,
        updateAnnouncement,
        uploadAnnouncementMedia
    };
}
