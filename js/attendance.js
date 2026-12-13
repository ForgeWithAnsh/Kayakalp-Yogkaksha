import { loadAttendanceDay, refreshAttendanceRoster, saveAttendanceDay } from "./attendance-data.js";
import {
    attendanceLabels,
    describeAttendance,
    getAttendanceStatus
} from "./attendance-model.js";
import { getSessionDate } from "./date.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";
import { listLocations } from "./locations.js";

const pageSize = 35;
const byId = (id) => document.getElementById(id);
const content = byId("attendance-content");
const message = byId("attendance-message");
const scope = byId("attendance-scope");
const date = byId("attendance-date");
const locationSelect = byId("attendance-location");
const refreshButton = byId("refresh-attendance");
const summary = byId("attendance-totals");
const sessionCard = byId("session-status-card");
const list = byId("attendance-members");
const empty = byId("attendance-empty");
const pagination = byId("attendance-pagination");
const previous = byId("attendance-previous");
const next = byId("attendance-next");
const search = byId("attendance-search");
const statusFilter = byId("attendance-status-filter");
const markButton = byId("mark-attendance");
const editBar = byId("attendance-edit-bar");
const draftCount = byId("attendance-draft-count");
const cancelButton = byId("cancel-attendance");
const saveButton = byId("save-attendance");
const bulkAttendance = byId("attendance-bulk");
const unmarkedOption = bulkAttendance.querySelector('[value="unmarked"]');
const maxChanges = 400;

function showMessage(text = "", isError = false) {
    message.hidden = !text;
    message.dataset.error = String(isError);
    message.textContent = text;
}

function joinedOn(timestamp) {
    if (!timestamp) return null;
    const value = typeof timestamp.toDate === "function" ? timestamp.toDate() : new Date(timestamp);
    return Number.isFinite(value.getTime()) ? getSessionDate(value) : null;
}

function makeRows({ members, records }, selectedDate, canEditPark) {
    const recordByMember = new Map(records.map((record) => [record.uid, record]));
    const rows = [];
    for (const member of members) {
        const record = recordByMember.get(member.uid);
        const firstDay = joinedOn(member.joinedAt);
        if (record || !firstDay || firstDay <= selectedDate) {
            rows.push({ member, record, editable: canEditPark(member.park || record?.park) });
        }
        recordByMember.delete(member.uid);
    }
    for (const record of recordByMember.values()) {
        const member = {
            uid: record.uid,
            fullName: record.fullName || record.memberId || "Saved member record",
            memberId: record.memberId,
            park: record.park
        };
        rows.push({ member, record, editable: canEditPark(record.park) });
    }
    return rows.sort((a, b) => a.member.fullName.localeCompare(b.member.fullName));
}

function renderSummary(rows) {
    const counts = { present: 0, absent: 0, unmarked: 0 };
    for (const { record } of rows) {
        const status = getAttendanceStatus(record);
        counts[Object.hasOwn(counts, status) ? status : "unmarked"]++;
    }

    byId("session-status-title").textContent = "Manual attendance";
    byId("session-status-message").textContent = "Unmarked members stay unmarked until staff save a result.";
    for (const [status, count] of Object.entries(counts)) {
        byId(`attendance-${status}`).textContent = count;
    }
    byId("attendance-total").textContent = rows.length;
}

function appendText(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
}

function preventDiscard(event) {
    event.preventDefault();
    event.returnValue = true;
}

function openAttendance(user) {
    const moderator = user.role === "moderator";
    const administrator = user.role === "admin";
    const parkScoped = !administrator;
    if (parkScoped && !user.park) {
        showMessage("Your account has no assigned location. Ask an administrator to assign one.", true);
        return;
    }

    const draft = new Map();
    const knownLocations = new Set();
    let rows = [];
    let page = 0;
    let requestId = 0;
    let loading = false;
    let loaded = false;
    let editing = false;
    let saving = false;
    let selectedDate = getSessionDate();
    let configuredLocations = null;
    let rosterRefreshAttempted = false;

    date.value = selectedDate;
    date.max = selectedDate;
    scope.textContent = parkScoped ? `${user.park} · daily records` : "All locations · daily records";
    byId("attendance-location-filter").hidden = parkScoped;
    content.hidden = false;

    function scopedRows() {
        const park = locationSelect.value;
        if (parkScoped || !park) return rows;
        return rows.filter(({ member, record }) => (record?.park || member.park) === park);
    }

    function unmarkedRows() {
        return scopedRows().filter(({ member, record, editable }) => (
            editable && !draft.has(member.uid) && getAttendanceStatus(record) === "unmarked"
        ));
    }

    function renderControls() {
        const canMark = loaded && scopedRows().some(({ editable }) => editable);
        content.setAttribute("aria-busy", String(loading));
        date.disabled = moderator || editing;
        locationSelect.disabled = editing;
        refreshButton.disabled = loading || editing;
        markButton.hidden = editing || !canMark;
        summary.hidden = !loaded;
        sessionCard.hidden = !loaded;
        editBar.hidden = !editing;
        cancelButton.disabled = saving;
        bulkAttendance.disabled = saving || !canMark;
        unmarkedOption.disabled = draft.size >= maxChanges || !unmarkedRows().length;
        saveButton.disabled = saving || draft.size === 0;
        saveButton.textContent = saving ? "Saving…" : "Save";
    }

    function updateDraftCount() {
        draftCount.textContent = draft.size
            ? `${draft.size} ${draft.size === 1 ? "change" : "changes"} to save`
            : "No changes";
        if (draft.size) window.addEventListener("beforeunload", preventDiscard);
        else window.removeEventListener("beforeunload", preventDiscard);
        renderControls();
    }

    function buildRowToggle(member, savedStatus, canEdit) {
        const toggle = document.createElement("button");
        toggle.className = "attendance-toggle";
        toggle.type = "button";
        toggle.setAttribute("role", "switch");
        toggle.setAttribute("aria-label", `Present for ${member.fullName}`);
        const track = appendText(toggle, "span", "", "attendance-toggle-track");
        track.setAttribute("aria-hidden", "true");

        function renderStatus() {
            const status = draft.get(member.uid) ?? savedStatus;
            toggle.dataset.status = status;
            toggle.setAttribute("aria-checked", String(status === "present"));
            toggle.setAttribute("aria-description", `Attendance status: ${attendanceLabels[status]}`);
            toggle.disabled = !canEdit || saving;
        }

        toggle.addEventListener("click", () => {
            const status = toggle.dataset.status === "present" ? "absent" : "present";
            if (status === savedStatus) draft.delete(member.uid);
            else draft.set(member.uid, status);
            renderStatus();
            updateDraftCount();
        });
        renderStatus();
        return toggle;
    }

    function buildRow({ member, record, editable }) {
        const card = document.createElement("li");
        card.className = "attendance-member-card";
        const initials = member.fullName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("");
        const avatar = appendText(card, "span", initials.toUpperCase(), "attendance-avatar");
        avatar.setAttribute("aria-hidden", "true");

        const info = card.appendChild(document.createElement("div"));
        info.className = "attendance-member-info";
        appendText(info, "strong", member.fullName);
        const details = [
            member.memberId,
            record?.park || member.park,
            describeAttendance(record)
        ];
        appendText(info, "span", details.filter(Boolean).join(" · "));

        card.append(buildRowToggle(member, getAttendanceStatus(record), editing && editable));
        return card;
    }

    function filterRows(locationRows) {
        const term = search.value.trim().toLowerCase();
        return locationRows.filter(({ member, record }) => {
            const searchable = `${member.fullName} ${member.memberId ?? ""}`.toLowerCase();
            const status = getAttendanceStatus(record);
            return searchable.includes(term) && (!statusFilter.value || statusFilter.value === status);
        });
    }

    function renderRows() {
        const locationRows = scopedRows();
        const filtered = filterRows(locationRows);
        const pageCount = Math.ceil(filtered.length / pageSize);
        page = Math.max(0, Math.min(page, pageCount - 1));
        const start = page * pageSize;
        list.replaceChildren(...filtered.slice(start, start + pageSize).map(buildRow));
        empty.hidden = !loaded || filtered.length > 0;
        empty.textContent = locationRows.length
            ? "No members match your filters."
            : "No attendance roster or records were found for this date and location.";
        pagination.hidden = pageCount <= 1;
        previous.disabled = page === 0;
        next.disabled = page >= pageCount - 1;
        byId("attendance-page-number").textContent = `Page ${page + 1} of ${pageCount}`;
    }

    function updateLocations({ members, records }) {
        if (parkScoped) return;
        const selected = locationSelect.value;
        for (const { park } of [...members, ...records]) {
            if (park) knownLocations.add(park);
        }
        const options = configuredLocations ?? [...knownLocations].sort((a, b) => a.localeCompare(b));
        locationSelect.replaceChildren(new Option("All Locations", ""), ...options.map((park) => new Option(park, park)));
        locationSelect.value = selected;
    }

    async function refresh(successMessage, allowAutomaticRetry = true) {
        const today = getSessionDate();
        date.max = today;
        if (moderator || !date.value || date.value > today) date.value = today;
        selectedDate = date.value;
        const ticket = ++requestId;
        loading = true;
        loaded = false;
        rows = [];
        page = 0;
        showMessage("Loading attendance…");
        renderControls();
        renderRows();
        try {
            let [data, locations] = await Promise.all([
                loadAttendanceDay({ date: selectedDate, park: parkScoped ? user.park : null }),
                parkScoped ? Promise.resolve([]) : listLocations().catch(() => null)
            ]);
            if (ticket !== requestId) return;
            if (!data.members.length && !rosterRefreshAttempted) {
                rosterRefreshAttempted = true;
                try {
                    await refreshAttendanceRoster();
                    if (ticket !== requestId) return;
                    data = await loadAttendanceDay({ date: selectedDate, park: parkScoped ? user.park : null });
                } catch (rosterError) {
                    console.warn("Could not refresh the attendance roster; showing available records", rosterError);
                }
            }
            if (ticket !== requestId) return;
            const canEditPark = (park) => administrator || (Boolean(user.park) && park === user.park);
            rows = makeRows(data, selectedDate, canEditPark);
            configuredLocations = locations;
            updateLocations(data);
            renderSummary(scopedRows());
            loaded = true;
            showMessage(successMessage);
        } catch (error) {
            if (ticket !== requestId) return;
            console.error("Could not load attendance", error);
            const denied = error.code === "permission-denied";
            const unavailable = error.code === "unavailable" || error.code === "deadline-exceeded";
            if (unavailable && allowAutomaticRetry) {
                showMessage("Connection interrupted. Retrying attendance…");
                window.setTimeout(() => {
                    if (ticket === requestId) void refresh(successMessage, false);
                }, 1200);
            } else {
                showMessage(denied
                    ? "Your role or assigned park does not have access to these attendance records."
                    : `Could not load attendance${error.code ? ` (${error.code})` : ""}. Select Refresh to try again.`, true);
            }
        } finally {
            if (ticket === requestId) {
                loading = false;
                renderControls();
                renderRows();
            }
        }
    }

    function finishEditing() {
        editing = false;
        draft.clear();
        updateDraftCount();
        renderRows();
    }

    markButton.addEventListener("click", () => {
        editing = true;
        const defaults = filterRows(scopedRows()).filter(({ record, editable }) => (
            editable && getAttendanceStatus(record) !== "absent"
        ));
        if (defaults.length <= maxChanges) {
            for (const { member } of defaults) draft.set(member.uid, "absent");
        }
        updateDraftCount();
        if (defaults.length > maxChanges) {
            draftCount.textContent = `Over ${maxChanges} rows match. Cancel and narrow the filters before choosing Mark attendance again.`;
        }
        renderRows();
        list.querySelector(".attendance-toggle")?.focus();
    });

    cancelButton.addEventListener("click", () => {
        if (draft.size && !window.confirm("Discard your unsaved attendance changes?")) return;
        finishEditing();
        markButton.focus();
    });

    bulkAttendance.addEventListener("change", () => {
        const choice = bulkAttendance.value;
        bulkAttendance.value = "";
        if (!choice) return;

        const unmarkedOnly = choice === "unmarked";
        const status = unmarkedOnly ? "absent" : choice;
        const candidates = unmarkedOnly ? unmarkedRows() : scopedRows().filter(({ editable }) => editable);
        const changes = candidates.filter(({ record }) => getAttendanceStatus(record) !== status);
        if (!unmarkedOnly && changes.length > maxChanges) {
            const limit = `This action would change more than ${maxChanges} records. Choose a smaller location or mark members individually in batches.`;
            if (editing) draftCount.textContent = limit;
            else showMessage(limit, true);
            return;
        }

        const selection = unmarkedOnly ? changes.slice(0, maxChanges - draft.size) : changes;
        const area = moderator ? user.park : (locationSelect.value || "all locations");
        const group = unmarkedOnly ? "unmarked members" : "all editable members";
        const replacement = !unmarkedOnly && draft.size ? " This replaces your current draft." : "";
        if (!selection.length && !replacement) {
            if (editing) draftCount.textContent = "No attendance changes needed.";
            else showMessage("No attendance changes needed.");
            return;
        }
        if (!window.confirm(`Mark ${group} ${attendanceLabels[status]} for ${area} on ${selectedDate} (${selection.length} to save)? This includes rows outside your filters.${replacement}`)) return;
        editing = true;
        showMessage();
        if (!unmarkedOnly) draft.clear();
        for (const { member } of selection) draft.set(member.uid, status);
        updateDraftCount();
        if (selection.length < changes.length) draftCount.textContent += ". Save this batch before marking more.";
        renderRows();
    });

    saveButton.addEventListener("click", async () => {
        if (saving || draft.size === 0) return;
        if (draft.size > maxChanges) {
            draftCount.textContent = `Save up to ${maxChanges} changes at a time.`;
            return;
        }
        const changes = rows.filter(({ member }) => draft.has(member.uid)).map(({ member, record }) => {
            const timestamp = record?.manualUpdatedAt;
            return {
                uid: member.uid,
                status: draft.get(member.uid),
                source: "offline",
                revision: timestamp ? `${timestamp.seconds}:${timestamp.nanoseconds}` : null
            };
        });
        saving = true;
        renderControls();
        renderRows();
        try {
            const { count } = await saveAttendanceDay({ date: selectedDate, changes });
            finishEditing();
            await refresh(`Saved attendance for ${count} ${count === 1 ? "member" : "members"}.`);
        } catch (error) {
            const conflict = error.code === "functions/aborted";
            const rejected = ["functions/failed-precondition", "functions/permission-denied"].includes(error.code);
            draftCount.textContent = conflict || rejected ? error.message : "Could not save attendance. Try again.";
            if (conflict || rejected) draftCount.textContent += " Cancel to discard this draft and refresh.";
        } finally {
            saving = false;
            renderControls();
            renderRows();
        }
    });

    date.addEventListener("change", () => refresh());
    locationSelect.addEventListener("change", () => {
        page = 0;
        renderSummary(scopedRows());
        renderControls();
        renderRows();
    });
    refreshButton.addEventListener("click", () => refresh());
    search.addEventListener("input", () => { page = 0; renderRows(); });
    statusFilter.addEventListener("change", () => { page = 0; renderRows(); });
    previous.addEventListener("click", () => { page -= 1; renderRows(); });
    next.addEventListener("click", () => { page += 1; renderRows(); });

    return refresh();
}

try {
    const user = await checkSession();
    if (user && await roleHasPermission(user.role, "manageAttendance")) await openAttendance(user);
    else showMessage("Attendance management is not enabled for your role.", true);
} catch {
    showMessage("Could not verify your access. Reload the page to try again.", true);
}
