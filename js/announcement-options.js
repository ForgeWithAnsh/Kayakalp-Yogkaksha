export const announcementTemplates = [
    ["Tomorrow’s schedule", "Time: \nLocation: \nInstructor: "],
    ["Special event or workshop", "Date and time: \nLocation: \nHow to join: "],
    ["Class time or venue change", "Session affected: \nNew time or venue: \nEffective from: "],
    ["Class cancelled", "Session cancelled: \nClasses resume: "],
    ["What to bring", "Session: \nPlease bring: "]
];

export const announcementReactions = {
    got_it: "Got it",
    thanks: "Thanks",
    helpful: "Helpful",
    excited: "Excited",
    unclear: "Unclear",
    concerned: "Concerned"
};

export function canEditAnnouncement(announcement, uid, now = Date.now()) {
    const created = announcement.createdAt?.toDate?.()?.getTime();
    return announcement.createdBy === uid && Number.isFinite(created) && now < created + 86400000;
}

export function isPinned(announcement, now = Date.now()) {
    return announcement.pinnedUntil?.toDate?.()?.getTime() > now;
}

export function sortAnnouncements(announcements, now = Date.now()) {
    return [...announcements].sort((first, second) => (
        Number(isPinned(second, now)) - Number(isPinned(first, now)) ||
        (second.createdAt?.toDate?.()?.getTime() ?? 0) - (first.createdAt?.toDate?.()?.getTime() ?? 0)
    ));
}

export function getUnreadPriority(announcements, readIds) {
    const unread = announcements.filter(({ id }) => !readIds.has(id));
    return unread.some(({ important }) => important) ? "important" : unread.length ? "normal" : "";
}
