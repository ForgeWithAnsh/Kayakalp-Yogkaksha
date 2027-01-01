import { displayLocale } from "./language-locale.js";
import {
    addDoc, collection, collectionGroup, doc, getDoc, getDocs, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { getSessionDate } from "./date.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";
import { renderProfilePhoto } from "./profile-photo.js";
import { developerEmail } from "./developer-access.js";
import { listLocations } from "./locations.js";

const byId = (id) => document.getElementById(id);
const fieldNames = { running: "Running", suryaNamaskar: "Surya Namaskar", weight: "Weight" };
const maxScreenshotLength = 280000;
const dateFormat = new Intl.DateTimeFormat(displayLocale, { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const sessionDate = getSessionDate();

function entryRef(uid, sessionId) { return doc(db, "wellnessLogs", uid, "days", sessionId); }
function evidenceRef(uid, sessionId) { return doc(db, "wellnessLogs", uid, "days", sessionId, "evidence", "running"); }
function sessionRef(sessionId) { return doc(db, "wellnessSessions", sessionId); }
function memberAccessRef(sessionId, uid) { return doc(db, "wellnessSessions", sessionId, "memberEditAccess", uid); }
function dateLabel(date) { return dateFormat.format(new Date(`${date}T00:00:00+05:30`)); }
function selectedFields(session) { return Array.isArray(session?.fields) ? session.fields.filter((field) => field in fieldNames) : []; }
function recordSummary(entry) {
    const values = [];
    if (entry.weightKg != null) values.push(`W: ${entry.weightKg} kg`);
    if (entry.suryaNamaskarCount != null) values.push(`S: ${entry.suryaNamaskarCount}`);
    if (entry.runningDistanceKm != null) values.push(`R: ${entry.runningDistanceKm} km`);
    if (entry.runningDurationMinutes != null) values.push(`${entry.runningDurationMinutes} min`);
    return values.join(" · ") || "No measurements";
}

const wellnessActionIcons = {
    screenshot: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="12" cy="12" r="3"></circle><path d="m7 5 1.2-2h7.6L17 5"></path></svg>',
    history: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"></path><path d="M3 3v5h5m4-1v5l3 2"></path></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"></path></svg>',
    delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18m-2 0-1 14H6L5 6m3 0V4h8v2m-7 4v6m4-6v6"></path></svg>',
    view: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"></rect><path d="M8 10V7a4 4 0 1 1 8 0v3"></path></svg>',
    unlock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"></rect><path d="M8 10V7a4 4 0 0 1 7.5-2"></path></svg>'
};

function setWellnessAction(button, icon, label) {
    button.classList.add("wellness-icon-action");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = wellnessActionIcons[icon];
}

async function compressScreenshot(file) {
    if (!file) return "";
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error("Choose a JPG, PNG, or WebP screenshot up to 10 MB.");
    }
    const bitmap = await createImageBitmap(file);
    try {
        const ratio = Math.min(1, 1280 / bitmap.width, 1280 / bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.78, 0.66, 0.54, 0.42, 0.3]) {
            const image = canvas.toDataURL("image/jpeg", quality);
            if (image.length <= maxScreenshotLength) return image;
        }
        throw new Error("This screenshot is too detailed to save. Choose a smaller image.");
    } finally {
        bitmap.close();
    }
}

const user = await checkSession().catch(() => null);
if (user) void initializeWellness(user);

async function initializeWellness(user) {
    const isAdmin = user.role === "admin";
    const canSubmit = isAdmin || await roleHasPermission(user.role, "submitWellness").catch(() => false);
    const canManage = isAdmin || await roleHasPermission(user.role, "manageWellness").catch(() => false);
    const editor = byId("wellnessEditor");
    const historyPanel = byId("wellnessHistoryPanel");
    const staffPanel = byId("wellnessStaffHistory");
    const memberField = byId("wellnessMemberField");
    const memberSelect = byId("wellnessMember");
    const memberPicker = byId("wellnessMemberPicker");
    const pickerSearch = byId("wellnessPickerSearch");
    const pickerResults = byId("wellnessPickerResults");
    const pickerButton = byId("chooseWellnessMember");
    const form = byId("wellnessForm");
    const screenshotInput = byId("runningScreenshot");
    const screenshotStatus = byId("runningScreenshotStatus");
    const screenshotPreview = byId("runningScreenshotPreview");
    const formStatus = byId("wellnessFormStatus");
    const historyStatus = byId("wellnessHistoryStatus");
    const historyList = byId("wellnessHistory");
    const historyToggle = byId("togglePersonalHistory");
    const personalHistoryContent = byId("personalHistoryContent");
    const saveButton = byId("saveWellnessEntry");
    const cancelButton = byId("cancelWellnessEdit");
    const manageSessionButton = byId("manageWellnessSession");
    const sessionDialog = byId("wellnessSessionDialog");
    const sessionForm = byId("wellnessSessionForm");
    const sessionStatusMessage = byId("wellnessSessionStatusMessage");
    const dateStatus = byId("wellnessDatesStatus");
    const sessionDates = byId("wellnessSessionDates");
    const dateEntries = byId("wellnessDateEntries");
    const todaySessionsList = byId("todaySessionsList");
    const liveFilters = byId("wellnessLiveFilters");
    const submissionFilter = byId("wellnessSubmissionFilter");
    const submissionSort = byId("wellnessSubmissionSort");
    const memberList = byId("wellnessMembersList");
    const memberSearch = byId("wellnessMemberSearchInput");
    const memberSort = byId("wellnessMemberSort");
    const memberHistoryDialog = byId("wellnessMemberHistoryDialog");
    const memberHistoryList = byId("wellnessMemberHistoryList");
    const today = sessionDate;

    let session = null;
    let todaySessions = [];
    let targetUid = user.uid;
    let targetMember = user;
    let roster = [];
    let rosterByUid = new Map([[user.uid, user]]);
    let locationNames = new Map();
    let loadedEntry = null;
    let existingScreenshot = false;
    let screenshotObjectUrl = "";
    let saving = false;
    let loading = false;
    let selectedDate = today;
    let selectedSessionId = null;
    let editingSessionId = null;
    let dirty = false;
    let editAccessOpen = false;
    let memberLogs = new Map();
    const sessionLabelsById = new Map();
    let dateEntriesByDate = new Map();
    let activeSearchMode = "";
    let stopSubmissionListeners = [];
    let stopTargetEditListener = null;
    let stopSessionListener = null;

    if (!canSubmit && !canManage) {
        byId("wellnessAccessMessage").hidden = false;
        byId("wellnessAccessText").textContent = "Your role does not have access to wellness logs.";
        return;
    }

    locationNames = new Map((await listLocations({ includeInactive: true }).catch(() => []))
        .map((location) => [location.id, location.name]));

    editor.hidden = true;
    historyPanel.hidden = false;
    staffPanel.hidden = !canManage;
    memberField.hidden = !canManage;
    liveFilters.hidden = true;
    // Staff can use the separate date/member search. For everyone else, keep
    // their own previous entries visible as a date-ordered history without an
    // extra expand/collapse step.
    historyToggle.hidden = !canManage;
    personalHistoryContent.hidden = canManage;
    manageSessionButton.hidden = !isAdmin;
    byId("addPastWellness").hidden = !isAdmin;
    byId("wellnessDate").value = today;

    async function getSession(date = today) {
        return (await getDoc(sessionRef(date))).data() ?? null;
    }

    async function getSessionsForDate(date) {
        const snapshot = await getDocs(query(collection(db, "wellnessSessions"), where("date", "==", date)));
        return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
            .sort((first, second) => {
                const firstTime = first.createdAt?.toMillis?.() ?? 0;
                const secondTime = second.createdAt?.toMillis?.() ?? 0;
                return firstTime - secondTime || first.id.localeCompare(second.id);
            });
    }

    function sessionLetter(index) {
        let value = index + 1;
        let label = "";
        while (value > 0) {
            value -= 1;
            label = String.fromCharCode(65 + (value % 26)) + label;
            value = Math.floor(value / 26);
        }
        return label;
    }

    function sessionTitle(item, siblings) {
        return siblings.length > 1 ? `Session (${sessionLetter(siblings.indexOf(item))})` : "Session";
    }

    function cacheSessionLabels(sessions) {
        sessions.forEach((item) => sessionLabelsById.set(item.id, sessions.length > 1
            ? sessionTitle(item, sessions)
            : ""));
    }

    async function canEditDate(date, uid = targetUid, park = rosterByUid.get(uid)?.park || (uid === user.uid ? user.park : ""), sessionId = selectedSessionId || date) {
        if (!date || date > today) return false;
        const daySession = await getSession(sessionId);
        if (!daySession) return false;
        if (isAdmin) return true;
        if (!canManage || !park || park !== user.park || rosterByUid.get(uid)?.park !== user.park) return false;
        const access = (await getDoc(memberAccessRef(sessionId, uid))).data();
        return access?.editOpen === true && access?.uid === uid && access?.park === park;
    }

    async function loadRoster() {
        if (!isAdmin && !user.park) throw new Error("Your account has no assigned park.");
        const source = isAdmin ? "users" : "attendanceRoster";
        const filters = [where("approvalStatus", "==", "approved")];
        if (source === "users") filters.push(where("email", "!=", developerEmail));
        if (!isAdmin) filters.push(where("park", "==", user.park));
        const snapshot = await getDocs(query(collection(db, source), ...filters));
        roster = snapshot.docs.map((item) => ({ uid: item.id, ...item.data() }))
            .filter((member) => isAdmin || member.park === user.park)
            .sort((first, second) => (first.fullName || "").localeCompare(second.fullName || ""));
        if (!roster.some((member) => member.uid === user.uid)) roster.push(user);
        rosterByUid = new Map(roster.map((member) => [member.uid, member]));
        memberSelect.replaceChildren(...roster.map((member) => new Option(
            `${member.fullName || "Unnamed member"}${member.memberId ? ` · ${member.memberId}` : ""}`,
            member.uid
        )));
        memberSelect.value = user.uid;
        updatePickerButton(user.uid);
    }

    const pastDialog = byId("pastWellnessDialog");
    const pastDate = byId("pastWellnessDate");
    const pastSession = byId("pastWellnessSession");
    const pastStatus = byId("pastWellnessStatus");
    const pastMemberSearch = byId("pastWellnessMember");
    const pastMemberStatus = byId("pastWellnessMemberStatus");
    const pastMemberList = byId("pastWellnessMembers");
    let pastMember = null;
    function renderPastMembers() {
        pastMember = null;
        const term = pastMemberSearch.value.trim().toLowerCase();
        const matches = term ? roster.filter((member) =>
            `${member.fullName || ""} ${member.memberId || ""}`.toLowerCase().includes(term)) : [];
        pastMemberStatus.textContent = !term ? "Search, then select the correct member."
            : matches.length > 50 ? `Showing 50 of ${matches.length}. Refine your search.`
                : `${matches.length} matching member${matches.length === 1 ? "" : "s"}.`;
        pastMemberList.replaceChildren(...matches.slice(0, 50).map((member) => {
            const row = document.createElement("li");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "wellness-date-choice";
            button.textContent = `${member.fullName || "Unnamed member"} · ${member.memberId || "No ID"} · ${locationDisplayName(member.park)}`;
            button.addEventListener("click", () => {
                pastMember = member;
                pastMemberSearch.value = `${member.fullName || "Unnamed member"} · ${member.memberId || "No ID"}`;
                pastMemberStatus.textContent = `Selected ${pastMemberSearch.value}.`;
                pastMemberList.replaceChildren();
            });
            row.append(button);
            return row;
        }));
    }
    pastMemberSearch.addEventListener("input", renderPastMembers);
    let pastRequest = 0;
    async function refreshPastSessions() {
        const ticket = ++pastRequest;
        const submit = byId("pastWellnessForm").querySelector('[type="submit"]');
        submit.disabled = true;
        pastSession.replaceChildren(new Option("Create a new past session", "new"));
        byId("pastWellnessFields").hidden = false;
        if (!pastDate.value || pastDate.value > today) return;
        pastStatus.textContent = "Loading sessions…";
        try {
            const sessions = await getSessionsForDate(pastDate.value);
            if (ticket !== pastRequest) return;
            sessions.forEach((item, index) => pastSession.add(new Option(
                `Session ${index + 1} · ${selectedFields(item).map((field) => fieldNames[field]).join(", ")}`, item.id
            )));
            if (sessions.length) pastSession.value = sessions[0].id;
            byId("pastWellnessFields").hidden = pastSession.value !== "new";
            pastStatus.textContent = "";
            submit.disabled = false;
        } catch (error) {
            if (ticket === pastRequest) pastStatus.textContent = "Could not load sessions. Change the date to retry.";
        }
    }
    byId("addPastWellness").addEventListener("click", () => {
        byId("pastWellnessForm").reset();
        renderPastMembers();
        pastDate.max = today;
        pastDate.value = today;
        pastStatus.textContent = "";
        pastDialog.showModal();
        void refreshPastSessions();
    });
    pastDate.addEventListener("change", () => void refreshPastSessions());
    pastSession.addEventListener("change", () => { byId("pastWellnessFields").hidden = pastSession.value !== "new"; });
    byId("cancelPastWellness").addEventListener("click", () => pastDialog.close());
    byId("pastWellnessForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const member = pastMember;
        if (!member) { pastStatus.textContent = "Search and select a member from the results first."; return; }
        const date = pastDate.value;
        if (!date || date > today) return;
        let sessionId = pastSession.value;
        if (!sessionId) return;
        const submit = event.currentTarget.querySelector('[type="submit"]');
        if (dirty && !window.confirm("Discard unsaved changes to the current entry?")) return;
        submit.disabled = true;
        try {
            if (sessionId === "new") {
                const fields = [...byId("pastWellnessFields").querySelectorAll("input:checked")].map((input) => input.value);
                if (!fields.length) { pastStatus.textContent = "Choose at least one field."; return; }
                const created = await addDoc(collection(db, "wellnessSessions"), {
                    date, fields, status: "closed", adminEditOpen: false, createdBy: user.uid,
                    createdAt: serverTimestamp(), updatedBy: user.uid, updatedAt: serverTimestamp()
                });
                sessionId = created.id;
            }
            await loadEntry(member.uid, date, sessionId);
            pastDialog.close();
            editor.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (error) {
            pastStatus.textContent = error.message || "Could not open the entry.";
        } finally { submit.disabled = false; }
    });

    function updatePickerButton(uid) {
        const member = rosterByUid.get(uid);
        pickerButton.textContent = member
            ? `Search members · ${member.fullName || "Unnamed member"}${member.memberId ? ` (${member.memberId})` : ""}`
            : "Search members";
    }

    function renderPickerResults() {
        const term = pickerSearch.value.trim().toLowerCase();
        const matches = roster.filter((member) => `${member.fullName || ""} ${member.memberId || ""}`.toLowerCase().includes(term));
        byId("wellnessPickerStatus").textContent = matches.length > 50
            ? `Showing 50 of ${matches.length}. Type a name or ID to narrow the list.`
            : `${matches.length} ${matches.length === 1 ? "member" : "members"} found.`;
        pickerResults.replaceChildren(...matches.slice(0, 50).map((member) => {
            const row = document.createElement("li");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "wellness-date-choice";
            const name = document.createElement("strong");
            name.textContent = member.fullName || "Unnamed member";
            const id = document.createElement("span");
            id.textContent = member.memberId || "";
            button.append(name, id);
            button.addEventListener("click", () => {
                if (dirty && member.uid !== targetUid && !window.confirm("Discard unsaved changes to this entry?")) return;
                memberPicker.close();
                if (member.uid === targetUid) return;
                dirty = false;
                void loadEntry(member.uid, selectedDate, selectedSessionId || selectedDate);
            });
            row.append(button);
            return row;
        }));
    }

    function setSelectedFields(fields) {
        const selected = new Set(fields);
        for (const section of form.querySelectorAll("[data-wellness-section]")) {
            section.hidden = !selected.has(section.dataset.wellnessSection);
        }
        byId("suryaCount").required = selected.has("suryaNamaskar");
        byId("weightKg").required = selected.has("weight");
    }

    function clearScreenshotPreview() {
        screenshotPreview.hidden = true;
        screenshotPreview.removeAttribute("src");
    }

    function resetForm() {
        for (const id of ["suryaCount", "weightKg", "runningMinutes", "runningDistance"]) byId(id).value = "";
        screenshotInput.value = "";
        if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
        screenshotObjectUrl = "";
        existingScreenshot = false;
        clearScreenshotPreview();
        byId("runningScreenshotLabel").textContent = "Choose screenshot";
        screenshotStatus.textContent = "Screenshot optional. Add one if you want to include it.";
    }

    function memberDisplayName(member) {
        return member?.fullName || "Unnamed member";
    }

    function locationDisplayName(park) {
        return locationNames.get(park) || park || "Wellness session";
    }

    function hasSubmittedSessionFields(entry, item) {
        if (!entry) return false;
        return selectedFields(item).every((field) => field === "suryaNamaskar" ? entry.suryaNamaskarCount != null
            : field === "weight" ? entry.weightKg != null
                : field === "running" ? entry.runningDurationMinutes != null || entry.runningDistanceKm != null
                    : true);
    }

    function hasAddedFieldsToComplete() {
        const hasOpenTodaySession = session?.status === "open" && selectedDate === today && selectedFields(session).length > 0;
        return !isAdmin && canSubmit && targetUid === user.uid && Boolean(loadedEntry)
            && hasOpenTodaySession && selectedFields(session).some((field) => {
                if (field === "suryaNamaskar") return loadedEntry.suryaNamaskarCount == null;
                if (field === "weight") return loadedEntry.weightKg == null;
                if (field === "running") return loadedEntry.runningDurationMinutes == null && loadedEntry.runningDistanceKm == null;
                return false;
            });
    }

    async function updateEditorPermissions() {
        const hasOpenTodaySession = session?.status === "open" && selectedDate === today && selectedFields(session).length > 0;
        const isOwnNewSubmission = canSubmit && targetUid === user.uid && !loadedEntry && hasOpenTodaySession;
        const isCompletingAddedFields = hasAddedFieldsToComplete();
        editAccessOpen = await canEditDate(selectedDate, targetUid, targetMember.park || user.park, selectedSessionId);
        form.hidden = !isOwnNewSubmission && !loadedEntry && !editAccessOpen;
        editor.hidden = form.hidden;
        const editable = isOwnNewSubmission || isCompletingAddedFields || (Boolean(loadedEntry) && editAccessOpen)
            || (targetUid !== user.uid && canManage && editAccessOpen);
        for (const id of ["suryaCount", "weightKg", "runningMinutes", "runningDistance", "runningScreenshot"]) {
            byId(id).disabled = loading || saving || !editable;
        }
        if (isCompletingAddedFields) {
            byId("suryaCount").disabled ||= loadedEntry.suryaNamaskarCount != null;
            byId("weightKg").disabled ||= loadedEntry.weightKg != null;
            byId("runningMinutes").disabled ||= loadedEntry.runningDurationMinutes != null;
            byId("runningDistance").disabled ||= loadedEntry.runningDistanceKm != null;
        }
        saveButton.hidden = !editable || (Boolean(loadedEntry) && !dirty && !isCompletingAddedFields);
        saveButton.disabled = loading || saving || !editable;
        saveButton.textContent = isCompletingAddedFields ? "Submit added categories"
            : loadedEntry ? "Save changes" : "Submit entry";
        cancelButton.hidden = true;
        byId("wellnessFormTitle").textContent = targetUid === user.uid ? "Wellness entry" : `${memberDisplayName(targetMember)}’s entry`;
        const notice = byId("wellnessEntryNotice");
        const sessionOpen = hasOpenTodaySession;
        if (editable) {
            byId("wellnessFormDescription").textContent = `${dateLabel(selectedDate)} · ${locationDisplayName(targetMember.park || user.park)}`;
            notice.textContent = loadedEntry ? "Editing is open for this entry." : "Complete the fields below, then submit your entry.";
        } else if (loadedEntry) {
            byId("wellnessFormDescription").textContent = `${dateLabel(selectedDate)} · submitted entry`;
            notice.textContent = "This entry is saved. An Admin or Host can open editing if a correction is needed.";
        } else if (sessionOpen) {
            byId("wellnessFormDescription").textContent = `${dateLabel(selectedDate)} · ${locationDisplayName(targetMember.park || user.park)}`;
            notice.textContent = targetUid === user.uid
                ? "Your entry is ready to submit."
                : "This member has not submitted an entry yet.";
        } else {
            byId("wellnessFormDescription").textContent = dateLabel(selectedDate);
            notice.textContent = "This session has ended. New entries are closed.";
        }
        notice.hidden = !notice.textContent;
    }

    async function loadEntry(uid = user.uid, date = today, sessionId = selectedSessionId || date) {
        loading = true;
        dirty = false;
        targetUid = uid;
        targetMember = rosterByUid.get(uid) || (uid === user.uid ? user : { uid, fullName: "Member" });
        selectedDate = date;
        selectedSessionId = sessionId;
        stopTargetEditListener?.();
        stopTargetEditListener = onSnapshot(memberAccessRef(sessionId, uid), () => {
            if (targetUid === uid && selectedDate === date && selectedSessionId === sessionId) void updateEditorPermissions();
        });
        byId("wellnessDate").value = date;
        byId("wellnessMember").value = uid;
        updatePickerButton(uid);
        byId("viewSavedScreenshot").hidden = true;
        loadedEntry = null;
        resetForm();
        clearEntryError();
        formStatus.textContent = "";
        byId("wellnessFormTitle").textContent = "Loading entry…";
        try {
            const [sessionData, entrySnapshot] = await Promise.all([
                getSession(sessionId), getDoc(entryRef(uid, sessionId))
            ]);
            session = sessionData;
            loadedEntry = entrySnapshot.data() ?? null;
            if (loadedEntry) {
                byId("suryaCount").value = loadedEntry.suryaNamaskarCount ?? "";
                byId("weightKg").value = loadedEntry.weightKg ?? "";
                byId("runningMinutes").value = loadedEntry.runningDurationMinutes ?? "";
                byId("runningDistance").value = loadedEntry.runningDistanceKm ?? "";
                existingScreenshot = loadedEntry.runningScreenshotAvailable === true;
                byId("runningScreenshotLabel").textContent = existingScreenshot ? "Replace screenshot" : "Choose screenshot";
                screenshotStatus.textContent = existingScreenshot
                    ? "A running screenshot is saved for this entry."
                    : "Screenshot optional. Add one if you want to include it.";
            }
            setSelectedFields(selectedFields(session).length
                ? selectedFields(session)
                : [
                    ...(loadedEntry?.runningDistanceKm != null || loadedEntry?.runningDurationMinutes != null ? ["running"] : []),
                    ...(loadedEntry?.suryaNamaskarCount != null ? ["suryaNamaskar"] : []),
                    ...(loadedEntry?.weightKg != null ? ["weight"] : [])
                ]);
            byId("viewSavedScreenshot").hidden = !existingScreenshot;
            await updateEditorPermissions();
            await loadPersonalHistory();
        } catch (error) {
            console.error("Could not load wellness entry", error);
            session = null;
            loadedEntry = null;
            formStatus.textContent = `Could not load this entry${error.code ? ` (${error.code})` : ""}.`;
        } finally {
            loading = false;
            await updateEditorPermissions();
        }
    }

    async function loadPersonalHistory() {
        historyStatus.textContent = "Loading previous logs…";
        historyList.replaceChildren();
        try {
            const snapshot = await getDocs(query(collection(db, "wellnessLogs", targetUid, "days"), orderBy("date", "desc")));
            const entries = snapshot.docs.map((item) => item.data());
            const dates = [...new Set(entries.map((entry) => entry.date))];
            const sessionGroups = await Promise.all(dates.map((date) => getSessionsForDate(date)));
            sessionGroups.forEach(cacheSessionLabels);
            historyStatus.textContent = entries.length ? "" : "No previous logs have been submitted.";
            byId("wellnessHistoryDescription").textContent = "Your submitted wellness records.";
            historyList.replaceChildren(...entries.map((entry) => createHistoryRow(entry, false)));
        } catch (error) {
            console.error("Could not load wellness history", error);
            historyStatus.textContent = `Could not load previous logs${error.code ? ` (${error.code})` : ""}.`;
        }
    }

    function createHistoryRow(entry, includeMember, member) {
        const row = document.createElement("li");
        row.className = "wellness-history-row";
        const details = document.createElement("div");
        const date = document.createElement("time");
        date.dateTime = entry.date;
        const label = sessionLabelsById.get(entry.sessionId || entry.date);
        date.textContent = `${dateLabel(entry.date)}${label ? ` · ${label}` : ""}`;
        const summary = document.createElement("p");
        summary.textContent = recordSummary(entry);
        details.append(date, summary);
        if (includeMember && member) {
            const memberName = document.createElement("p");
            memberName.className = "wellness-entry-name";
            memberName.textContent = `${memberDisplayName(member)}${member.memberId ? ` · ${member.memberId}` : ""}`;
            details.prepend(memberName);
        }
        const actions = document.createElement("div");
        actions.className = "wellness-history-actions";
        if (member) {
            const photo = document.createElement("button");
            photo.type = "button";
            photo.className = "wellness-member-photo-button";
            photo.setAttribute("aria-label", `Open ${memberDisplayName(member)}’s full wellness history`);
            const avatar = document.createElement("span");
            avatar.className = "wellness-member-avatar";
            renderProfilePhoto(avatar, memberDisplayName(member), member.photoDataUrl);
            photo.append(avatar);
            photo.addEventListener("click", () => void openMemberHistory(member));
            row.prepend(photo);
        }
        if (entry.runningScreenshotAvailable) {
            const screenshot = document.createElement("button");
            screenshot.type = "button";
            screenshot.className = "wellness-secondary";
            setWellnessAction(screenshot, "screenshot", "View running screenshot");
            screenshot.addEventListener("click", () => void showScreenshot(member?.uid || targetUid, entry.sessionId || entry.date));
            actions.append(screenshot);
        }
        if (member && includeMember) {
            const history = document.createElement("button");
            history.type = "button";
            history.className = "wellness-secondary";
            setWellnessAction(history, "history", `View ${memberDisplayName(member)}’s history`);
            history.addEventListener("click", () => void openMemberHistory(member));
            actions.append(history);
        }
        if (canManage) {
            const selectedMember = member || targetMember;
            const sessionId = entry.sessionId || entry.date;
            if (isAdmin) {
                const edit = document.createElement("button");
                edit.type = "button";
                edit.className = "wellness-secondary";
                setWellnessAction(edit, "edit", "Edit entry");
                edit.addEventListener("click", async () => {
                    edit.disabled = true;
                    try {
                        await ensureAdminEditSession(entry);
                        await loadEntry(selectedMember.uid, entry.date, sessionId);
                        editor.scrollIntoView({ behavior: "smooth", block: "start" });
                    } catch (error) {
                        formStatus.textContent = error.message || "Could not open this entry for editing.";
                    } finally { edit.disabled = false; }
                });
                const remove = document.createElement("button");
                remove.type = "button";
                remove.className = "wellness-secondary";
                setWellnessAction(remove, "delete", "Delete entry");
                remove.addEventListener("click", () => void deleteWellnessEntry(selectedMember, entry, remove));
                actions.append(edit, remove);
            } else {
                const editAccess = document.createElement("button");
                editAccess.type = "button";
                editAccess.className = "wellness-secondary";
                setWellnessAction(editAccess, "unlock", "Allow edits for this entry");
                editAccess.addEventListener("click", () => void toggleMemberEditing(selectedMember, entry.date, sessionId));
                void canEditDate(entry.date, selectedMember.uid, selectedMember.park || "", sessionId).then((open) => {
                    setWellnessAction(editAccess, open ? "lock" : "unlock", open ? "Lock this entry" : "Allow edits for this entry");
                    editAccess.disabled = !selectedMember.park || selectedMember.park !== user.park;
                    if (editAccess.disabled) editAccess.title = "Hosts can edit logs for their own park only.";
                });
                const openEntry = document.createElement("button");
                openEntry.type = "button";
                openEntry.className = "wellness-secondary";
                setWellnessAction(openEntry, "view", "View entry");
                openEntry.addEventListener("click", () => {
                    void loadEntry(selectedMember.uid, entry.date, sessionId).then(() => editor.scrollIntoView({ behavior: "smooth", block: "start" }));
                });
                actions.append(openEntry, editAccess);
            }
        }
        row.append(details, actions);
        return row;
    }

    async function showScreenshot(uid, sessionId) {
        try {
            const snapshot = await getDoc(evidenceRef(uid, sessionId));
            const image = snapshot.data()?.screenshotDataUrl;
            if (typeof image !== "string") throw new Error("Screenshot unavailable.");
            byId("wellnessScreenshotDialogImage").src = image;
            byId("wellnessScreenshotDialog").showModal();
        } catch (error) {
            console.error("Could not load running screenshot", error);
            historyStatus.textContent = "Could not load the saved screenshot.";
        }
    }

    function renderSessionEntries(date, item, container, siblings) {
        const entries = roster.map((member) => ({
            member,
            entry: (memberLogs.get(member.uid) || []).find((entry) =>
                entry.date === date && (entry.sessionId || entry.date) === item.id)
        }));
        const submitted = entries.filter(({ entry }) => hasSubmittedSessionFields(entry, item)).length;
        const partial = entries.filter(({ entry }) => Boolean(entry) && !hasSubmittedSessionFields(entry, item)).length;
        const status = document.createElement("p");
        status.className = "wellness-live-status";
        status.textContent = `${submitted} of ${roster.length} complete${partial ? ` · ${partial} need new categories` : ""}`;
        container.append(status);
        const details = document.createElement("details");
        details.className = "wellness-live-submissions";
        // Ended-session rows are normally collapsed. Open them automatically
        // when a status filter is selected so the filtered member list is visible.
        details.open = item.status === "open" || submissionFilter.value !== "all";
        const summary = document.createElement("summary");
        summary.textContent = "View live logs";
        details.append(summary);
        const list = document.createElement("ul");
        list.className = "wellness-history";
        const submissionState = ({ entry }) => !entry ? "not-submitted"
            : hasSubmittedSessionFields(entry, item) ? "submitted" : "needs-update";
        const filterValue = submissionFilter.value;
        const visible = entries.filter((row) => filterValue === "all" || submissionState(row) === filterValue);
        const nameOrder = new Intl.Collator("en-IN", { sensitivity: "base", numeric: true });
        const stateOrder = { submitted: 0, "needs-update": 1, "not-submitted": 2 };
        visible.sort((first, second) => {
            if (submissionSort.value === "name-desc") return nameOrder.compare(memberDisplayName(second.member), memberDisplayName(first.member));
            if (submissionSort.value === "id") return nameOrder.compare(first.member.memberId || "", second.member.memberId || "");
            if (submissionSort.value === "submitted-first") return stateOrder[submissionState(first)] - stateOrder[submissionState(second)]
                || nameOrder.compare(memberDisplayName(first.member), memberDisplayName(second.member));
            if (submissionSort.value === "not-submitted-first") return stateOrder[submissionState(second)] - stateOrder[submissionState(first)]
                || nameOrder.compare(memberDisplayName(first.member), memberDisplayName(second.member));
            return nameOrder.compare(memberDisplayName(first.member), memberDisplayName(second.member));
        });
        list.replaceChildren(...visible.map(({ member, entry }) => {
            if (entry) {
                const row = createHistoryRow(entry, true, member);
                if (!hasSubmittedSessionFields(entry, item)) {
                    const pending = document.createElement("span");
                    pending.className = "wellness-session-badge";
                    pending.dataset.state = "closed";
                    pending.textContent = "New categories needed";
                    row.append(pending);
                }
                return row;
            }
            const row = document.createElement("li");
            row.className = "wellness-history-row";
            const name = document.createElement("span");
            name.textContent = `${memberDisplayName(member)}${member.memberId ? ` · ${member.memberId}` : ""}`;
            const pending = document.createElement("span");
            pending.className = "wellness-session-badge";
            pending.dataset.state = "closed";
            pending.textContent = "Not submitted";
            row.append(name, pending);
            return row;
        }));
        details.append(list);
        container.append(details);
    }

    function renderTodaySessions() {
        liveFilters.hidden = !canManage || todaySessions.length === 0;
        cacheSessionLabels(todaySessions);
        const panel = byId("wellnessSessionStatus");
        panel.hidden = false;
        byId("sessionDateLabel").textContent = dateLabel(today);
        const active = todaySessions.filter((item) => item.status === "open" && selectedFields(item).length > 0);
        byId("sessionTitle").textContent = active.length
            ? "Today’s wellness sessions"
            : todaySessions.length > 1
                ? "Today’s sessions have ended"
                : todaySessions.length === 1
                    ? "Today’s session has ended"
                    : "No session has been started today";
        byId("sessionFieldsSummary").textContent = active.length
            ? (canManage ? "Live submissions update below while the session is open." : "Choose an open session to enter your details.")
            : todaySessions.length
                ? "New entries are closed for today."
                : "There are no wellness entries to submit right now.";
        todaySessionsList.replaceChildren(...todaySessions.map((item) => {
            const card = document.createElement("li");
            card.className = "wellness-session-card";
            const details = document.createElement("div");
            const title = document.createElement("h3");
            title.textContent = sessionTitle(item, todaySessions);
            const fields = document.createElement("p");
            fields.textContent = selectedFields(item).map((field) => fieldNames[field]).join(" · ");
            const state = document.createElement("span");
            state.className = "wellness-session-badge";
            state.dataset.state = item.status;
            state.textContent = item.status === "open" ? "Open for entries" : "Ended";
            details.append(title, fields, state);
            const actions = document.createElement("div");
            actions.className = "wellness-session-actions";
            if (item.status === "open") {
                const open = document.createElement("button");
                open.type = "button";
                open.className = "wellness-secondary";
                open.textContent = "Open entry";
                open.addEventListener("click", () => {
                    void loadEntry(user.uid, today, item.id).then(() => editor.scrollIntoView({ behavior: "smooth", block: "start" }));
                });
                actions.append(open);
            }
            if (isAdmin && item.status === "open") {
                const editCategories = document.createElement("button");
                editCategories.type = "button";
                editCategories.className = "wellness-secondary";
                editCategories.textContent = "Edit categories";
                editCategories.addEventListener("click", () => void openSessionDialog(item));
                actions.append(editCategories);
                const close = document.createElement("button");
                close.type = "button";
                close.className = "wellness-secondary wellness-end-session";
                close.textContent = "End session";
                close.addEventListener("click", () => void closeSession(item));
                actions.append(close);
            }
            card.append(details, actions);
            if (canManage) renderSessionEntries(today, item, card, todaySessions);
            if (isAdmin) attachSessionMenu(card, item);
            return card;
        }));
        if (isAdmin) manageSessionButton.textContent = todaySessions.length ? "Start another session" : "Start a session";
        renderSessionDateList();
    }

    async function loadTodaySession() {
        todaySessions = await getSessionsForDate(today);
        session = selectedSessionId ? todaySessions.find((item) => item.id === selectedSessionId) ?? null : null;
        renderTodaySessions();
        if (canManage) {
            byId("wellnessMemberField").hidden = false;
            byId("wellnessStaffHistory").hidden = false;
        }
    }

    async function openSessionDialog(item = null) {
        editingSessionId = item?.id || null;
        sessionStatusMessage.textContent = "";
        sessionForm.reset();
        for (const checkbox of sessionForm.querySelectorAll("input[name='sessionField']")) {
            checkbox.checked = selectedFields(item).includes(checkbox.value);
        }
        byId("wellnessSessionDialogTitle").textContent = item
            ? "Edit active session categories"
            : todaySessions.length ? "Start another wellness session" : "Start a wellness session";
        byId("wellnessSessionDialogDescription").textContent = item
            ? "Update the categories while this session is open. Removing a category clears its saved values and any running screenshot from this session’s logs."
            : "Select the information to collect. Members may submit once for each session while it is open.";
        sessionForm.querySelector("button[type='submit']").textContent = item ? "Save categories" : "Start session";
        sessionDialog.showModal();
    }

    async function saveSessionCategories(item, fields) {
        const removed = selectedFields(item).filter((field) => !fields.includes(field));
        const updates = [];
        for (const member of removed.length ? roster : []) {
            const snapshot = await getDoc(entryRef(member.uid, item.id));
            if (!snapshot.exists()) continue;
            const entry = snapshot.data();
            const patch = {};
            if (removed.includes("running")) {
                patch.runningDurationMinutes = null;
                patch.runningDistanceKm = null;
                patch.runningScreenshotAvailable = false;
            }
            if (removed.includes("suryaNamaskar")) patch.suryaNamaskarCount = null;
            if (removed.includes("weight")) patch.weightKg = null;
            const remaining = [
                entry.suryaNamaskarCount != null && !removed.includes("suryaNamaskar"),
                entry.weightKg != null && !removed.includes("weight"),
                (entry.runningDistanceKm != null || entry.runningDurationMinutes != null) && !removed.includes("running")
            ].some(Boolean);
            if (!remaining && Object.keys(patch).length) {
                updates.push({ reference: entryRef(member.uid, item.id), removeEntry: true });
                if (removed.includes("running") && entry.runningScreenshotAvailable) {
                    updates.push({ reference: evidenceRef(member.uid, item.id), deleteEvidence: true });
                }
                continue;
            }
            if (Object.keys(patch).length) updates.push({ reference: entryRef(member.uid, item.id), patch });
            if (removed.includes("running") && entry.runningScreenshotAvailable) {
                updates.push({ reference: evidenceRef(member.uid, item.id), deleteEvidence: true });
            }
        }
        if (updates.length + 1 > 500) {
            throw new Error("This session has too many saved entries to change its categories in one save. No changes were made.");
        }
        const { id, ...data } = item;
        const batch = writeBatch(db);
        batch.set(sessionRef(id), { ...data, fields, updatedBy: user.uid, updatedAt: serverTimestamp() });
        for (const update of updates) {
            if (update.removeEntry || update.deleteEvidence) batch.delete(update.reference);
            else batch.update(update.reference, { ...update.patch, updatedBy: user.uid, updatedAt: serverTimestamp() });
        }
        await batch.commit();
        await loadTodaySession();
        watchTodaySubmissions();
        if (selectedSessionId === item.id) {
            dirty = false;
            await loadEntry(targetUid, today, item.id);
        }
        sessionStatusMessage.textContent = "Session categories updated.";
    }

    async function saveSession(event) {
        event.preventDefault();
        const fields = [...sessionForm.querySelectorAll("input[name='sessionField']:checked")].map((input) => input.value);
        if (!fields.length) {
            sessionStatusMessage.textContent = "Choose at least one session field.";
            return;
        }
        const submit = sessionForm.querySelector("button[type='submit']");
        submit.disabled = true;
        sessionStatusMessage.textContent = "Saving session…";
        try {
            if (editingSessionId) {
                const item = todaySessions.find((entry) => entry.id === editingSessionId);
                if (!isAdmin || !item || item.status !== "open") throw new Error("This session is no longer open.");
                await saveSessionCategories(item, fields);
                sessionDialog.close();
                return;
            }
            const created = await addDoc(collection(db, "wellnessSessions"), {
                date: today,
                fields,
                status: "open",
                adminEditOpen: false,
                createdBy: user.uid,
                createdAt: serverTimestamp(),
                updatedBy: user.uid,
                updatedAt: serverTimestamp()
            });
            sessionDialog.close();
            selectedSessionId = created.id;
            await loadTodaySession();
            await loadEntry(user.uid, today, created.id);
            sessionStatusMessage.textContent = "Session started.";
        } catch (error) {
            console.error("Could not save wellness session", error);
            sessionStatusMessage.textContent = error.message || "Could not save the session. Check Firestore rules.";
        } finally {
            submit.disabled = false;
        }
    }

    let sessionMenu = null;
    function attachSessionMenu(card, item, dateGroup = false) {
        const holdDuration = 1000;
        let timer = null;
        let origin = null;
        let lastTouch = 0;
        let suppressClick = false;
        function cancelHold() {
            window.clearTimeout(timer);
            timer = null;
            origin = null;
        }
        function openMenu() {
            cancelHold();
            if (!card.isConnected) return;
            suppressClick = dateGroup;
            if (!sessionMenu) {
                sessionMenu = document.createElement("dialog");
                sessionMenu.className = "wellness-history-dialog wellness-session-menu";
                sessionMenu.setAttribute("aria-label", "Session options");
                document.body.append(sessionMenu);
            }
            const heading = document.createElement("h2");
            heading.textContent = dateGroup ? "Date options" : "Session options";
            const description = document.createElement("p");
            description.textContent = dateLabel(item.date);
            const actions = document.createElement("div");
            actions.className = "wellness-actions";
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.className = "wellness-secondary";
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => sessionMenu.close());
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "wellness-secondary wellness-end-session";
            remove.textContent = dateGroup ? "Delete all sessions on this date" : "Delete session";
            remove.addEventListener("click", () => {
                sessionMenu.close();
                if (dateGroup) void deleteDateSessions(item.date, remove);
                else void deleteSession(item, remove);
            });
            actions.append(cancel, remove);
            sessionMenu.replaceChildren(heading, description, actions);
            if (!sessionMenu.open) sessionMenu.showModal();
            cancel.focus();
        }
        card.tabIndex = 0;
        card.classList.add("wellness-session-has-menu");
        card.setAttribute("aria-description", "Right-click, hold for one second, or press Shift+F10 for options.");
        if (dateGroup) card.addEventListener("click", (event) => {
            if (!suppressClick) return;
            suppressClick = false;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
        card.addEventListener("pointerdown", (event) => {
            if (event.pointerType === "touch") return;
            suppressClick = false;
            cancelHold();
            if (event.button !== 0 || (!dateGroup && event.target.closest("button, a, input, select, summary, details"))) return;
            origin = { x: event.clientX, y: event.clientY };
            timer = window.setTimeout(openMenu, holdDuration);
        });
        card.addEventListener("touchstart", (event) => {
            suppressClick = false;
            cancelHold();
            lastTouch = Date.now();
            if (event.touches.length !== 1 || (!dateGroup && event.target.closest("button, a, input, select, summary, details"))) return;
            origin = { x: event.touches[0].clientX, y: event.touches[0].clientY };
            timer = window.setTimeout(openMenu, holdDuration);
        }, { passive: true });
        card.addEventListener("touchmove", (event) => {
            const touch = event.touches[0];
            if (origin && touch && Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 12) cancelHold();
        }, { passive: true });
        for (const event of ["touchend", "touchcancel"]) card.addEventListener(event, cancelHold);
        card.addEventListener("pointermove", (event) => {
            if (event.pointerType === "touch") return;
            if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 12) cancelHold();
        });
        for (const event of ["pointerup", "pointercancel", "pointerleave"]) {
            card.addEventListener(event, (pointer) => { if (pointer.pointerType !== "touch") cancelHold(); });
        }
        card.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            if (Date.now() - lastTouch < 1800) return;
            openMenu();
        });
        card.addEventListener("keydown", (event) => {
            if (event.target === card && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
                event.preventDefault();
                openMenu();
            }
        });
    }

    async function deleteDateSessions(date, button) {
        if (!isAdmin || !window.confirm(`Permanently delete every wellness session, entry and screenshot for ${dateLabel(date)}?`)) return;
        button.disabled = true;
        try {
            const [sessions, logs] = await Promise.all([
                getSessionsForDate(date),
                getDocs(query(collectionGroup(db, "days"), where("date", "==", date)))
            ]);
            const ids = new Set(sessions.map((item) => item.id));
            for (const entry of logs.docs) {
                const parts = entry.ref.path.split("/");
                if (parts.length === 4 && parts[0] === "wellnessLogs" && parts[2] === "days") {
                    ids.add(entry.data().sessionId || entry.data().date);
                }
            }
            for (const id of ids) {
                if (!await deleteSession({ id, date }, button, true)) return;
            }
        } catch (error) {
            window.alert(`Could not delete sessions for this date. ${error.message || "Try again."}`);
        } finally { button.disabled = false; }
    }

    async function deleteSession(item, button, confirmed = false) {
        if (!isAdmin || (!confirmed && !window.confirm(`Delete this session for ${dateLabel(item.date)}? All its members’ entries and running screenshots will be permanently deleted.`))) return false;
        button.disabled = true;
        const originalText = button.textContent;
        let closed = false;
        let deleted = 0;
        try {
            button.textContent = "Finding entries…";
            const logsQuery = query(collectionGroup(db, "days"), where("date", "==", item.date));
            // Check the index before changing an open session.
            await getDocs(logsQuery);
            const sessionSnapshot = await getDoc(sessionRef(item.id));
            if (sessionSnapshot.exists() && sessionSnapshot.data().status === "open") {
                await setDoc(sessionRef(item.id), { ...sessionSnapshot.data(), status: "closed", updatedBy: user.uid, updatedAt: serverTimestamp() });
                closed = true;
            }
            const snapshot = await getDocs(logsQuery);
            const logs = snapshot.docs.filter((entry) => {
                const parts = entry.ref.path.split("/");
                return parts.length === 4 && parts[0] === "wellnessLogs" && parts[2] === "days"
                    && (entry.data().sessionId || entry.data().date) === item.id;
            });
            // Small batches stay within Firestore's security-rule access limits.
            for (let start = 0; start < logs.length; start += 8) {
                const batch = writeBatch(db);
                for (const entry of logs.slice(start, start + 8)) {
                    batch.delete(doc(entry.ref, "evidence", "running"));
                    batch.delete(entry.ref);
                }
                await batch.commit();
                deleted += Math.min(8, logs.length - start);
                button.textContent = `Deleting ${deleted} of ${logs.length}…`;
            }
            const access = await getDocs(collection(sessionRef(item.id), "memberEditAccess"));
            for (let start = 0; start < access.docs.length; start += 100) {
                const batch = writeBatch(db);
                access.docs.slice(start, start + 100).forEach((entry) => batch.delete(entry.ref));
                await batch.commit();
            }
            if (sessionSnapshot.exists()) {
                const batch = writeBatch(db);
                batch.delete(sessionRef(item.id));
                await batch.commit();
            }
            if (selectedSessionId === item.id) {
                stopTargetEditListener?.();
                selectedSessionId = null;
                session = null;
                loadedEntry = null;
                editor.hidden = true;
            }
            await loadTodaySession();
            if (canManage) {
                watchTodaySubmissions();
                await loadStaffDates();
                if (!byId("wellnessDateResults").hidden) await showDateEntries(item.date);
            }
            sessionStatusMessage.textContent = "Session and its entries deleted.";
            return true;
        } catch (error) {
            console.error("Could not delete session", error);
            const detail = error.code === "failed-precondition" ? "The session index is not ready. Try again after it finishes building." : error.message;
            const message = `Could not finish deleting the session.${closed ? " The session was closed." : ""}${deleted ? ` ${deleted} entries were deleted.` : ""} ${detail || "Try again."}`;
            sessionStatusMessage.textContent = message;
            byId("wellnessDateResultsStatus").textContent = message;
            window.alert(message);
            if (closed || deleted) await loadTodaySession().catch(() => {});
            return false;
        } finally {
            button.disabled = false;
            button.textContent = originalText;
        }
    }

    async function closeSession(item) {
        if (!item || !window.confirm("End this session? Members will no longer be able to submit.")) return;
        try {
            const { id, ...data } = item;
            await setDoc(sessionRef(id), { ...data, status: "closed", adminEditOpen: false, updatedBy: user.uid, updatedAt: serverTimestamp() });
            await loadTodaySession();
            if (selectedSessionId === id) {
                session = { ...item, status: "closed" };
                await loadEntry(user.uid, today, id);
            }
        } catch (error) {
            sessionStatusMessage.textContent = error.message || "Could not close the session.";
        }
    }

    async function loadStaffDates() {
        dateStatus.textContent = "Loading session dates…";
        sessionDates.replaceChildren();
        memberLogs.clear();
        dateEntriesByDate.clear();
        try {
            const [logSets, allSessions] = await Promise.all([Promise.all(roster.map(async (member) => {
                const snapshot = await getDocs(query(collection(db, "wellnessLogs", member.uid, "days"), orderBy("date", "desc")));
                const entries = snapshot.docs.map((item) => item.data());
                memberLogs.set(member.uid, entries);
                return entries.map((entry) => entry.date);
            })), getDocs(query(collection(db, "wellnessSessions"), orderBy("date", "desc")))]);
            const sessionDocs = allSessions.docs.map((item) => ({ id: item.id, ...item.data() }));
            const groupedSessions = new Map();
            for (const item of sessionDocs) {
                if (!groupedSessions.has(item.date)) groupedSessions.set(item.date, []);
                groupedSessions.get(item.date).push(item);
            }
            groupedSessions.forEach(cacheSessionLabels);
            const sessionDates = sessionDocs.map((item) => item.date).filter(Boolean);
            const dates = [...new Set([...logSets.flat(), ...sessionDates])].sort((first, second) => second.localeCompare(first));
            if (!dates.length) {
                dateStatus.textContent = "No submitted wellness entries were found.";
                return;
            }
            renderSessionDateList(dates);
        } catch (error) {
            console.error("Could not load wellness log dates", error);
            dateStatus.textContent = `Could not load dates${error.code ? ` (${error.code})` : ""}.`;
        }
    }

    function renderSessionDateList(dates = [...new Set([...todaySessions.map((item) => item.date), ...[...memberLogs.values()].flat().map((entry) => entry.date)])].sort((a, b) => b.localeCompare(a))) {
        dateStatus.textContent = "";
        sessionDates.replaceChildren(...dates.map((date) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "wellness-date-choice";
            button.textContent = dateLabel(date);
            button.addEventListener("click", () => void showDateEntries(date));
            if (isAdmin) attachSessionMenu(button, { date }, true);
            return button;
        }));
    }

    function watchTodaySubmissions() {
        stopSubmissionListeners.forEach((stop) => stop());
        stopSubmissionListeners = todaySessions.flatMap((item) => roster.map((member) => onSnapshot(entryRef(member.uid, item.id), (snapshot) => {
            const entries = memberLogs.get(member.uid) || [];
            const withoutSession = entries.filter((entry) => (entry.sessionId || entry.date) !== item.id);
            if (snapshot.exists()) withoutSession.unshift(snapshot.data());
            memberLogs.set(member.uid, withoutSession);
            renderTodaySessions();
            if (!byId("wellnessDateResults").hidden && byId("wellnessDateResultsTitle").dataset.date === today) {
                void showDateEntries(today);
            }
        }, (error) => {
            console.error("Could not watch live wellness submissions", error);
            dateStatus.textContent = `Live submissions unavailable${error.code ? ` (${error.code})` : ""}.`;
        })));
    }

    async function showDateEntries(date) {
        let sessions = await getSessionsForDate(date);
        const entries = roster.flatMap((member) => (memberLogs.get(member.uid) || [])
            .filter((entry) => entry.date === date)
            .map((entry) => ({ member, entry })));
        const represented = new Set(sessions.map((item) => item.id));
        for (const { entry } of entries) {
            const sessionId = entry.sessionId || entry.date;
            if (!represented.has(sessionId)) {
                sessions.push({ id: sessionId, date, fields: [], status: "closed" });
                represented.add(sessionId);
            }
        }
        sessions.sort((first, second) => {
            const firstTime = first.createdAt?.toMillis?.() ?? 0;
            const secondTime = second.createdAt?.toMillis?.() ?? 0;
            return firstTime - secondTime || first.id.localeCompare(second.id);
        });
        cacheSessionLabels(sessions);
        dateEntriesByDate.set(date, entries);
        if (!sessions.length) {
            byId("wellnessDateResults").hidden = true;
            byId("wellnessDateResultsTitle").textContent = "";
            delete byId("wellnessDateResultsTitle").dataset.date;
            byId("wellnessDateResultsStatus").textContent = "";
            dateEntries.replaceChildren();
            return;
        }
        byId("wellnessDateResults").hidden = false;
        byId("wellnessDateResultsTitle").textContent = `Sessions for ${dateLabel(date)}`;
        byId("wellnessDateResultsTitle").dataset.date = date;
        byId("wellnessDateResultsStatus").textContent = sessions.length
            ? `${sessions.length} session${sessions.length === 1 ? "" : "s"}`
            : "No wellness sessions were recorded for this date.";
        dateEntries.replaceChildren(...sessions.map((item) => {
            const card = document.createElement("li");
            card.className = "wellness-session-card";
            const title = document.createElement("h3");
            title.textContent = sessionTitle(item, sessions);
            const fields = document.createElement("p");
            fields.textContent = selectedFields(item).map((field) => fieldNames[field]).join(" · ") || "Session details unavailable";
            const matching = entries.filter(({ entry }) => (entry.sessionId || entry.date) === item.id);
            const submitted = document.createElement("p");
            submitted.className = "wellness-session-count";
            submitted.textContent = `${matching.length} member${matching.length === 1 ? "" : "s"} submitted`;
            const list = document.createElement("ul");
            list.className = "wellness-history";
            list.replaceChildren(...matching.map(({ member, entry }) => createHistoryRow(entry, true, member)));
            card.append(title, fields, submitted);
            card.append(list);
            if (isAdmin) attachSessionMenu(card, item);
            return card;
        }));
    }

    async function toggleMemberEditing(member, date, sessionId = date) {
        const currentlyOpen = await canEditDate(date, member.uid, member.park || "", sessionId);
        try {
            if (isAdmin && !(await getSession(sessionId))) {
                const snapshot = await getDoc(entryRef(member.uid, sessionId));
                const entry = snapshot.data();
                if (!entry) throw new Error("This member has no saved entry for that date.");
                const fields = [
                    ...(entry.runningDistanceKm != null || entry.runningDurationMinutes != null ? ["running"] : []),
                    ...(entry.suryaNamaskarCount != null ? ["suryaNamaskar"] : []),
                    ...(entry.weightKg != null ? ["weight"] : [])
                ];
                await setDoc(sessionRef(sessionId), {
                    date, fields, status: "closed", adminEditOpen: false,
                    createdBy: user.uid, createdAt: serverTimestamp(),
                    updatedBy: user.uid, updatedAt: serverTimestamp()
                });
            }
            const access = {
                uid: member.uid,
                park: member.park || "",
                editOpen: !currentlyOpen,
                updatedBy: user.uid,
                updatedAt: serverTimestamp()
            };
            await setDoc(memberAccessRef(sessionId, member.uid), access);
            if (dateEntriesByDate.has(date)) {
                await showDateEntries(date);
            }
        } catch (error) {
            formStatus.textContent = error.message || "Could not change edit access for this member.";
        }
    }

    async function ensureAdminEditSession(entry) {
        const sessionId = entry.sessionId || entry.date;
        if (await getSession(sessionId)) return sessionId;
        const fields = [
            ...(entry.runningDistanceKm != null || entry.runningDurationMinutes != null ? ["running"] : []),
            ...(entry.suryaNamaskarCount != null ? ["suryaNamaskar"] : []),
            ...(entry.weightKg != null ? ["weight"] : [])
        ];
        if (!fields.length) throw new Error("This entry has no saved measurements to edit.");
        await setDoc(sessionRef(sessionId), {
            date: entry.date, fields, status: "closed", adminEditOpen: false,
            createdBy: user.uid, createdAt: serverTimestamp(),
            updatedBy: user.uid, updatedAt: serverTimestamp()
        });
        return sessionId;
    }

    async function deleteWellnessEntry(member, entry, button) {
        if (!window.confirm(`Delete ${memberDisplayName(member)}’s wellness entry for ${dateLabel(entry.date)}?`)) return;
        button.disabled = true;
        byId("wellnessDateResultsStatus").textContent = "Deleting wellness entry…";
        try {
            const sessionId = entry.sessionId || entry.date;
            const batch = writeBatch(db);
            batch.delete(evidenceRef(member.uid, sessionId));
            batch.delete(entryRef(member.uid, sessionId));
            await batch.commit();
            formStatus.textContent = "Wellness entry deleted.";
            memberLogs.set(member.uid, (memberLogs.get(member.uid) || []).filter((item) => (item.sessionId || item.date) !== sessionId));
            await showDateEntries(entry.date);
            await loadStaffDates();
        } catch (error) {
            console.error("Could not delete wellness entry", error);
            byId("wellnessDateResultsStatus").textContent = error.message || "Could not delete this wellness entry.";
        } finally { button.disabled = false; }
    }

    function renderMemberSearch() {
        const term = memberSearch.value.trim().toLowerCase();
        const list = roster.filter((member) => `${member.fullName || ""} ${member.memberId || ""}`.toLowerCase().includes(term));
        const compareName = (first, second) => (first.fullName || "").localeCompare(second.fullName || "");
        if (memberSort.value === "name-desc") list.sort((first, second) => compareName(second, first));
        else if (memberSort.value === "id") list.sort((first, second) => (first.memberId || "").localeCompare(second.memberId || ""));
        else list.sort(compareName);
        byId("wellnessMembersStatus").textContent = list.length ? `${list.length} members` : "No members match your search.";
        memberList.replaceChildren(...list.map((member) => {
            const row = document.createElement("li");
            row.className = "wellness-history-row wellness-member-row";
            const avatar = document.createElement("span");
            avatar.className = "wellness-member-avatar";
            renderProfilePhoto(avatar, memberDisplayName(member), member.photoDataUrl);
            const info = document.createElement("div");
            const name = document.createElement("strong");
            name.textContent = memberDisplayName(member);
            const id = document.createElement("p");
            id.textContent = member.memberId || "No member ID";
            info.append(name, id);
            const open = document.createElement("button");
            open.type = "button";
            open.className = "wellness-secondary";
            setWellnessAction(open, "history", `View ${memberDisplayName(member)}’s history`);
            open.addEventListener("click", () => void openMemberHistory(member));
            row.append(avatar, info, open);
            return row;
        }));
    }

    async function openMemberHistory(member) {
        byId("wellnessMemberHistoryTitle").textContent = `${memberDisplayName(member)}’s wellness history`;
        byId("wellnessMemberHistoryDescription").textContent = member.memberId || "Member wellness entries";
        byId("wellnessMemberHistoryStatus").textContent = "Loading history…";
        memberHistoryList.replaceChildren();
        memberHistoryDialog.showModal();
        try {
            const entries = memberLogs.get(member.uid) ?? (await getDocs(query(
                collection(db, "wellnessLogs", member.uid, "days"), orderBy("date", "desc")
            ))).docs.map((item) => item.data());
            memberLogs.set(member.uid, entries);
            const dates = [...new Set(entries.map((entry) => entry.date))];
            const sessionGroups = await Promise.all(dates.map((date) => getSessionsForDate(date)));
            sessionGroups.forEach(cacheSessionLabels);
            byId("wellnessMemberHistoryStatus").textContent = entries.length ? "" : "No previous logs have been submitted.";
            memberHistoryList.replaceChildren(...entries.map((entry) => createHistoryRow(entry, false, member)));
        } catch (error) {
            console.error("Could not load member wellness history", error);
            byId("wellnessMemberHistoryStatus").textContent = `Could not load this history${error.code ? ` (${error.code})` : ""}.`;
        }
    }

    function entryError(message, inputId) {
        formStatus.textContent = message;
        formStatus.dataset.error = "true";
        const input = byId(inputId);
        if (input) {
            input.setAttribute("aria-invalid", "true");
            input.setAttribute("aria-describedby", "wellnessFormStatus");
            input.focus();
        }
    }

    function clearEntryError() {
        form.querySelectorAll('[aria-invalid="true"]').forEach((input) => {
            input.removeAttribute("aria-invalid");
            input.removeAttribute("aria-describedby");
        });
        if (formStatus.dataset.error === "true") formStatus.textContent = "";
        delete formStatus.dataset.error;
    }

    async function onSubmitEntry(event) {
        event.preventDefault();
        if (saving) return;
        clearEntryError();
        const fields = new Set(selectedFields(session));
        const count = fields.has("suryaNamaskar") && byId("suryaCount").value !== "" ? Number(byId("suryaCount").value) : null;
        const weight = fields.has("weight") && byId("weightKg").value !== "" ? Number(byId("weightKg").value) : null;
        const minutes = fields.has("running") && byId("runningMinutes").value !== "" ? Number(byId("runningMinutes").value) : null;
        const distance = fields.has("running") && byId("runningDistance").value !== "" ? Number(byId("runningDistance").value) : null;
        if (fields.has("suryaNamaskar") && count === null) return entryError("Enter your Surya Namaskar count.", "suryaCount");
        if (fields.has("weight") && weight === null) return entryError("Enter your weight.", "weightKg");
        if (fields.has("running") && minutes === null && distance === null) return entryError("Enter your running time or distance.", "runningMinutes");
        const editable = (isAdmin && editAccessOpen) || canSubmit && targetUid === user.uid && ((!loadedEntry && session?.status === "open" && selectedDate === today)
            || hasAddedFieldsToComplete())
            || editAccessOpen;
        if (!editable) {
            formStatus.textContent = "This entry is locked. Ask an Admin or Host to open editing for this date.";
            return;
        }

        saving = true;
        clearEntryError();
        saveButton.disabled = true;
        formStatus.textContent = "Saving your wellness entry…";
        try {
            const screenshot = await compressScreenshot(screenshotInput.files?.[0]);
            const timestamp = serverTimestamp();
            const hasScreenshot = fields.has("running") && Boolean(screenshot || existingScreenshot);
            const batch = writeBatch(db);
            batch.set(entryRef(targetUid, selectedSessionId), {
                uid: targetUid,
                date: selectedDate,
                sessionId: selectedSessionId,
                suryaNamaskarCount: count,
                weightKg: weight,
                runningDurationMinutes: minutes,
                runningDistanceKm: distance,
                runningScreenshotAvailable: hasScreenshot,
                createdBy: loadedEntry?.createdBy || user.uid,
                createdAt: loadedEntry?.createdAt || timestamp,
                updatedBy: user.uid,
                updatedAt: timestamp
            });
            if (screenshot) {
                batch.set(evidenceRef(targetUid, selectedSessionId), {
                    screenshotDataUrl: screenshot,
                    uploadedBy: user.uid,
                    updatedAt: timestamp
                });
            } else if (existingScreenshot && !hasScreenshot) {
                batch.delete(evidenceRef(targetUid, selectedSessionId));
            }
            await batch.commit();
            dirty = false;
            await loadEntry(targetUid, selectedDate, selectedSessionId);
            formStatus.textContent = "Wellness entry saved.";
            if (canManage) {
                memberLogs.delete(targetUid);
                await loadStaffDates();
            }
        } catch (error) {
            console.error("Could not save wellness entry", error);
            formStatus.textContent = error.message || "Could not save this entry. Check your permissions and try again.";
        } finally {
            saving = false;
            await updateEditorPermissions();
        }
    }

    function switchSearchMode(mode) {
        activeSearchMode = mode;
        const byDate = mode === "date";
        byId("wellnessDateSearch").hidden = !byDate;
        byId("wellnessMemberSearch").hidden = byDate;
        byId("searchByDate").setAttribute("aria-pressed", String(byDate));
        byId("searchByMember").setAttribute("aria-pressed", String(!byDate));
    }

    historyToggle.addEventListener("click", () => {
        const expanded = historyToggle.getAttribute("aria-expanded") === "true";
        historyToggle.setAttribute("aria-expanded", String(!expanded));
        personalHistoryContent.hidden = expanded;
        historyToggle.textContent = expanded ? "See previous sessions" : "Hide previous sessions";
    });

    function clearSearchMode() {
        activeSearchMode = "";
        byId("wellnessDateSearch").hidden = true;
        byId("wellnessMemberSearch").hidden = true;
        byId("searchByDate").setAttribute("aria-pressed", "false");
        byId("searchByMember").setAttribute("aria-pressed", "false");
    }

    byId("searchByDate").addEventListener("click", () => switchSearchMode("date"));
    byId("searchByMember").addEventListener("click", () => switchSearchMode("member"));
    submissionFilter.addEventListener("change", renderTodaySessions);
    submissionSort.addEventListener("change", renderTodaySessions);
    clearSearchMode();
    memberSearch.addEventListener("input", renderMemberSearch);
    memberSort.addEventListener("change", renderMemberSearch);
    manageSessionButton.addEventListener("click", () => void openSessionDialog());
    byId("cancelWellnessSession").addEventListener("click", () => sessionDialog.close());
    sessionForm.addEventListener("submit", saveSession);
    byId("closeWellnessMemberHistory").addEventListener("click", () => memberHistoryDialog.close());
    byId("closeWellnessScreenshot").addEventListener("click", () => byId("wellnessScreenshotDialog").close());
    byId("wellnessScreenshotDialog").addEventListener("click", (event) => {
        if (event.target === byId("wellnessScreenshotDialog")) byId("wellnessScreenshotDialog").close();
    });
    memberHistoryDialog.addEventListener("click", (event) => {
        if (event.target === memberHistoryDialog) memberHistoryDialog.close();
    });
    pickerButton.addEventListener("click", () => {
        pickerSearch.value = "";
        renderPickerResults();
        memberPicker.showModal();
        pickerSearch.focus();
    });
    pickerSearch.addEventListener("input", renderPickerResults);
    byId("closeWellnessMemberPicker").addEventListener("click", () => memberPicker.close());
    form.addEventListener("submit", onSubmitEntry);
    screenshotInput.addEventListener("change", () => {
        const file = screenshotInput.files?.[0];
        if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
        screenshotObjectUrl = "";
        if (!file) {
            clearScreenshotPreview();
            byId("runningScreenshotLabel").textContent = existingScreenshot ? "Replace screenshot" : "Choose screenshot";
            return;
        }
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
            screenshotInput.value = "";
            screenshotStatus.textContent = "Choose a JPG, PNG, or WebP screenshot up to 10 MB.";
            clearScreenshotPreview();
            byId("runningScreenshotLabel").textContent = existingScreenshot ? "Replace screenshot" : "Choose screenshot";
            return;
        }
        screenshotObjectUrl = URL.createObjectURL(file);
        screenshotPreview.src = screenshotObjectUrl;
        screenshotPreview.hidden = false;
        byId("runningScreenshotLabel").textContent = "Change screenshot";
        screenshotStatus.textContent = "Screenshot selected. It will be compressed before saving.";
        dirty = true;
    });
    form.addEventListener("input", () => {
        dirty = true;
        clearEntryError();
        if (!loading && !saving) saveButton.hidden = false;
    });
    byId("viewSavedScreenshot").addEventListener("click", () => void showScreenshot(targetUid, selectedSessionId || selectedDate));

    if (canManage) {
        try {
            await loadRoster();
            await loadStaffDates();
            renderMemberSearch();
        } catch (error) {
            console.error("Could not load wellness roster", error);
            byId("wellnessAccessMessage").hidden = false;
            byId("wellnessAccessText").textContent = `Could not load the member list${error.code ? ` (${error.code})` : ""}. Your personal log remains available.`;
        }
    } else {
        memberField.hidden = true;
        byId("wellnessStaffHistory").hidden = true;
    }

    try {
        await loadTodaySession();
        await loadPersonalHistory();
        stopSessionListener = onSnapshot(query(collection(db, "wellnessSessions"), where("date", "==", today)), (snapshot) => {
            const previousSession = session;
            todaySessions = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
                .sort((first, second) => (first.createdAt?.toMillis?.() ?? 0) - (second.createdAt?.toMillis?.() ?? 0)
                    || first.id.localeCompare(second.id));
            session = selectedSessionId ? todaySessions.find((item) => item.id === selectedSessionId) ?? null : null;
            renderTodaySessions();
            if (canManage) watchTodaySubmissions();
            if (selectedSessionId && selectedDate === today) {
                if (dirty || saving) {
                    const currentFields = new Set(selectedFields(session));
                    const previousFields = new Set(selectedFields(previousSession));
                    setSelectedFields(currentFields);
                    if (previousFields.has("suryaNamaskar") && !currentFields.has("suryaNamaskar")) byId("suryaCount").value = "";
                    if (previousFields.has("weight") && !currentFields.has("weight")) byId("weightKg").value = "";
                    if (previousFields.has("running") && !currentFields.has("running")) {
                        byId("runningMinutes").value = "";
                        byId("runningDistance").value = "";
                        screenshotInput.value = "";
                        existingScreenshot = false;
                        if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
                        screenshotObjectUrl = "";
                        clearScreenshotPreview();
                        byId("viewSavedScreenshot").hidden = true;
                        screenshotStatus.textContent = "Running was removed from this session.";
                    }
                    void updateEditorPermissions();
                }
                else void loadEntry(targetUid, today, selectedSessionId);
            }
        }, (error) => {
            console.error("Could not watch the wellness session", error);
        });
        if (canManage) {
            window.addEventListener("pagehide", () => {
                stopSubmissionListeners.forEach((stop) => stop());
                stopTargetEditListener?.();
                stopSessionListener?.();
            }, { once: true });
        } else {
            window.addEventListener("pagehide", () => {
                stopTargetEditListener?.();
                stopSessionListener?.();
            }, { once: true });
        }
    } catch (error) {
        console.error("Could not initialize wellness page", error);
        byId("wellnessAccessMessage").hidden = false;
        byId("wellnessAccessText").textContent = `Could not load the wellness session${error.code ? ` (${error.code})` : ""}.`;
    }
}
