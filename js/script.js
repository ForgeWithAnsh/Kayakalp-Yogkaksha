import { renderProfilePhoto } from "./profile-photo.js";
import {
    canAccessDashboard,
    canManageAttendance,
    checkSession,
    isAdmin
} from "./session.js";
import {
    getApprovedMemberCount,
    getPendingRequestCount
} from "./firebase.js";
import { getSessionDate, getSessionHour, SESSION_TIME_ZONE } from "./date.js";
import { getMonthlyClassStats, getRecordedAttendanceCounts } from "./app-data.js";
import { initializeProgress } from "./progress.js";
import { announcementViewerKey, subscribeToAnnouncementReads, subscribeToAnnouncements } from "./announcement-data.js";
import { getUnreadPriority } from "./announcement-options.js";

const byId = (id) => document.getElementById(id);
const adminDashboard = byId("adminDashboard");
const dayFormatter = new Intl.DateTimeFormat("en-IN", {
    timeZone: SESSION_TIME_ZONE, weekday: "long", day: "numeric", month: "long"
});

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

async function loadDashboard(isAdministrator) {
    const requests = [getApprovedMemberCount()];
    if (isAdministrator) requests.push(getPendingRequestCount());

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
    byId("pendingRequestsCard").hidden = !administrator;
    byId("attendanceButton").hidden = !canManageAttendance();
    byId("homeAttendanceCard").hidden = !canManageAttendance();
    byId("allMembersButton").hidden = !dashboard;
    document.querySelector(".home-account-name").textContent = user.fullName || "My profile";
    byId("profileCard").dataset.profileRole = user.role || "member";
    byId("homeProgressLink").hidden = user.role === "visitor";
    renderProfilePhoto(byId("homeProfileInitial"), user.fullName, user.photoDataUrl);

    setupNavigation();
    showGreeting(user);
    if (dashboard) {
        void loadDashboard(administrator);
        void loadDashboardAttendance();
    }
    const stopAnnouncements = watchAnnouncementBell(user);
    if (user.role !== "visitor") initializeProgress(user);

    window.addEventListener("pagehide", (event) => {
        if (!event.persisted) {
            stopAnnouncements?.();
        }
    });
}

try {
    await initializeHome();
} catch (error) {
    // The shared page access status handles account errors.
    console.error("Home initialization failed", error);
}
