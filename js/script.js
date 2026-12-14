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
import { getMonthlyClassStats, getRecordedAttendanceCounts } from "./app-data.js";
import { initializeProgress } from "./progress.js";
import { announcementViewerKey, subscribeToAnnouncementReads, subscribeToAnnouncements } from "./announcement-data.js";
import { getUnreadPriority } from "./announcement-options.js";
import { collection, doc, getDoc, onSnapshot, query, setDoc, where } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { roleHasPermission } from "./role-permissions.js";

const byId = (id) => document.getElementById(id);
const adminDashboard = byId("adminDashboard");
const dayFormatter = new Intl.DateTimeFormat("en-IN", {
    timeZone: SESSION_TIME_ZONE, weekday: "long", day: "numeric", month: "long"
});
const wellnessFieldLabels = { running: "Running", suryaNamaskar: "Surya Namaskar", weight: "Weight" };

function watchHomeWellnessSession() {
    const card = byId("homeWellnessSession");
    const reference = query(collection(db, "wellnessSessions"), where("date", "==", getSessionDate()));
    return onSnapshot(reference, (snapshot) => {
        const sessions = snapshot.docs.map((item) => item.data())
            .filter((session) => session.status === "open" && Array.isArray(session.fields) && session.fields.length);
        if (!sessions.length) {
            card.hidden = true;
            return;
        }
        const fieldSets = sessions.map((session) => session.fields.map((field) => wellnessFieldLabels[field]).filter(Boolean).join(", "));
        const distinctFieldSets = [...new Set(fieldSets)];
        byId("homeWellnessSessionFields").textContent = sessions.length > 1
            ? `${sessions.length} check-in sessions are open today.`
            : `Today’s check-in includes ${distinctFieldSets[0]}.`;
        card.querySelector(".home-wellness-session-action").firstChild.textContent = sessions.length > 1 ? "Choose a session " : "Add your entry ";
        card.hidden = false;
    }, (error) => {
        console.warn("Could not load today’s wellness session", error);
        card.hidden = true;
    });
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

async function loadDashboardAttendance() {
    const [attendance, month] = await Promise.allSettled([
        getRecordedAttendanceCounts(getSessionDate()),
        getMonthlyClassStats()
    ]);
    byId("dashboardTotalPresent").textContent = attendance.value?.present ?? "—";
    byId("dashboardAbsent").textContent = attendance.value?.absent ?? "—";
    byId("monthClasses").textContent = month.value?.classes ?? "—";
    byId("monthAttendance").textContent = month.value?.percentage ?? "—";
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
    byId("reportIssueLink").textContent = user.role === "admin" ? "Check for issues" : "Report an Issue";
    document.querySelector(".home-account-name").textContent = user.fullName || "My profile";
    byId("profileCard").dataset.profileRole = user.role || "member";
    byId("homeProgressLink").hidden = user.role === "visitor";
    renderProfilePhoto(byId("homeProfileInitial"), user.fullName, user.photoDataUrl);
    void initializeBrandPhoto(user);

    setupNavigation();
    showGreeting(user);
    const stopWellnessSession = watchHomeWellnessSession();
    if (dashboard) {
        void loadDashboard(user);
        void loadDashboardAttendance();
    }
    const stopAnnouncements = watchAnnouncementBell(user);
    if (user.role !== "visitor") initializeProgress(user);

    window.addEventListener("pagehide", (event) => {
        if (!event.persisted) {
            stopAnnouncements?.();
            stopWellnessSession?.();
        }
    });
}

try {
    await initializeHome();
} catch (error) {
    // The shared page access status handles account errors.
    console.error("Home initialization failed", error);
}
