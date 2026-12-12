import { getAttendanceStatus } from "./attendance-model.js";
import { getSessionDate } from "./date.js";

export function calculateProgress(days, today = getSessionDate()) {
    const month = today.slice(0, 7);
    const stats = {
        totalSessions: 0,
        monthSessions: 0,
        monthEligible: 0,
        currentStreak: 0,
        longestStreak: 0
    };

    // Attendance can be marked independently at each location.
    for (const { date, record } of [...days].sort((first, second) => first.date.localeCompare(second.date))) {
        const status = getAttendanceStatus(record);
        if (status === "unmarked") continue;

        const present = status === "present";
        stats.totalSessions += Number(present);
        stats.currentStreak = present ? stats.currentStreak + 1 : 0;
        stats.longestStreak = Math.max(stats.longestStreak, stats.currentStreak);
        if (date.startsWith(month)) {
            stats.monthEligible++;
            stats.monthSessions += Number(present);
        }
    }
    return stats;
}

