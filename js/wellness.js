import {
    collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, where, writeBatch
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { getSessionDate } from "./date.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";

const byId = (id) => document.getElementById(id);
const maxScreenshotLength = 280000;
const historyLimit = 10;
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

function entryRef(uid, date) { return doc(db, "wellnessLogs", uid, "days", date); }
function evidenceRef(uid, date) { return doc(db, "wellnessLogs", uid, "days", date, "evidence", "running"); }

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
    const canSubmit = user.role === "admin" || await roleHasPermission(user.role, "submitWellness").catch(() => false);
    const canManage = user.role === "admin" || await roleHasPermission(user.role, "manageWellness").catch(() => false);
    const accessMessage = byId("wellnessAccessMessage");
    const accessText = byId("wellnessAccessText");
    const retryMembersButton = byId("retryWellnessMembers");
    const editor = byId("wellnessEditor");
    const historyPanel = byId("wellnessHistoryPanel");
    const memberField = byId("wellnessMemberField");
    const memberSelect = byId("wellnessMember");
    const form = byId("wellnessForm");
    const dateInput = byId("wellnessDate");
    const screenshotInput = byId("runningScreenshot");
    const screenshotStatus = byId("runningScreenshotStatus");
    const screenshotPreview = byId("runningScreenshotPreview");
    const status = byId("wellnessFormStatus");
    const historyStatus = byId("wellnessHistoryStatus");
    const historyList = byId("wellnessHistory");
    const saveButton = byId("saveWellnessEntry");
    const cancelButton = byId("cancelWellnessEdit");
    const today = getSessionDate();
    let targetUid = user.uid;
    let loadedEntry = null;
    let existingScreenshot = false;
    let screenshotObjectUrl = "";
    let isLoadingForm = false;
    let dirty = false;
    let saving = false;
    let loadedDate = today;
    let memberNames = new Map([[user.uid, user.fullName || "My account"]]);

    function canEditSelectedEntry(date = dateInput.value) {
        return !canManage || user.role === "admin" || date === today;
    }

    function updateEntryEditability() {
        const editable = canEditSelectedEntry();
        for (const id of ["suryaCount", "weightKg", "runningMinutes", "runningDistance", "runningScreenshot"]) {
            byId(id).disabled = !editable;
        }
        saveButton.disabled = saving || !editable;
        if (!editable) {
            status.textContent = "Past entries are view-only for your role. Admins can edit any date.";
        }
    }

    if (!canSubmit && !canManage) {
        accessMessage.hidden = false;
        accessText.textContent = "Your role doesn’t currently have access to submit or manage wellness records.";
        return;
    }

    editor.hidden = false;
    historyPanel.hidden = false;
    memberField.hidden = !canManage;
    dateInput.max = today;
    dateInput.value = today;

    function setDirty() {
        if (!isLoadingForm) {
            dirty = true;
            cancelButton.hidden = false;
        }
    }

    async function loadRoster() {
        if (user.role !== "admin" && !user.park) {
            throw new Error("Your account has no assigned park. Ask an administrator to assign one.");
        }
        const source = user.role === "admin" ? "users" : "attendanceRoster";
        const filters = [where("approvalStatus", "==", "approved")];
        if (user.role !== "admin") filters.push(where("park", "==", user.park));
        const snapshot = await getDocs(query(collection(db, source), ...filters));
        const members = snapshot.docs.map((document) => {
            const data = document.data();
            return {
                uid: document.id,
                fullName: data.fullName || "Unnamed member",
                memberId: data.memberId || "",
                park: data.park || ""
            };
        });
        if (!members.some((member) => member.uid === user.uid)) {
            members.push({ uid: user.uid, fullName: user.fullName || "My account", memberId: user.memberId || "" });
        }
        members.sort((first, second) => first.fullName.localeCompare(second.fullName));
        memberNames = new Map(members.map((member) => [member.uid, member.fullName]));
        memberSelect.replaceChildren(...members.map((member) => new Option(
            member.uid === user.uid ? `${member.fullName} (me)` : member.fullName,
            member.uid
        )));
        memberSelect.value = user.uid;
        memberField.hidden = false;
        byId("wellnessHistoryTitle").textContent = "Member wellness records";
        accessMessage.hidden = true;
        retryMembersButton.hidden = true;
    }

    function clearScreenshotPreview() {
        screenshotPreview.hidden = true;
        screenshotPreview.removeAttribute("src");
    }

    function resetFormValues() {
        byId("suryaCount").value = "";
        byId("weightKg").value = "";
        byId("runningMinutes").value = "";
        byId("runningDistance").value = "";
        screenshotInput.value = "";
        if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
        screenshotObjectUrl = "";
        existingScreenshot = false;
        clearScreenshotPreview();
        screenshotStatus.textContent = "Add a screenshot when recording a run. It is compressed before saving.";
    }

    async function loadEntry(date = dateInput.value) {
        if (dirty && !window.confirm("Discard unsaved wellness changes?")) {
            dateInput.value = loadedDate;
            return false;
        }
        isLoadingForm = true;
        status.textContent = "Loading entry…";
        loadedEntry = null;
        resetFormValues();
        cancelButton.hidden = true;
        byId("viewSavedScreenshot").hidden = true;
        try {
            dateInput.value = date;
            loadedEntry = (await getDoc(entryRef(targetUid, date))).data() ?? null;
            loadedDate = date;
            if (loadedEntry) {
                byId("suryaCount").value = loadedEntry.suryaNamaskarCount ?? "";
                byId("weightKg").value = loadedEntry.weightKg ?? "";
                byId("runningMinutes").value = loadedEntry.runningDurationMinutes ?? "";
                byId("runningDistance").value = loadedEntry.runningDistanceKm ?? "";
                existingScreenshot = loadedEntry.runningScreenshotAvailable === true;
                screenshotStatus.textContent = existingScreenshot
                    ? "A running screenshot is saved for this entry. You can replace it below."
                    : "Add a screenshot when recording a run. It is compressed before saving.";
            }
            cancelButton.hidden = !loadedEntry;
            byId("viewSavedScreenshot").hidden = !existingScreenshot;
            byId("wellnessFormTitle").textContent = loadedEntry ? "Edit daily entry" : "Your daily entry";
            status.textContent = "";
            dirty = false;
            await loadHistory();
            return true;
        } catch (error) {
            console.error("Could not load wellness entry", error);
            loadedEntry = null;
            resetFormValues();
            byId("wellnessFormTitle").textContent = "Your daily entry";
            status.textContent = "Could not load this entry. Check the connection and try again.";
            return false;
        } finally {
            isLoadingForm = false;
            updateEntryEditability();
        }
    }

    async function loadHistory() {
        historyStatus.textContent = "Loading recent entries…";
        historyList.replaceChildren();
        try {
            const historyQuery = query(
                collection(db, "wellnessLogs", targetUid, "days"),
                orderBy("date", "desc"),
                limit(historyLimit)
            );
            const snapshot = await getDocs(historyQuery);
            const entries = snapshot.docs.map((item) => item.data());
            historyStatus.textContent = entries.length ? "" : "No wellness entries have been saved yet.";
            byId("wellnessHistoryDescription").textContent = canManage
                ? `Recent wellness entries for ${memberNames.get(targetUid) || "this member"}.`
                : "Your latest wellness records.";
            historyList.replaceChildren(...entries.map(createHistoryRow));
        } catch (error) {
            console.error("Could not load wellness history", error);
            historyStatus.textContent = "Could not load recent entries. Try again in a moment.";
        }
    }

    function createHistoryRow(entry) {
        const row = document.createElement("li");
        row.className = "wellness-history-row";
        const details = document.createElement("div");
        const date = document.createElement("time");
        date.dateTime = entry.date;
        date.textContent = dateFormat.format(new Date(`${entry.date}T00:00:00+05:30`));
        const values = [];
        if (entry.suryaNamaskarCount != null) values.push(`${entry.suryaNamaskarCount} Surya Namaskars`);
        if (entry.weightKg != null) values.push(`${entry.weightKg} kg`);
        if (entry.runningDurationMinutes != null) values.push(`${entry.runningDurationMinutes} min running`);
        if (entry.runningDistanceKm != null) values.push(`${entry.runningDistanceKm} km`);
        const summary = document.createElement("p");
        summary.textContent = values.join(" · ") || "No measurements";
        details.append(date, summary);
        const actions = document.createElement("div");
        actions.className = "wellness-history-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "wellness-secondary";
        edit.textContent = canEditSelectedEntry(entry.date) ? "Edit" : "View";
        edit.addEventListener("click", async () => {
            dateInput.value = entry.date;
            await loadEntry(entry.date);
            editor.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        actions.append(edit);
        if (entry.runningScreenshotAvailable) {
            const view = document.createElement("button");
            view.type = "button";
            view.className = "wellness-secondary";
            view.textContent = "View screenshot";
            view.addEventListener("click", () => void showScreenshot(entry.date));
            actions.append(view);
        }
        row.append(details, actions);
        return row;
    }

    async function showScreenshot(date) {
        try {
            const snapshot = await getDoc(evidenceRef(targetUid, date));
            const image = snapshot.data()?.screenshotDataUrl;
            if (typeof image !== "string") throw new Error("Screenshot unavailable.");
            byId("wellnessScreenshotDialogImage").src = image;
            byId("wellnessScreenshotDialog").showModal();
        } catch (error) {
            console.error("Could not load running screenshot", error);
            historyStatus.textContent = "Could not load the saved screenshot.";
        }
    }

    screenshotInput.addEventListener("change", () => {
        const file = screenshotInput.files?.[0];
        if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
        screenshotObjectUrl = "";
        if (!file) {
            clearScreenshotPreview();
            screenshotStatus.textContent = existingScreenshot
                ? "A running screenshot is saved for this entry."
                : "Add a screenshot when recording a run. It is compressed before saving.";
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
        setDirty();
    });

    async function saveEntry(event) {
        event.preventDefault();
        if (saving) return;
        if (!canEditSelectedEntry()) {
            status.textContent = "Past entries are view-only for your role. Admins can edit any date.";
            return;
        }
        const count = byId("suryaCount").value === "" ? null : Number(byId("suryaCount").value);
        const weight = byId("weightKg").value === "" ? null : Number(byId("weightKg").value);
        const minutes = byId("runningMinutes").value === "" ? null : Number(byId("runningMinutes").value);
        const distance = byId("runningDistance").value === "" ? null : Number(byId("runningDistance").value);
        if ([count, weight, minutes, distance].every((value) => value === null)) {
            status.textContent = "Enter at least one wellness measurement.";
            return;
        }
        const runRecorded = (minutes ?? 0) > 0 || (distance ?? 0) > 0;
        if (runRecorded && !existingScreenshot && !screenshotInput.files?.[0]) {
            status.textContent = "Add a screenshot of the running app when recording a run.";
            screenshotInput.focus();
            return;
        }
        if (dateInput.value > today) {
            status.textContent = "Choose today or an earlier date.";
            return;
        }

        saving = true;
        saveButton.disabled = true;
        status.textContent = "Saving wellness entry…";
        try {
            const screenshot = await compressScreenshot(screenshotInput.files?.[0]);
            const ref = entryRef(targetUid, dateInput.value);
            const evidence = evidenceRef(targetUid, dateInput.value);
            const timestamp = serverTimestamp();
            const hasScreenshot = Boolean(screenshot || existingScreenshot);
            const batch = writeBatch(db);
            batch.set(ref, {
                uid: targetUid,
                date: dateInput.value,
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
                batch.set(evidence, {
                    screenshotDataUrl: screenshot,
                    uploadedBy: user.uid,
                    updatedAt: timestamp
                });
            }
            await batch.commit();
            existingScreenshot = hasScreenshot;
            status.textContent = "Wellness entry saved.";
            dirty = false;
            await loadEntry(dateInput.value);
            status.textContent = "Wellness entry saved.";
        } catch (error) {
            console.error("Could not save wellness entry", error);
            status.textContent = error.message || "Could not save this entry. Check your permissions and try again.";
        } finally {
            saving = false;
            saveButton.disabled = !canEditSelectedEntry();
        }
    }

    memberSelect.addEventListener("change", async () => {
        if (dirty && !window.confirm("Discard unsaved wellness changes?")) {
            memberSelect.value = targetUid;
            return;
        }
        dirty = false;
        targetUid = memberSelect.value;
        await loadEntry(getSessionDate());
    });
    dateInput.addEventListener("change", () => void loadEntry(dateInput.value));
    form.addEventListener("input", (event) => {
        if (event.target !== dateInput) setDirty();
    });
    form.addEventListener("submit", saveEntry);
    cancelButton.addEventListener("click", () => void loadEntry(dateInput.value));
    byId("newWellnessEntry").addEventListener("click", async () => {
        if (dirty && !window.confirm("Discard unsaved wellness changes?")) return;
        dateInput.value = today;
        await loadEntry(today);
        editor.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    byId("viewSavedScreenshot").addEventListener("click", () => void showScreenshot(dateInput.value));
    retryMembersButton.addEventListener("click", async () => {
        retryMembersButton.disabled = true;
        accessText.textContent = "Loading the member list…";
        try {
            await loadRoster();
            targetUid = user.uid;
            await loadEntry(getSessionDate());
        } catch (error) {
            console.error("Could not load member roster for wellness", error);
            accessText.textContent = `Could not load the member list${error.code ? ` (${error.code})` : ""}. Your personal log is still available; retry in a moment.`;
        } finally {
            retryMembersButton.disabled = false;
        }
    });
    byId("closeWellnessScreenshot").addEventListener("click", () => byId("wellnessScreenshotDialog").close());
    byId("wellnessScreenshotDialog").addEventListener("click", (event) => {
        if (event.target === byId("wellnessScreenshotDialog")) byId("wellnessScreenshotDialog").close();
    });

    if (canManage) {
        try {
            await loadRoster();
        } catch (error) {
            console.error("Could not load member roster for wellness", error);
            accessMessage.hidden = false;
            accessText.textContent = `Could not load the member list${error.code ? ` (${error.code})` : ""}. Your personal log is still available; retry in a moment.`;
            retryMembersButton.hidden = false;
            memberField.hidden = true;
            memberSelect.replaceChildren(new Option(`${user.fullName || "My account"} (me)`, user.uid));
            memberSelect.value = user.uid;
            targetUid = user.uid;
            memberNames = new Map([[user.uid, user.fullName || "My account"]]);
            byId("wellnessHistoryTitle").textContent = "Your wellness records";
        }
    } else {
        memberField.hidden = true;
        byId("wellnessHistoryTitle").textContent = "Your wellness records";
    }

    await loadEntry(today);
}
