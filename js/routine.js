import { doc, getDoc, runTransaction } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";

const defaultCategories = [
    {
        id: "mwf", label: "MWF", groups: [
            { name: "Warm-up and dynamic yoga", startTime: "", endTime: "", asanas: ["Sukshma Vyayam", "Surya Namaskar", "Hanuman Dand"] },
            { name: "Standing Asanas", startTime: "", endTime: "", asanas: ["Tadasana", "Vrikshasana", "Trikonasana"] },
            { name: "Sitting Asanas", startTime: "", endTime: "", asanas: ["Vajrasana", "Padmasana", "Paschimottanasana"] },
            { name: "Prone and supine asanas", startTime: "", endTime: "", asanas: ["Bhujangasana", "Shalabhasana", "Shavasana"] },
            { name: "Pranayama", startTime: "", endTime: "", asanas: ["Kapalbhati", "Anulom Vilom", "Bhramari"] },
            { name: "Meditation and relaxation", startTime: "", endTime: "", asanas: ["Om Chanting", "Meditation"] }
        ]
    },
    { id: "tts", label: "TTS", groups: [] },
    { id: "sat", label: "Sat", groups: [] }
];
const maxSchedules = 7;
const maxGroups = 20;
const maxAsanas = 40;
const clone = (value) => structuredClone(value);
const byId = (id) => document.getElementById(id);

const user = await checkSession().catch(() => null);
if (user) void initializeRoutine(user);

function scheduleId() {
    return `schedule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeGroup(group = {}) {
    return {
        name: typeof group.name === "string" ? group.name : "",
        startTime: typeof group.startTime === "string" ? group.startTime : "",
        endTime: typeof group.endTime === "string" ? group.endTime : "",
        asanas: Array.isArray(group.asanas)
            ? group.asanas.filter((asana) => typeof asana === "string").slice(0, maxAsanas)
            : []
    };
}

function migrateLegacyCategory(id, saved) {
    const items = Array.isArray(saved?.items) ? saved.items : [];
    const groups = [];
    for (const item of items) {
        const name = typeof item?.group === "string" && item.group.trim() ? item.group.trim() : "Exercises";
        let group = groups.at(-1);
        if (!group || group.name !== name) {
            group = { name, startTime: "", endTime: "", asanas: [] };
            groups.push(group);
        }
        if (typeof item?.name === "string" && item.name.trim()) group.asanas.push(item.name.trim());
    }
    const label = id === "sunday" ? "Sat" : (typeof saved?.label === "string" ? saved.label : id.toUpperCase());
    return { id, label, groups: groups.slice(0, maxGroups).map(normalizeGroup) };
}

function normalizeSchedule(snapshot) {
    if (!snapshot.exists()) return clone(defaultCategories);
    const saved = snapshot.data()?.categories;
    if (Array.isArray(saved)) {
        return saved.slice(0, maxSchedules).map((category) => ({
            id: typeof category?.id === "string" ? category.id : scheduleId(),
            label: typeof category?.label === "string" ? category.label : "Schedule",
            groups: Array.isArray(category?.groups) ? category.groups.slice(0, maxGroups).map(normalizeGroup) : []
        }));
    }
    if (saved && typeof saved === "object") {
        const legacyOrder = ["mwf", "tts", "sunday", "sat"];
        return Object.entries(saved)
            .sort(([first], [second]) => {
                const firstIndex = legacyOrder.indexOf(first);
                const secondIndex = legacyOrder.indexOf(second);
                return (firstIndex < 0 ? Infinity : firstIndex) - (secondIndex < 0 ? Infinity : secondIndex)
                    || first.localeCompare(second);
            })
            .slice(0, maxSchedules)
            .map(([id, category]) => migrateLegacyCategory(id, category));
    }
    return clone(defaultCategories);
}

function durationMinutes(start, end) {
    if (!start || !end) return null;
    const [startHour, startMinute] = start.split(":").map(Number);
    const [endHour, endMinute] = end.split(":").map(Number);
    const duration = endHour * 60 + endMinute - (startHour * 60 + startMinute);
    return duration > 0 ? duration : null;
}

function formatDuration(minutes) {
    if (!Number.isInteger(minutes)) return "Time not set";
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return [hours ? `${hours} hr${hours === 1 ? "" : "s"}` : "", remainder ? `${remainder} min` : ""]
        .filter(Boolean).join(" ") || "0 min";
}

function enableReordering(container, itemSelector, itemName) {
    const status = byId("routineReorderStatus");
    let drag = null;
    let frame = 0;

    function items() {
        return Array.from(container.children).filter((item) => item.matches(itemSelector));
    }

    function handleItem(target) {
        const handle = target.closest(".routine-drag-handle");
        const item = handle?.closest(itemSelector);
        return item?.parentElement === container && item.querySelector(".routine-drag-handle") === handle
            ? { item, handle } : null;
    }

    function announce(item) {
        status.textContent = `${itemName} moved to position ${items().indexOf(item) + 1} of ${items().length}.`;
    }

    function moveAtPointer() {
        if (!drag) return;
        const { item, y } = drag;
        const before = items().find((other) => {
            if (other === item) return false;
            const rect = other.getBoundingClientRect();
            return y < rect.top + rect.height / 2;
        }) ?? null;
        if (item.nextElementSibling !== before) {
            container.insertBefore(item, before);
            announce(item);
        }
    }

    function scrollWhileDragging() {
        if (!drag) return;
        const edge = 64;
        const speed = drag.y < edge ? -Math.ceil((edge - drag.y) / 5)
            : drag.y > window.innerHeight - edge ? Math.ceil((drag.y - window.innerHeight + edge) / 5) : 0;
        if (speed) {
            window.scrollBy(0, speed);
            moveAtPointer();
        }
        frame = requestAnimationFrame(scrollWhileDragging);
    }

    function finish(cancelled = false) {
        if (!drag) return;
        const { item, handle, pointerId, originalNext } = drag;
        drag = null;
        cancelAnimationFrame(frame);
        item.classList.remove("is-dragging");
        if (cancelled) {
            container.insertBefore(item, originalNext?.parentElement === container ? originalNext : null);
            status.textContent = "Reordering cancelled.";
        } else announce(item);
        if (container.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId);
        handle.focus({ preventScroll: true });
    }

    container.addEventListener("pointerdown", (event) => {
        const match = handleItem(event.target);
        if (!match || drag || !event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        const { item, handle } = match;
        handle.focus({ preventScroll: true });
        drag = { item, handle, pointerId: event.pointerId, y: event.clientY, originalNext: item.nextElementSibling };
        item.classList.add("is-dragging");
        container.setPointerCapture(event.pointerId);
        frame = requestAnimationFrame(scrollWhileDragging);
    });
    container.addEventListener("pointermove", (event) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        drag.y = event.clientY;
        moveAtPointer();
    });
    container.addEventListener("pointerup", (event) => {
        if (drag?.pointerId === event.pointerId) finish();
    });
    container.addEventListener("pointercancel", (event) => {
        if (drag?.pointerId === event.pointerId) finish(true);
    });
    container.addEventListener("lostpointercapture", (event) => {
        if (drag?.pointerId === event.pointerId) finish(true);
    });
    container.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && drag) {
            event.preventDefault();
            finish(true);
            return;
        }
        const match = handleItem(event.target);
        if (!match || drag || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const ordered = items();
        const index = ordered.indexOf(match.item);
        const destination = event.key === "Home" ? 0 : event.key === "End" ? ordered.length - 1
            : index + (event.key === "ArrowUp" ? -1 : 1);
        if (destination < 0 || destination >= ordered.length || destination === index) return;
        container.insertBefore(match.item, destination > index ? ordered[destination].nextElementSibling : ordered[destination]);
        match.handle.focus({ preventScroll: true });
        match.handle.scrollIntoView({ block: "nearest" });
        announce(match.item);
    });
}

async function initializeRoutine(user) {
    const reference = doc(db, "routines", "daily");
    const list = byId("routineList");
    const status = byId("routineStatus");
    const nav = byId("routineCategories");
    const edit = byId("editRoutine");
    const addSchedule = byId("addRoutineCategory");
    const form = byId("routineForm");
    const nameInput = byId("routineCategoryName");
    const sections = byId("routineEditorSections");
    const sectionTemplate = byId("routineSectionTemplate");
    const asanaTemplate = byId("routineAsanaTemplate");
    const addSection = byId("addRoutineSection");
    const removeCategory = byId("removeRoutineCategory");
    const cancel = byId("cancelRoutine");
    const formStatus = byId("routineFormStatus");
    const canManage = user.role === "admin" || await roleHasPermission(user.role, "manageRoutine").catch(() => false);

    let categories = clone(defaultCategories);
    let baseline = null;
    let activeId = categories[0].id;
    let editing = false;
    let saving = false;
    enableReordering(sections, ".routine-edit-section", "Category");

    function activeCategory() {
        return categories.find((category) => category.id === activeId) ?? categories[0];
    }

    function renderView() {
        nav.replaceChildren(...categories.map((category) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "routine-category";
            button.textContent = category.label;
            button.setAttribute("aria-pressed", String(category.id === activeId));
            button.addEventListener("click", () => {
                if (editing && !window.confirm("Discard unsaved routine edits?")) return;
                editing = false;
                if (baseline) categories = clone(baseline);
                activeId = categories.some((item) => item.id === category.id) ? category.id : categories[0].id;
                form.hidden = true;
                addSchedule.hidden = !canManage;
                render();
            });
            return button;
        }));

        const category = activeCategory();
        list.replaceChildren(...category.groups.map((group) => {
            const card = document.createElement("section");
            card.className = "routine-card routine-group-card";
            const heading = document.createElement("h2");
            heading.textContent = group.name;
            const times = document.createElement("p");
            times.className = "routine-group-time";
            const duration = durationMinutes(group.startTime, group.endTime);
            times.textContent = duration === null
                ? "Time not set"
                : `${group.startTime}–${group.endTime} · ${formatDuration(duration)}`;
            const asanas = document.createElement("ul");
            asanas.className = "routine-asana-list";
            for (const asana of group.asanas) {
                const row = document.createElement("li");
                row.textContent = asana;
                asanas.append(row);
            }
            card.append(heading, times, asanas);
            return card;
        }));
        status.textContent = category.groups.length ? "" : "No routine categories have been added for this schedule.";
        edit.hidden = !canManage || editing;
        addSchedule.hidden = !canManage || editing || categories.length >= maxSchedules;
    }

    function appendAsana(container, value = "") {
        const row = asanaTemplate.content.firstElementChild.cloneNode(true);
        const input = row.querySelector("input");
        input.value = value;
        row.querySelector(".remove-routine-asana").addEventListener("click", () => row.remove());
        container.append(row);
    }

    function appendSection(group = {}) {
        const section = sectionTemplate.content.firstElementChild.cloneNode(true);
        section.querySelector('[name="groupName"]').value = group.name ?? "";
        section.querySelector('[name="startTime"]').value = group.startTime ?? "";
        section.querySelector('[name="endTime"]').value = group.endTime ?? "";
        const asanaList = section.querySelector(".routine-edit-asanas");
        enableReordering(asanaList, ".routine-edit-asana", "Asana");
        const durationLabel = section.querySelector(".routine-duration");
        const updateDuration = () => {
            const start = section.querySelector('[name="startTime"]').value;
            const end = section.querySelector('[name="endTime"]').value;
            const duration = durationMinutes(start, end);
            durationLabel.textContent = !start && !end
                ? "Duration will be calculated from the times you enter."
                : duration === null ? "End time must be later than start time." : `Duration: ${formatDuration(duration)}`;
        };
        for (const asana of group.asanas ?? []) appendAsana(asanaList, asana);
        section.querySelector('[name="startTime"]').addEventListener("input", updateDuration);
        section.querySelector('[name="endTime"]').addEventListener("input", updateDuration);
        section.querySelector(".add-routine-asana").addEventListener("click", () => appendAsana(asanaList));
        section.querySelector(".remove-routine-section").addEventListener("click", () => section.remove());
        updateDuration();
        sections.append(section);
    }

    function openEditor() {
        const category = activeCategory();
        editing = true;
        nameInput.value = category.label;
        sections.replaceChildren();
        category.groups.forEach(appendSection);
        formStatus.textContent = "";
        form.hidden = false;
        renderView();
        form.hidden = false;
        edit.hidden = true;
        addSchedule.hidden = true;
        nameInput.focus();
    }

    function addNewSchedule() {
        if (!canManage || categories.length >= maxSchedules) return;
        const category = { id: scheduleId(), label: "New schedule", groups: [] };
        categories.push(category);
        activeId = category.id;
        openEditor();
    }

    function readEditor() {
        const category = {
            id: activeId,
            label: nameInput.value.trim(),
            groups: Array.from(sections.querySelectorAll(".routine-edit-section"), (section) => ({
                name: section.querySelector('[name="groupName"]').value.trim(),
                startTime: section.querySelector('[name="startTime"]').value,
                endTime: section.querySelector('[name="endTime"]').value,
                asanas: Array.from(section.querySelectorAll(".routine-edit-asana input"), (input) => input.value.trim()).filter(Boolean)
            }))
        };
        return category;
    }

    async function saveRoutine(event) {
        event.preventDefault();
        if (!canManage || saving) return;
        const updatedCategory = readEditor();
        if (!updatedCategory.label || updatedCategory.groups.length > maxGroups
            || updatedCategory.groups.some((group) => !group.name || (group.startTime && !group.endTime)
                || (!group.startTime && group.endTime)
                || (group.startTime && durationMinutes(group.startTime, group.endTime) === null)
                || group.asanas.length > maxAsanas)) {
            formStatus.textContent = "Add a schedule name and valid main categories. Set both times, with the end after the start.";
            return;
        }
        if (updatedCategory.groups.reduce((total, group) => total + group.asanas.length, 0) > maxAsanas) {
            formStatus.textContent = `A schedule can contain up to ${maxAsanas} asanas.`;
            return;
        }
        saving = true;
        byId("saveRoutine").disabled = true;
        formStatus.textContent = "Saving routine…";
        const updated = categories.map((category) => category.id === activeId ? updatedCategory : category);
        try {
            await runTransaction(db, async (transaction) => {
                const latest = normalizeSchedule(await transaction.get(reference));
                if (JSON.stringify(latest) !== JSON.stringify(baseline)) {
                    const error = new Error("The routine changed while you were editing.");
                    error.code = "routine/conflict";
                    throw error;
                }
                transaction.set(reference, { categories: updated });
            });
            categories = updated;
            baseline = clone(updated);
            editing = false;
            form.hidden = true;
            render();
            status.textContent = "Routine saved.";
        } catch (error) {
            formStatus.textContent = error.code === "routine/conflict"
                ? "The routine changed elsewhere. Cancel and reopen this editor to load the latest version."
                : error.message || "Could not save the routine. Please try again.";
        } finally {
            saving = false;
            byId("saveRoutine").disabled = false;
        }
    }

    function removeActiveSchedule() {
        if (categories.length <= 1 || !window.confirm(`Remove the ${activeCategory().label} schedule?`)) return;
        categories = categories.filter((category) => category.id !== activeId);
        activeId = categories[0].id;
        openEditor();
        formStatus.textContent = "Schedule removal will be saved with the changes below.";
    }

    function render() {
        renderView();
        removeCategory.hidden = !canManage || categories.length <= 1;
    }

    async function loadRoutine() {
        status.textContent = "Loading the routine…";
        edit.hidden = true;
        addSchedule.hidden = true;
        try {
            baseline = normalizeSchedule(await getDoc(reference));
            categories = clone(baseline);
            activeId = categories[0]?.id ?? defaultCategories[0].id;
            render();
        } catch (error) {
            console.error("Could not load the routine", error);
            status.textContent = "Could not load the routine. Reload the page to try again.";
        }
    }

    edit.addEventListener("click", openEditor);
    addSchedule.addEventListener("click", addNewSchedule);
    addSection.addEventListener("click", () => {
        if (sections.childElementCount >= maxGroups) return;
        appendSection();
        sections.lastElementChild.querySelector('[name="groupName"]').focus();
    });
    removeCategory.addEventListener("click", removeActiveSchedule);
    byId("cancelRoutine").addEventListener("click", () => {
        if (saving) return;
        categories = clone(baseline);
        activeId = categories.some((category) => category.id === activeId) ? activeId : categories[0].id;
        editing = false;
        form.hidden = true;
        render();
    });
    form.addEventListener("submit", saveRoutine);
    void loadRoutine();
}
