import { displayLocale } from "./language-locale.js";
import { renderProfilePhoto } from "./profile-photo.js";
import {
    canAccessDashboard,
    checkSession,
    isAdmin
} from "./session.js";
import {
    getApprovedMemberCount,
    getPendingRequestCount,
    db
} from "./firebase.js";
import { getSessionDate, getSessionHour, SESSION_TIME_ZONE } from "./date.js";
import { getMonthlyClassStats } from "./app-data.js";
import { getAttendanceStatus } from "./attendance-model.js";
import { initializeProgress } from "./progress.js";
import { announcementViewerKey, subscribeToAnnouncementReads, subscribeToAnnouncements } from "./announcement-data.js";
import { getUnreadPriority } from "./announcement-options.js";
import { collection, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { roleHasPermission } from "./role-permissions.js";

const byId = (id) => document.getElementById(id);
const adminDashboard = byId("adminDashboard");
const dayFormatter = new Intl.DateTimeFormat(displayLocale, {
    timeZone: SESSION_TIME_ZONE, weekday: "long", day: "numeric", month: "long"
});
const wellnessFieldLabels = { running: "Running", suryaNamaskar: "Surya Namaskar", weight: "Weight" };

async function watchHomeWellnessSession(user) {
    const card = byId("homeWellnessSession");
    const dialog = byId("homeWellnessDialog");
    const form = byId("homeWellnessForm");
    const choice = byId("homeWellnessSessionChoice");
    const choiceLabel = byId("homeWellnessSessionLabel");
    const status = byId("homeWellnessStatus");
    const submit = byId("submitHomeWellness");
    const close = byId("closeHomeWellnessDialog");
    const inputIds = ["homeWellnessSurya", "homeWellnessWeight", "homeWellnessMinutes", "homeWellnessDistance"];
    let sessions = [];
    let selected = null;
    let submittedEntries = new Map();
    let stops = [];
    const date = getSessionDate();

    const canSubmit = user.role === "admin" || await roleHasPermission(user.role, "submitWellness").catch(() => false);
    if (!canSubmit) return () => {};

    function resetHomeForm() {
        byId("homeWellnessDialogTitle").textContent = "Today’s wellness check-in";
        byId("homeWellnessScreenshot").disabled = false;
        const preview = byId("homeWellnessSavedScreenshot");
        preview.hidden = true;
        preview.removeAttribute("src");
        for (const id of inputIds) {
            byId(id).value = "";
            byId(id).readOnly = false;
        }
        byId("homeWellnessScreenshot").value = "";
        status.textContent = "";
        submit.disabled = false;
        submit.hidden = false;
    }

    function isSessionComplete(session) {
        const entry = submittedEntries.get(session.id);
        if (!entry) return false;
        return session.fields.every((field) => field === "suryaNamaskar" ? entry.suryaNamaskarCount != null
            : field === "weight" ? entry.weightKg != null
                : field === "running" ? entry.runningDurationMinutes != null || entry.runningDistanceKm != null
                    : true);
    }

    async function selectHomeSession(id) {
        selected = sessions.find((session) => session.id === id) || sessions[0] || null;
        resetHomeForm();
        const fields = new Set(selected?.fields || []);
        byId("homeWellnessSuryaField").hidden = !fields.has("suryaNamaskar");
        byId("homeWellnessWeightField").hidden = !fields.has("weight");
        byId("homeWellnessRunningField").hidden = !fields.has("running");
        byId("homeWellnessSurya").required = fields.has("suryaNamaskar");
        byId("homeWellnessWeight").required = fields.has("weight");
        if (!selected) return;
        status.textContent = "Checking your entry…";
        submit.disabled = true;
        try {
            const existing = await getDoc(doc(db, "wellnessLogs", user.uid, "days", selected.id));
            if (selected?.id !== id || choice.value !== id) return;
            if (existing.exists()) {
                submittedEntries.set(selected.id, existing.data());
                const entry = existing.data();
                for (const [id, value] of [["homeWellnessSurya", entry.suryaNamaskarCount], ["homeWellnessWeight", entry.weightKg],
                    ["homeWellnessMinutes", entry.runningDurationMinutes], ["homeWellnessDistance", entry.runningDistanceKm]]) {
                    if (value != null) {
                        byId(id).value = value;
                        byId(id).readOnly = true;
                    }
                }
                if (isSessionComplete(selected)) {
                    byId("homeWellnessDialogTitle").textContent = "Your submitted entry";
                    byId("homeWellnessScreenshot").disabled = true;
                    status.textContent = "You have already submitted this session.";
                    submit.hidden = true;
                    if (entry.runningScreenshotAvailable) {
                        const evidence = await getDoc(doc(db, "wellnessLogs", user.uid, "days", id, "evidence", "running"));
                        if (selected?.id === id && choice.value === id && evidence.data()?.screenshotDataUrl) {
                            const preview = byId("homeWellnessSavedScreenshot");
                            preview.src = evidence.data().screenshotDataUrl;
                            preview.hidden = false;
                        }
                    }
                } else status.textContent = "Complete the new categories added to this session.";
            } else {
                submittedEntries.delete(selected.id);
                status.textContent = "";
            }
        } catch (error) {
            status.textContent = `Could not check your entry${error.code ? ` (${error.code})` : ""}. Try again.`;
        } finally {
            if (selected?.id === id && choice.value === id) submit.disabled = false;
            updateCard();
        }
    }

    function updateCard() {
        const remaining = sessions.filter((session) => !isSessionComplete(session));
        byId("homeWellnessSessionFields").textContent = remaining.length
            ? remaining.length > 1 ? `${remaining.length} check-in sessions are open today.`
                : `Today’s check-in includes ${remaining[0].fields.map((field) => wellnessFieldLabels[field]).filter(Boolean).join(", ")}.`
            : "Your entry has been submitted.";
        card.querySelector(".home-wellness-session-action").firstChild.textContent = remaining.length
            ? remaining.length > 1 ? "Choose a session "
                : submittedEntries.has(remaining[0].id) ? "Complete added categories " : "Add your entry "
            : "View submission ";
        card.disabled = sessions.length === 0;
        card.hidden = sessions.length === 0;
        if (dialog.open && !sessions.some((session) => session.id === selected?.id)) {
            selected = null;
            submit.disabled = true;
            status.textContent = "This session has ended or is no longer available.";
        } else if (dialog.open && sessions.length) {
            const previous = choice.value;
            choice.replaceChildren(...sessions.map((session, index) => new Option(
                sessions.length > 1 ? `Session ${index + 1} · ${session.fields.map((field) => wellnessFieldLabels[field]).join(", ")}`
                    : session.fields.map((field) => wellnessFieldLabels[field]).join(", "),
                session.id
            )));
            choiceLabel.hidden = sessions.length <= 1;
            if (sessions.length) {
                choice.value = sessions.some((session) => session.id === previous) ? previous : sessions[0].id;
                const current = sessions.find((session) => session.id === choice.value);
                if (selected?.id !== choice.value
                    || selected?.fields.join("|") !== current?.fields.join("|")) void selectHomeSession(choice.value);
            }
        }
    }

    function openDialog() {
        if (!sessions.length) return;
        choice.replaceChildren(...sessions.map((session, index) => new Option(
            sessions.length > 1 ? `Session ${index + 1} · ${session.fields.map((field) => wellnessFieldLabels[field]).join(", ")}`
                : session.fields.map((field) => wellnessFieldLabels[field]).join(", "),
            session.id
        )));
        choiceLabel.hidden = sessions.length <= 1;
        choice.value = (sessions.find((session) => !isSessionComplete(session)) || sessions[0]).id;
        resetHomeForm();
        dialog.showModal();
        void selectHomeSession(choice.value);
    }

    async function submitHomeEntry(event) {
        event.preventDefault();
        const targetSession = selected;
        if (!targetSession || submit.disabled || isSessionComplete(targetSession)) return;
        const fields = new Set(targetSession.fields);
        const prior = submittedEntries.get(targetSession.id) || null;
        const count = fields.has("suryaNamaskar")
            ? byId("homeWellnessSurya").value === "" ? prior?.suryaNamaskarCount ?? null : Number(byId("homeWellnessSurya").value) : null;
        const weight = fields.has("weight")
            ? byId("homeWellnessWeight").value === "" ? prior?.weightKg ?? null : Number(byId("homeWellnessWeight").value) : null;
        const minutes = fields.has("running")
            ? byId("homeWellnessMinutes").value === "" ? prior?.runningDurationMinutes ?? null : Number(byId("homeWellnessMinutes").value) : null;
        const distance = fields.has("running")
            ? byId("homeWellnessDistance").value === "" ? prior?.runningDistanceKm ?? null : Number(byId("homeWellnessDistance").value) : null;
        if (fields.has("running") && minutes === null && distance === null) {
            status.textContent = "Enter your running time or distance.";
            byId("homeWellnessMinutes").focus();
            return;
        }
        submit.disabled = true;
        status.textContent = "Saving your entry…";
        try {
            const latest = await getDoc(doc(db, "wellnessSessions", targetSession.id));
            const currentFields = latest.data()?.fields || [];
            if (!latest.exists() || latest.data().status !== "open") throw new Error("This session has ended.");
            if (currentFields.join("|") !== targetSession.fields.join("|")) throw new Error("The session categories changed. Close this form and try again.");
            const entry = doc(db, "wellnessLogs", user.uid, "days", targetSession.id);
            const existing = await getDoc(entry);
            const priorEntry = existing.data() || null;
            if (priorEntry && isSessionComplete(targetSession)) throw new Error("You have already submitted this session.");
            if (priorEntry) {
                for (const [key, value] of [["suryaNamaskarCount", count], ["weightKg", weight],
                    ["runningDurationMinutes", minutes], ["runningDistanceKm", distance]]) {
                    if (priorEntry[key] != null && value !== priorEntry[key]) throw new Error("Previously submitted values can’t be changed here.");
                }
            }
            const image = await compressHomeScreenshot(byId("homeWellnessScreenshot").files?.[0]);
            const timestamp = serverTimestamp();
            const batch = writeBatch(db);
            batch.set(entry, {
                uid: user.uid, date, sessionId: targetSession.id,
                suryaNamaskarCount: count, weightKg: weight,
                runningDurationMinutes: minutes, runningDistanceKm: distance,
                runningScreenshotAvailable: Boolean(image || priorEntry?.runningScreenshotAvailable),
                createdBy: priorEntry?.createdBy || user.uid, createdAt: priorEntry?.createdAt || timestamp,
                updatedBy: user.uid, updatedAt: timestamp
            });
            if (image) batch.set(doc(db, "wellnessLogs", user.uid, "days", targetSession.id, "evidence", "running"), {
                screenshotDataUrl: image, uploadedBy: user.uid, updatedAt: timestamp
            });
            await batch.commit();
            submittedEntries.set(targetSession.id, {
                suryaNamaskarCount: count, weightKg: weight, runningDurationMinutes: minutes,
                runningDistanceKm: distance, runningScreenshotAvailable: Boolean(image || priorEntry?.runningScreenshotAvailable)
            });
            status.textContent = "Your entry was submitted.";
            updateCard();
            dialog.close();
        } catch (error) {
            status.textContent = error.message || "Could not save your entry. Please try again.";
            submit.disabled = isSessionComplete(targetSession);
            updateCard();
        }
    }

    card.addEventListener("click", openDialog);
    choice.addEventListener("change", () => void selectHomeSession(choice.value));
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
        if (event.target === dialog) dialog.close();
    });
    form.addEventListener("submit", submitHomeEntry);
    const reference = query(collection(db, "wellnessSessions"), where("date", "==", getSessionDate()));
    const stopSession = onSnapshot(reference, (snapshot) => {
        sessions = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
            .filter((session) => session.status === "open" && Array.isArray(session.fields) && session.fields.length);
        stops.forEach((stop) => stop());
        submittedEntries = new Map();
        stops = sessions.map((session) => onSnapshot(doc(db, "wellnessLogs", user.uid, "days", session.id), (entry) => {
            if (entry.exists()) submittedEntries.set(session.id, entry.data());
            else submittedEntries.delete(session.id);
            updateCard();
        }, (error) => console.warn("Could not watch wellness submission status", error)));
        updateCard();
    }, (error) => {
        console.warn("Could not load today’s wellness session", error);
        card.hidden = true;
    });
    return () => {
        stopSession();
        stops.forEach((stop) => stop());
    };
}

async function compressHomeScreenshot(file) {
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
            if (image.length <= 280000) return image;
        }
        throw new Error("This screenshot is too detailed. Choose a smaller image.");
    } finally { bitmap.close(); }
}

function setupNavigation() {
    const menu = byId("menuButton");
    const drawer = byId("sideDrawer");
    const overlay = byId("drawerOverlay");
    const close = byId("closeMenuButton");
    const page = [document.querySelector(".home-header"), byId("homeMain")];

    function toggleDrawer(open) {
        if (drawer.inert === !open) return;
        drawer.classList.toggle("open", open);
        overlay.classList.toggle("active", open);
        document.body.classList.toggle("drawer-open", open);
        menu.setAttribute("aria-expanded", String(open));
        drawer.inert = !open;
        for (const element of page) element.inert = open;
        (open ? close : menu).focus();
    }

    menu.addEventListener("click", () => toggleDrawer(true));
    close.addEventListener("click", () => toggleDrawer(false));
    overlay.addEventListener("click", () => toggleDrawer(false));
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") toggleDrawer(false);
    });

    byId("announcementButton").addEventListener("click", () => location.assign("pages/announcements.html"));
}

function getGreeting(hour) {
    if (hour < 5 || hour >= 21) return "Good night";
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
}

function showGreeting(user) {
    const name = user.fullName?.trim() || "Yoga member";
    const now = new Date();
    const greeting = getGreeting(getSessionHour(now));
    byId("cardTitle").textContent = greeting + ", " + name.split(/\s+/)[0];
    const date = byId("homeDate");
    date.dateTime = getSessionDate(now);
    date.textContent = dayFormatter.format(now);
}

async function initializeBrandPhoto(user) {
    const button = byId("brandPhotoButton");
    const input = byId("brandPhotoInput");
    const reference = doc(db, "siteSettings", "branding");
    try {
        const snapshot = await getDoc(reference);
        const image = snapshot.data()?.photoDataUrl;
        if (typeof image === "string" && image.startsWith("data:image/")) {
            button.replaceChildren(Object.assign(document.createElement("img"), { src: image, alt: "" }));
            button.classList.add("has-photo");
        }
    } catch (error) {
        console.warn("Could not load the organization logo", error);
    }
    if (user.role !== "admin") return;
    button.disabled = false;
    button.setAttribute("aria-label", "Change organization logo");
    button.title = "Change organization logo";
    button.addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if (!file) return;
        if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
            input.value = "";
            window.alert("Choose a JPEG, PNG, or WebP image smaller than 8 MB.");
            return;
        }
        const image = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const source = new Image();
                source.onload = () => {
                    const canvas = document.createElement("canvas");
                    const ratio = Math.min(1, 256 / Math.max(source.width, source.height));
                    canvas.width = Math.round(source.width * ratio);
                    canvas.height = Math.round(source.height * ratio);
                    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
                    resolve(canvas.toDataURL("image/jpeg", 0.78));
                };
                source.onerror = reject;
                source.src = reader.result;
            };
            reader.onerror = reject;
            reader.readAsDataURL(file);
        }).catch(() => null);
        if (!image) return;
        button.disabled = true;
        try {
            await setDoc(reference, { photoDataUrl: image }, { merge: true });
            button.replaceChildren(Object.assign(document.createElement("img"), { src: image, alt: "" }));
            button.classList.add("has-photo");
        } catch (error) {
            console.error("Could not save the organization logo", error);
            window.alert("Could not save the logo. Please try again.");
        } finally {
            button.disabled = false;
            input.value = "";
        }
    });
}

function watchAnnouncementBell(user) {
    if (user.role === "visitor") return () => {};
    const bell = byId("announcementButton");
    let announcements;
    let readIds;
    function refresh() {
        const priority = announcements && readIds ? getUnreadPriority(announcements, readIds) : "";
        bell.dataset.unreadPriority = priority;
        const label = {
            important: "Announcements, unread important updates",
            normal: "Announcements, unread updates"
        }[priority];
        bell.setAttribute("aria-label", label || "Announcements");
    }
    const stopFeed = subscribeToAnnouncements((items) => {
        announcements = items;
        refresh();
    }, () => { announcements = undefined; refresh(); });
    const stopReads = subscribeToAnnouncementReads(announcementViewerKey(user), (ids) => {
        readIds = ids;
        refresh();
    }, () => { readIds = undefined; refresh(); });
    return () => { stopFeed(); stopReads(); };
}

async function loadDashboard(user) {
    const requests = [getApprovedMemberCount()];
    if (user.role === "admin") requests.push(getPendingRequestCount());
    else if (user.role === "host") requests.push(getPendingRequestCount(user.park || ""));

    const [members, pending] = await Promise.allSettled(requests);
    if (members.status === "fulfilled") byId("allMemberCount").textContent = members.value;
    if (pending?.status === "fulfilled") byId("pendingRequestCount").textContent = pending.value;
}

function watchDashboardAttendance(user) {
    const status = byId("dashboardAttendanceStatus");
    const retry = byId("retryDashboardAttendance");
    let stop;
    let timer;
    let day;
    let monthRequest = 0;

    async function refreshMonth() {
        const request = ++monthRequest;
        try {
            const month = await getMonthlyClassStats();
            if (request !== monthRequest) return;
            byId("monthClasses").textContent = month.classes ?? "—";
            byId("monthAttendance").textContent = month.percentage ?? "—";
        } catch {
            if (request !== monthRequest) return;
            byId("monthClasses").textContent = "—";
            byId("monthAttendance").textContent = "—";
        }
    }

    function connect() {
        stop?.();
        clearTimeout(timer);
        day = getSessionDate();
        retry.hidden = true;
        status.textContent = "Loading attendance…";
        byId("dashboardTotalPresent").textContent = "—";
        byId("dashboardAbsent").textContent = "—";
        void refreshMonth();
        if (user.role !== "admin" && !user.park) {
            status.textContent = "No location is assigned to this account.";
            return;
        }
        const records = collection(db, "sessions", day, "attendance");
        const source = user.role === "admin" ? records : query(records, where("park", "==", user.park));
        stop = onSnapshot(source, (snapshot) => {
            const counts = { present: 0, absent: 0 };
            for (const entry of snapshot.docs) {
                const result = getAttendanceStatus(entry.data());
                if (Object.hasOwn(counts, result)) counts[result]++;
            }
            byId("dashboardTotalPresent").textContent = counts.present;
            byId("dashboardAbsent").textContent = counts.absent;
            status.textContent = counts.present + counts.absent ? "" : "No attendance recorded yet.";
            retry.hidden = true;
            void refreshMonth();
        }, (error) => {
            console.warn("Could not load dashboard attendance", error);
            status.textContent = "Could not load today’s attendance.";
            retry.hidden = false;
        });
        const midnight = new Date(day + "T00:00:00+05:30").getTime() + 86400000;
        timer = setTimeout(connect, Math.max(1000, midnight - Date.now() + 1000));
    }

    function checkDay() {
        if (!document.hidden && day !== getSessionDate()) connect();
    }
    retry.addEventListener("click", connect);
    document.addEventListener("visibilitychange", checkDay);
    connect();
    return () => {
        stop?.();
        clearTimeout(timer);
        retry.removeEventListener("click", connect);
        document.removeEventListener("visibilitychange", checkDay);
        monthRequest++;
    };
}

async function initializeHome() {
    const user = await checkSession();
    if (!user) return;

    const administrator = isAdmin();
    const dashboard = canAccessDashboard();
    adminDashboard.hidden = !dashboard;
    const canMarkAttendance = await roleHasPermission(user.role, "manageAttendance").catch(() => false);
    const canManageMembers = await roleHasPermission(user.role, "manageMembers").catch(() => false);
    byId("pendingRequestsCard").hidden = !administrator && !(user.role === "host" && canManageMembers);
    byId("attendanceButton").hidden = !canMarkAttendance;
    byId("homeAttendanceCard").hidden = !canMarkAttendance;
    byId("allMembersButton").hidden = !canManageMembers;
    byId("allMembersCard").hidden = !canManageMembers;
    byId("reportIssueLink").textContent = ["admin", "host"].includes(user.role) ? "Check for issues" : "Report an Issue";
    document.querySelector(".home-account-name").textContent = user.fullName || "My profile";
    byId("profileCard").dataset.profileRole = user.role || "member";
    byId("homeProgressLink").hidden = user.role === "visitor";
    renderProfilePhoto(byId("homeProfileInitial"), user.fullName, user.photoDataUrl);
    void initializeBrandPhoto(user);

    setupNavigation();
    showGreeting(user);
    const stopWellnessSession = await watchHomeWellnessSession(user);
    let stopDashboardAttendance;
    if (dashboard) {
        void loadDashboard(user);
        stopDashboardAttendance = watchDashboardAttendance(user);
    }
    const stopAnnouncements = watchAnnouncementBell(user);
    if (user.role !== "visitor") initializeProgress(user);

    window.addEventListener("pagehide", (event) => {
        if (!event.persisted) {
            stopAnnouncements?.();
            stopWellnessSession?.();
            stopDashboardAttendance?.();
        }
    });
}

try {
    await initializeHome();
} catch (error) {
    // The shared page access status handles account errors.
    console.error("Home initialization failed", error);
}
