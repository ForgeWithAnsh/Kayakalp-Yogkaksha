export const attendanceLabels = Object.freeze({
    present: "Present",
    absent: "Absent",
    unmarked: "Unmarked"
});

const attendanceSources = {
    offline: "Physical attendance",
    manual: "Manual correction"
};

function recordedStatus(status) {
    // Older records used a separate result for members who attended briefly.
    if (status === "short") return "present";
    return status === "present" || status === "absent" ? status : null;
}

export function getAttendanceStatus(record) {
    return recordedStatus(record?.manualStatus)
        ?? (record?.manual === true ? recordedStatus(record.status) : null)
        ?? recordedStatus(record?.verifiedStatus)
        ?? recordedStatus(record?.status)
        ?? "unmarked";
}

export function describeAttendance(record) {
    const legacyManual = record?.manual === true ? (record.source === "offline" ? "offline" : "manual") : null;
    const source = record?.manualSource || legacyManual || record?.source;
    return Object.hasOwn(attendanceSources, source) ? attendanceSources[source] : "";
}

