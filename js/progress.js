import { displayLocale } from "./language-locale.js";
import { getPersonalAttendance } from "./app-data.js";
import { attendanceLabels, describeAttendance, getAttendanceStatus } from "./attendance-model.js";
import { getSessionDate } from "./date.js";
import { getMemberAttendance } from "./firebase.js";
import { calculateProgress } from "./statistics.js";
import { getAttendanceVisibility, watchAttendanceVisibility } from "./attendance-visibility.js";

const historyPageSize = 8;
const displayDate = new Intl.DateTimeFormat(displayLocale, { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const byId = (id) => document.getElementById(id);
const formatDays = (days) => days + (days === 1 ? " day" : " days");

export function initializeProgress(user) {
    const section = byId("progress");
    const details = byId("progressDetails");
    const message = byId("progressStatus");
    const retry = byId("retryProgress");
    const history = byId("attendanceHistory");
    const more = byId("moreAttendance");
    let dates = [];
    let renderedDates = 0;
    let visibility = "all";
    let loadVersion = 0;

    function clearAttendanceDetails() {
        dates = [];
        renderedDates = 0;
        history.replaceChildren();
        byId("progressAchievements").replaceChildren();
        for (const id of ["homeProgressStreak", "monthlyAttendance", "lifetimeSessions", "longestStreak"]) {
            byId(id).textContent = "";
        }
        byId("attendanceHistoryStatus").hidden = true;
        more.hidden = true;
    }

    function applyVisibility(value) {
        visibility = value;
        clearAttendanceDetails();
        if (value === "none") {
            byId("homeProgressLink").hidden = true;
            section.hidden = true;
            return;
        }
        byId("homeProgressLink").hidden = false;
        section.hidden = false;
        for (const id of ["progressStreakMetric", "monthlyProgressCard", "lifetimeProgressCard",
            "attendanceHistoryCard", "progressAchievementsCard"]) {
            byId(id).hidden = value === "today";
        }
        details.hidden = true;
    }

    function showNextDates() {
        const rows = dates.slice(renderedDates, renderedDates + historyPageSize).map(buildHistoryRow);
        history.append(...rows);
        renderedDates += rows.length;
        if (more === document.activeElement && rows.length) {
            rows[0].tabIndex = -1;
            rows[0].focus();
        }
        more.hidden = renderedDates >= dates.length;
    }

    async function load(currentVisibility = null) {
        const request = ++loadVersion;
        retry.hidden = true;
        message.hidden = false;
        message.textContent = "Loading your progress…";
        try {
            const nextVisibility = currentVisibility || await getAttendanceVisibility(user.role).catch(() => "none");
            if (request !== loadVersion) return;
            applyVisibility(nextVisibility);
            if (visibility === "none") {
                return;
            }
            const today = getSessionDate();
            if (visibility === "today") {
                const todayRecord = await getMemberAttendance(user.uid, today);
                if (request !== loadVersion) return;
                const status = getAttendanceStatus(todayRecord);
                const attendance = byId("homeProgressAttendance");
                attendance.textContent = status === "unmarked" ? "Not marked" : attendanceLabels[status];
                attendance.dataset.status = status;
                details.hidden = false;
                message.hidden = true;
                return;
            }
            const days = await getPersonalAttendance(user, today);
            if (request !== loadVersion) return;
            const stats = calculateProgress(days, today);
            const todayEntry = days.find(({ date }) => date === today);
            const todayRecord = todayEntry ? todayEntry.record : await getMemberAttendance(user.uid, today);
            if (request !== loadVersion) return;
            const status = getAttendanceStatus(todayRecord);
            const attendance = byId("homeProgressAttendance");
            attendance.textContent = status === "unmarked" ? "Not marked" : attendanceLabels[status];
            attendance.dataset.status = status;

            const values = {
                homeProgressStreak: formatDays(stats.currentStreak),
                monthlyAttendance: stats.monthEligible ? stats.monthSessions + " / " + stats.monthEligible : "Not marked",
                lifetimeSessions: stats.totalSessions,
                longestStreak: formatDays(stats.longestStreak)
            };
            for (const [id, value] of Object.entries(values)) byId(id).textContent = value;

            dates = days.sort((first, second) => second.date.localeCompare(first.date));
            byId("attendanceHistoryStatus").hidden = dates.length > 0;
            showNextDates();
            renderAchievements(stats);

            details.hidden = false;
            message.hidden = true;
            if (location.hash === "#progress") section.scrollIntoView();
        } catch {
            if (request !== loadVersion) return;
            message.textContent = "Couldn’t load your progress.";
            retry.hidden = false;
        }
    }

    section.hidden = true;
    more.addEventListener("click", showNextDates);
    retry.addEventListener("click", load);
    const stopVisibility = watchAttendanceVisibility(user.role, (nextVisibility) => {
        void load(nextVisibility);
    }, () => {
        loadVersion++;
        applyVisibility("none");
    });
    window.addEventListener("pagehide", (event) => {
        if (!event.persisted) stopVisibility();
    }, { once: true });
}

function buildHistoryRow({ date, record }) {
    const item = document.createElement("li");
    const description = document.createElement("div");
    const time = document.createElement("time");
    time.dateTime = date;
    time.textContent = displayDate.format(new Date(date + "T00:00:00+05:30"));
    description.append(time);

    const source = describeAttendance(record);
    if (source) {
        const label = document.createElement("span");
        label.className = "progress-history-source";
        label.textContent = source;
        description.append(label);
    }

    const status = getAttendanceStatus(record);
    const badge = document.createElement("span");
    badge.className = "progress-badge";
    badge.dataset.status = status;
    badge.textContent = attendanceLabels[status];
    item.append(description, badge);
    return item;
}

function renderAchievements(stats) {
    const targets = [
        ["First session", stats.totalSessions >= 1],
        ["7-day streak", stats.longestStreak >= 7],
        ["30-day streak", stats.longestStreak >= 30]
    ];
    byId("progressAchievements").replaceChildren(...targets.map(([name, earned]) => {
        const item = document.createElement("li");
        const badge = document.createElement("span");
        badge.className = "progress-badge";
        badge.dataset.status = earned ? "present" : "unmarked";
        badge.textContent = earned ? "Earned" : "Locked";
        item.append(name, badge);
        return item;
    }));
}
