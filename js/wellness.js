import {
    collection, doc, getDoc, getDocs, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { getSessionDate } from "./date.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";
import { renderProfilePhoto } from "./profile-photo.js";

const byId = (id) => document.getElementById(id);
const fieldNames = { running: "Running", suryaNamaskar: "Surya Namaskar", weight: "Weight" };
const maxScreenshotLength = 280000;
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const sessionDate = getSessionDate();

function entryRef(uid, date) { return doc(db, "wellnessLogs", uid, "days", date); }
function evidenceRef(uid, date) { return doc(db, "wellnessLogs", uid, "days", date, "evidence", "running"); }
function sessionRef(date) { return doc(db, "wellnessSessions", date); }
function memberAccessRef(date, uid) { return doc(db, "wellnessSessions", date, "memberEditAccess", uid); }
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
    const form = byId("wellnessForm");
    const screenshotInput = byId("runningScreenshot");
    const screenshotStatus = byId("runningScreenshotStatus");
    const screenshotPreview = byId("runningScreenshotPreview");
    const formStatus = byId("wellnessFormStatus");
    const historyStatus = byId("wellnessHistoryStatus");
    const historyList = byId("wellnessHistory");
    const saveButton = byId("saveWellnessEntry");
    const cancelButton = byId("cancelWellnessEdit");
    const manageSessionButton = byId("manageWellnessSession");
    const sessionDialog = byId("wellnessSessionDialog");
    const sessionForm = byId("wellnessSessionForm");
    const sessionStatusMessage = byId("wellnessSessionStatusMessage");
    const closeSessionButton = byId("closeWellnessSession");
    const dateStatus = byId("wellnessDatesStatus");
    const sessionDates = byId("wellnessSessionDates");
    const dateEntries = byId("wellnessDateEntries");
    const memberList = byId("wellnessMembersList");
    const memberSearch = byId("wellnessMemberSearchInput");
    const memberSort = byId("wellnessMemberSort");
    const memberHistoryDialog = byId("wellnessMemberHistoryDialog");
    const memberHistoryList = byId("wellnessMemberHistoryList");
    const today = sessionDate;

    let session = null;
    let targetUid = user.uid;
    let targetMember = user;
    let roster = [];
    let rosterByUid = new Map([[user.uid, user]]);
    let loadedEntry = null;
    let existingScreenshot = false;
    let screenshotObjectUrl = "";
    let saving = false;
    let loading = false;
    let selectedDate = today;
    let dirty = false;
    let editAccessOpen = false;
    let memberLogs = new Map();
    let dateEntriesByDate = new Map();
    let activeSearchMode = "date";
    let stopSubmissionListeners = [];
    let stopTargetEditListener = null;
    let stopSessionListener = null;

    if (!canSubmit && !canManage) {
        byId("wellnessAccessMessage").hidden = false;
        byId("wellnessAccessText").textContent = "Your role does not have access to wellness logs.";
        return;
    }

    editor.hidden = false;
    historyPanel.hidden = false;
    staffPanel.hidden = !canManage;
    memberField.hidden = !canManage;
    manageSessionButton.hidden = !isAdmin;
    byId("wellnessDate").value = today;

    async function getSession(date = today) {
        return (await getDoc(sessionRef(date))).data() ?? null;
    }

    async function canEditDate(date, uid = targetUid, park = rosterByUid.get(uid)?.park || (uid === user.uid ? user.park : "")) {
        if (!date) return false;
        const daySession = await getSession(date);
        if (!daySession) return false;
        if (!isAdmin && !canManage && uid !== user.uid) return false;
        if (!isAdmin && (date !== today || !park || park !== user.park)) return false;
        const access = (await getDoc(memberAccessRef(date, uid))).data();
        return access?.editOpen === true && access?.uid === uid && access?.park === park;
    }

    async function loadRoster() {
        if (!isAdmin && !user.park) throw new Error("Your account has no assigned park.");
        const source = isAdmin ? "users" : "attendanceRoster";
        const filters = [where("approvalStatus", "==", "approved")];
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
    }

    function setSelectedFields(fields) {
        const selected = new Set(fields);
        const controls = [
            ["suryaCount", "suryaNamaskar"],
            ["weightKg", "weight"],
            ["runningMinutes", "running"],
            ["runningDistance", "running"]
        ];
        for (const [id, field] of controls) {
            const input = byId(id);
            input.closest(".wellness-field").hidden = !selected.has(field);
        }
        byId("runningScreenshot").closest(".wellness-proof").hidden = !selected.has("running");
        const names = fields.map((field) => fieldNames[field]).filter(Boolean);
        byId("sessionFieldsSummary").textContent = names.length ? names.join(" · ") : "No fields selected";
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
        screenshotStatus.textContent = "Add a screenshot of the running app when recording a run.";
    }

    function memberDisplayName(member) {
        return member?.fullName || "Unnamed member";
    }

    async function updateEditorPermissions() {
        const isOwnNewSubmission = targetUid === user.uid && !loadedEntry && session?.status === "open" && selectedDate === today;
        editAccessOpen = await canEditDate(selectedDate, targetUid, targetMember.park || user.park);
        const editable = isOwnNewSubmission || (Boolean(loadedEntry) && editAccessOpen)
            || (targetUid !== user.uid && canManage && editAccessOpen);
        for (const id of ["suryaCount", "weightKg", "runningMinutes", "runningDistance", "runningScreenshot"]) {
            byId(id).disabled = loading || saving || !editable;
        }
        saveButton.hidden = !editable;
        saveButton.disabled = loading || saving || !editable;
        cancelButton.hidden = true;
        byId("wellnessFormTitle").textContent = targetUid === user.uid ? "Your daily entry" : `${memberDisplayName(targetMember)}’s daily entry`;
        const sessionOpen = session?.status === "open" && selectedDate === today;
        if (editable) {
            byId("wellnessFormDescription").textContent = `${dateLabel(selectedDate)} · ${targetMember.park || user.park || "Wellness session"}`;
            formStatus.textContent = loadedEntry ? "Editing is open for this date." : "Submit once for this session.";
        } else if (loadedEntry) {
            byId("wellnessFormDescription").textContent = `${dateLabel(selectedDate)} · submitted entry`;
            formStatus.textContent = "Submitted entries are locked. An Admin or Host must open editing for this date.";
        } else if (sessionOpen) {
            byId("wellnessFormDescription").textContent = `${dateLabel(selectedDate)} · ${targetMember.park || user.park || "Wellness session"}`;
            formStatus.textContent = targetUid === user.uid
                ? "Your entry is ready to submit."
                : "This member has not submitted an entry yet.";
        } else {
            byId("wellnessFormDescription").textContent = dateLabel(selectedDate);
            formStatus.textContent = "No wellness session is open for this date.";
        }
    }

    async function loadEntry(uid = user.uid, date = today) {
        loading = true;
        targetUid = uid;
        targetMember = rosterByUid.get(uid) || (uid === user.uid ? user : { uid, fullName: "Member" });
        selectedDate = date;
        stopTargetEditListener?.();
        stopTargetEditListener = onSnapshot(memberAccessRef(date, uid), () => {
            if (targetUid === uid && selectedDate === date) void updateEditorPermissions();
        });
        byId("wellnessDate").value = date;
        byId("wellnessMember").value = uid;
        byId("viewSavedScreenshot").hidden = true;
        loadedEntry = null;
        resetForm();
        byId("wellnessFormTitle").textContent = "Loading entry…";
        try {
            const [sessionData, entrySnapshot] = await Promise.all([
                getSession(date), getDoc(entryRef(uid, date))
            ]);
            session = sessionData;
            loadedEntry = entrySnapshot.data() ?? null;
            if (loadedEntry) {
                byId("suryaCount").value = loadedEntry.suryaNamaskarCount ?? "";
                byId("weightKg").value = loadedEntry.weightKg ?? "";
                byId("runningMinutes").value = loadedEntry.runningDurationMinutes ?? "";
                byId("runningDistance").value = loadedEntry.runningDistanceKm ?? "";
                existingScreenshot = loadedEntry.runningScreenshotAvailable === true;
                screenshotStatus.textContent = existingScreenshot
                    ? "A running screenshot is saved for this entry."
                    : "Add a screenshot of the running app when recording a run.";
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
            historyStatus.textContent = entries.length ? "" : "No previous logs have been submitted.";
            byId("wellnessHistoryDescription").textContent = canManage
                ? `Previous logs for ${memberDisplayName(targetMember)}.`
                : "Your submitted wellness logs.";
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
        date.textContent = dateLabel(entry.date);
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
            screenshot.textContent = "Screenshot";
            screenshot.addEventListener("click", () => void showScreenshot(member?.uid || targetUid, entry.date));
            actions.append(screenshot);
        }
        if (member && includeMember) {
            const history = document.createElement("button");
            history.type = "button";
            history.className = "wellness-secondary";
            history.textContent = "View history";
            history.addEventListener("click", () => void openMemberHistory(member));
            actions.append(history);
        }
        if (canManage) {
            const edit = document.createElement("button");
            edit.type = "button";
            edit.className = "wellness-secondary";
            const selectedMember = member || targetMember;
            edit.textContent = "Check edit access…";
            edit.addEventListener("click", () => void toggleMemberEditing(selectedMember, entry.date));
            void canEditDate(entry.date, selectedMember.uid, selectedMember.park || "").then((open) => {
                edit.textContent = open ? "Lock this entry" : "Allow edit";
                edit.disabled = !isAdmin && entry.date !== today;
                if (edit.disabled) edit.title = "Hosts can reopen entries for today only.";
            });
            const openEntry = document.createElement("button");
            openEntry.type = "button";
            openEntry.className = "wellness-secondary";
            openEntry.textContent = "View entry";
            openEntry.addEventListener("click", () => {
                void loadEntry(selectedMember.uid, entry.date).then(() => editor.scrollIntoView({ behavior: "smooth", block: "start" }));
            });
            actions.append(openEntry, edit);
        }
        row.append(details, actions);
        return row;
    }

    async function showScreenshot(uid, date) {
        try {
            const snapshot = await getDoc(evidenceRef(uid, date));
            const image = snapshot.data()?.screenshotDataUrl;
            if (typeof image !== "string") throw new Error("Screenshot unavailable.");
            byId("wellnessScreenshotDialogImage").src = image;
            byId("wellnessScreenshotDialog").showModal();
        } catch (error) {
            console.error("Could not load running screenshot", error);
            historyStatus.textContent = "Could not load the saved screenshot.";
        }
    }

    async function loadTodaySession() {
        session = await getSession(today);
        const open = session?.status === "open" && selectedFields(session).length > 0;
        byId("wellnessSessionStatus").hidden = !open;
        if (open) {
            byId("sessionDateLabel").textContent = dateLabel(today);
            byId("sessionTitle").textContent = "Today’s wellness session";
            setSelectedFields(selectedFields(session));
            byId("sessionStateBadge").textContent = "Open";
        }
        if (isAdmin) manageSessionButton.textContent = open ? "Edit today’s session" : "Start today’s session";
        if (canManage) {
            byId("wellnessMemberField").hidden = false;
            byId("wellnessStaffHistory").hidden = false;
        }
    }

    async function openSessionDialog() {
        sessionStatusMessage.textContent = "";
        const data = await getSession(today);
        const selected = new Set(selectedFields(data));
        for (const input of sessionForm.querySelectorAll("input[name='sessionField']")) input.checked = selected.has(input.value);
        byId("wellnessSessionDialogTitle").textContent = data?.status === "open" ? "Edit today’s session" : "Start today’s wellness session";
        sessionForm.querySelector("button[type='submit']").textContent = data?.status === "open" ? "Save session" : "Start session";
        closeSessionButton.hidden = data?.status !== "open";
        sessionDialog.showModal();
    }

    async function saveSession(event) {
        event.preventDefault();
        const fields = [...sessionForm.querySelectorAll("input[name='sessionField']:checked")].map((input) => input.value);
        if (!fields.length) {
            sessionStatusMessage.textContent = "Choose at least one session field.";
            return;
        }
        const existing = await getSession(today);
        const submit = sessionForm.querySelector("button[type='submit']");
        submit.disabled = true;
        sessionStatusMessage.textContent = "Saving session…";
        try {
            await setDoc(sessionRef(today), {
                date: today,
                fields,
                status: "open",
                adminEditOpen: false,
                createdBy: existing?.createdBy || user.uid,
                createdAt: existing?.createdAt || serverTimestamp(),
                updatedBy: user.uid,
                updatedAt: serverTimestamp()
            });
            sessionDialog.close();
            await loadTodaySession();
            await loadEntry(targetUid, today);
            sessionStatusMessage.textContent = "Session saved.";
        } catch (error) {
            console.error("Could not save wellness session", error);
            sessionStatusMessage.textContent = error.message || "Could not save the session. Check Firestore rules.";
        } finally {
            submit.disabled = false;
        }
    }

    async function closeTodaySession() {
        if (!session || !window.confirm("Close today’s wellness session? Members will no longer be able to submit.")) return;
        try {
            await setDoc(sessionRef(today), { ...session, status: "closed", adminEditOpen: false, updatedBy: user.uid, updatedAt: serverTimestamp() });
            sessionDialog.close();
            await loadTodaySession();
            byId("wellnessSessionStatus").hidden = true;
            formStatus.textContent = "Today’s wellness session is closed.";
        } catch (error) {
            sessionStatusMessage.textContent = error.message || "Could not close the session.";
        }
    }

    async function loadStaffDates() {
        dateStatus.textContent = "Loading dates with submitted entries…";
        sessionDates.replaceChildren();
        memberLogs.clear();
        dateEntriesByDate.clear();
        try {
            const logSets = await Promise.all(roster.map(async (member) => {
                const snapshot = await getDocs(query(collection(db, "wellnessLogs", member.uid, "days"), orderBy("date", "desc")));
                const entries = snapshot.docs.map((item) => item.data());
                memberLogs.set(member.uid, entries);
                return entries.map((entry) => entry.date);
            }));
            const dates = [...new Set(logSets.flat())].sort((first, second) => second.localeCompare(first));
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

    function renderSessionDateList(dates = [...new Set([...(session?.status === "open" ? [today] : []), ...[...memberLogs.values()].flat().map((entry) => entry.date)])].sort((a, b) => b.localeCompare(a))) {
        dateStatus.textContent = dates.length ? `${dates.length} date${dates.length === 1 ? "" : "s"} with submitted entries` : "No submitted wellness entries were found.";
        sessionDates.replaceChildren(...dates.map((date) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "wellness-date-choice";
            button.textContent = dateLabel(date);
            const count = roster.reduce((total, member) => total + Number(memberLogs.get(member.uid)?.some((entry) => entry.date === date)), 0);
            const countLabel = document.createElement("span");
            countLabel.textContent = `${count} entr${count === 1 ? "y" : "ies"}`;
            button.append(countLabel);
            button.addEventListener("click", () => void showDateEntries(date));
            return button;
        }));
    }

    function watchTodaySubmissions() {
        stopSubmissionListeners.forEach((stop) => stop());
        stopSubmissionListeners = roster.map((member) => onSnapshot(entryRef(member.uid, today), (snapshot) => {
            const entries = memberLogs.get(member.uid) || [];
            const withoutToday = entries.filter((entry) => entry.date !== today);
            if (snapshot.exists()) withoutToday.unshift(snapshot.data());
            memberLogs.set(member.uid, withoutToday);
            renderSessionDateList();
            if (byId("wellnessDateResultsTitle").textContent === `Entries for ${dateLabel(today)}`) {
                void showDateEntries(today);
            }
        }, (error) => {
            console.error("Could not watch live wellness submissions", error);
            dateStatus.textContent = `Live submissions unavailable${error.code ? ` (${error.code})` : ""}.`;
        }));
    }

    async function showDateEntries(date) {
        const entries = [];
        for (const member of roster) {
            const entry = memberLogs.get(member.uid)?.find((item) => item.date === date);
            if (entry) entries.push({ member, entry });
        }
        dateEntriesByDate.set(date, entries);
        byId("wellnessDateResults").hidden = false;
        byId("wellnessDateResultsTitle").textContent = `Entries for ${dateLabel(date)}`;
        byId("wellnessDateResultsStatus").textContent = `${entries.length} member${entries.length === 1 ? "" : "s"} submitted`;
        dateEntries.replaceChildren(...entries.map(({ member, entry }) => createHistoryRow(entry, true, member)));
    }

    async function toggleMemberEditing(member, date) {
        const currentlyOpen = await canEditDate(date, member.uid, member.park || "");
        try {
            if (isAdmin && !(await getSession(date))) {
                const snapshot = await getDoc(entryRef(member.uid, date));
                const entry = snapshot.data();
                if (!entry) throw new Error("This member has no saved entry for that date.");
                const fields = [
                    ...(entry.runningDistanceKm != null || entry.runningDurationMinutes != null ? ["running"] : []),
                    ...(entry.suryaNamaskarCount != null ? ["suryaNamaskar"] : []),
                    ...(entry.weightKg != null ? ["weight"] : [])
                ];
                await setDoc(sessionRef(date), {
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
            await setDoc(memberAccessRef(date, member.uid), access);
            if (dateEntriesByDate.has(date)) {
                await showDateEntries(date);
            }
        } catch (error) {
            formStatus.textContent = error.message || "Could not change edit access for this member.";
        }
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
            open.textContent = "View history";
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
            byId("wellnessMemberHistoryStatus").textContent = entries.length ? "" : "No previous logs have been submitted.";
            memberHistoryList.replaceChildren(...entries.map((entry) => createHistoryRow(entry, false, member)));
        } catch (error) {
            console.error("Could not load member wellness history", error);
            byId("wellnessMemberHistoryStatus").textContent = `Could not load this history${error.code ? ` (${error.code})` : ""}.`;
        }
    }

    async function onSubmitEntry(event) {
        event.preventDefault();
        if (saving) return;
        const fields = new Set(selectedFields(session));
        const count = fields.has("suryaNamaskar") && byId("suryaCount").value !== "" ? Number(byId("suryaCount").value) : null;
        const weight = fields.has("weight") && byId("weightKg").value !== "" ? Number(byId("weightKg").value) : null;
        const minutes = fields.has("running") && byId("runningMinutes").value !== "" ? Number(byId("runningMinutes").value) : null;
        const distance = fields.has("running") && byId("runningDistance").value !== "" ? Number(byId("runningDistance").value) : null;
        if (fields.has("suryaNamaskar") && count === null) return void (formStatus.textContent = "Enter your Surya Namaskar count.");
        if (fields.has("weight") && weight === null) return void (formStatus.textContent = "Enter your weight.");
        if (fields.has("running") && minutes === null && distance === null) return void (formStatus.textContent = "Enter your running time or distance.");
        if (fields.has("running") && !existingScreenshot && !screenshotInput.files?.[0]) {
            formStatus.textContent = "Add a screenshot of the running app to submit running data.";
            screenshotInput.focus();
            return;
        }
        const editable = targetUid === user.uid && !loadedEntry && session?.status === "open" && selectedDate === today
            || editAccessOpen;
        if (!editable) {
            formStatus.textContent = "This entry is locked. Ask an Admin or Host to open editing for this date.";
            return;
        }

        saving = true;
        saveButton.disabled = true;
        formStatus.textContent = "Saving your wellness entry…";
        try {
            const screenshot = await compressScreenshot(screenshotInput.files?.[0]);
            const timestamp = serverTimestamp();
            const hasScreenshot = fields.has("running") && Boolean(screenshot || existingScreenshot);
            const batch = writeBatch(db);
            batch.set(entryRef(targetUid, selectedDate), {
                uid: targetUid,
                date: selectedDate,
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
                batch.set(evidenceRef(targetUid, selectedDate), {
                    screenshotDataUrl: screenshot,
                    uploadedBy: user.uid,
                    updatedAt: timestamp
                });
            }
            await batch.commit();
            dirty = false;
            await loadEntry(targetUid, selectedDate);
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

    byId("searchByDate").addEventListener("click", () => switchSearchMode("date"));
    byId("searchByMember").addEventListener("click", () => switchSearchMode("member"));
    memberSearch.addEventListener("input", renderMemberSearch);
    memberSort.addEventListener("change", renderMemberSearch);
    manageSessionButton.addEventListener("click", () => void openSessionDialog());
    byId("cancelWellnessSession").addEventListener("click", () => sessionDialog.close());
    closeSessionButton.addEventListener("click", () => void closeTodaySession());
    sessionForm.addEventListener("submit", saveSession);
    byId("closeWellnessMemberHistory").addEventListener("click", () => memberHistoryDialog.close());
    byId("closeWellnessScreenshot").addEventListener("click", () => byId("wellnessScreenshotDialog").close());
    byId("wellnessScreenshotDialog").addEventListener("click", (event) => {
        if (event.target === byId("wellnessScreenshotDialog")) byId("wellnessScreenshotDialog").close();
    });
    memberHistoryDialog.addEventListener("click", (event) => {
        if (event.target === memberHistoryDialog) memberHistoryDialog.close();
    });
    memberSelect.addEventListener("change", () => void loadEntry(memberSelect.value, today));
    form.addEventListener("submit", onSubmitEntry);
    screenshotInput.addEventListener("change", () => {
        const file = screenshotInput.files?.[0];
        if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
        screenshotObjectUrl = "";
        if (!file) {
            clearScreenshotPreview();
            return;
        }
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
            screenshotInput.value = "";
            screenshotStatus.textContent = "Choose a JPG, PNG, or WebP screenshot up to 10 MB.";
            clearScreenshotPreview();
            return;
        }
        screenshotObjectUrl = URL.createObjectURL(file);
        screenshotPreview.src = screenshotObjectUrl;
        screenshotPreview.hidden = false;
        screenshotStatus.textContent = "Screenshot selected. It will be compressed before saving.";
        dirty = true;
    });
    form.addEventListener("input", () => { dirty = true; });
    byId("viewSavedScreenshot").addEventListener("click", () => void showScreenshot(targetUid, selectedDate));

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
        await loadEntry(user.uid, today);
        byId("wellnessSessionStatus").hidden = session?.status !== "open";
        stopSessionListener = onSnapshot(sessionRef(today), (snapshot) => {
            const nextSession = snapshot.data() ?? null;
            const previousKey = `${session?.status || ""}:${selectedFields(session).join(",")}`;
            const nextKey = `${nextSession?.status || ""}:${selectedFields(nextSession).join(",")}`;
            session = nextSession;
            const open = session?.status === "open" && selectedFields(session).length > 0;
            byId("wellnessSessionStatus").hidden = !open;
            if (open) {
                byId("sessionDateLabel").textContent = dateLabel(today);
                setSelectedFields(selectedFields(session));
                byId("sessionStateBadge").textContent = "Open";
            }
            if (isAdmin) manageSessionButton.textContent = open ? "Edit today’s session" : "Start today’s session";
            renderSessionDateList();
            if (previousKey !== nextKey && selectedDate === today) void loadEntry(targetUid, today);
        }, (error) => {
            console.error("Could not watch the wellness session", error);
        });
        if (canManage) {
            watchTodaySubmissions();
            renderSessionDateList();
            const hasTodayEntries = roster.some((member) => memberLogs.get(member.uid)?.some((entry) => entry.date === today));
            if (session?.status === "open" || hasTodayEntries) void showDateEntries(today);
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
