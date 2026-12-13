import { doc, getDoc, runTransaction } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";

const categoryDefaults = {
    mwf: { label: "MWF", items: [
        ["Warm-up & Dynamic Yoga", ["Sukshma Vyayam", "Surya Namaskar", "Hanuman Dand"]],
        ["Standing Asanas", ["Tadasana", "Vrikshasana", "Trikonasana"]],
        ["Sitting Asanas", ["Vajrasana", "Padmasana", "Paschimottanasana"]],
        ["Prone & Supine Asanas", ["Bhujangasana", "Shalabhasana", "Shavasana"]],
        ["Pranayama", ["Kapalbhati", "Anulom Vilom", "Bhramari"]],
        ["Meditation & Relaxation", ["Om Chanting", "Meditation"]]
    ].flatMap(([group, names]) => names.map((name) => ({ name, group, instructions: "" }))) },
    tts: { label: "TTS", items: [] },
    sunday: { label: "Sunday", items: [] }
};
const categoryIds = Object.keys(categoryDefaults);
const fields = ["name", "group", "instructions"];
const itemLimit = 40;
const cloneDefaults = () => structuredClone(categoryDefaults);

const user = await checkSession().catch(() => null);
if (user) initializeRoutine(user);

function normalizeCategories(snapshot) {
    if (!snapshot.exists()) return cloneDefaults();
    const data = snapshot.data();
    if (data.categories && typeof data.categories === "object") {
        return Object.fromEntries(categoryIds.map((id) => {
            const saved = data.categories[id] ?? categoryDefaults[id];
            if (typeof saved.label !== "string" || !Array.isArray(saved.items) || saved.items.length > itemLimit) {
                throw new Error("Invalid routine category.");
            }
            const items = saved.items.map((item) => {
                if (typeof item?.name !== "string" || !item.name.trim()) throw new Error("Invalid routine exercise.");
                return Object.fromEntries(fields.map((field) => [field, typeof item[field] === "string" ? item[field] : ""]));
            });
            return [id, { label: saved.label, items }];
        }));
    }
    const defaults = cloneDefaults();
    if (Array.isArray(data.items)) defaults.mwf.items = data.items.map((item) => ({
        name: item.name, group: item.group || "", instructions: item.instructions || ""
    }));
    return defaults;
}

async function initializeRoutine(user) {
    const reference = doc(db, "routines", "daily");
    const list = document.getElementById("routineList");
    const status = document.getElementById("routineStatus");
    const groupTemplate = document.getElementById("routineGroupTemplate");
    const itemTemplate = document.getElementById("routineItemTemplate");
    const categoryNav = document.getElementById("routineCategories");
    const categoryName = document.getElementById("routineCategoryName");
    const form = document.getElementById("routineForm");
    const editorFields = document.getElementById("routineEditorFields");
    const editorItems = document.getElementById("routineEditorItems");
    const editorTemplate = document.getElementById("routineEditorTemplate");
    const edit = document.getElementById("editRoutine");
    const add = document.getElementById("addRoutineItem");
    const cancel = document.getElementById("cancelRoutine");
    const formStatus = document.getElementById("routineFormStatus");
    const canManage = await roleHasPermission(user.role, "manageRoutine").catch(() => false);
    let baseline = null;
    let categories = cloneDefaults();
    let activeCategory = "mwf";
    let saving = false;

    function renderCategories() {
        categoryNav.replaceChildren(...categoryIds.map((id) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "routine-category";
            button.textContent = categories[id].label;
            button.setAttribute("aria-pressed", String(id === activeCategory));
            button.addEventListener("click", () => {
                if (!form.hidden && !window.confirm("Discard unsaved routine edits?")) return;
                form.hidden = true;
                edit.hidden = !canManage;
                activeCategory = id;
                render();
            });
            return button;
        }));
    }

    function render() {
        const items = categories[activeCategory].items;
        const groups = [];
        let currentGroup;
        let previousName;
        for (const [index, item] of items.entries()) {
            const groupName = item.group || "Exercises";
            if (groupName !== previousName) {
                const card = groupTemplate.content.firstElementChild.cloneNode(true);
                card.querySelector("h2").textContent = groupName;
                currentGroup = card.querySelector("ol");
                currentGroup.start = index + 1;
                groups.push(card);
                previousName = groupName;
            }
            const row = itemTemplate.content.firstElementChild.cloneNode(true);
            row.querySelector(".routine-name").textContent = item.name;
            row.querySelector(".routine-instructions").textContent = item.instructions;
            currentGroup.append(row);
        }
        list.replaceChildren(...groups);
        status.textContent = items.length ? "" : "No exercises are scheduled for this category.";
        renderCategories();
    }

    async function loadRoutine() {
        edit.hidden = true;
        status.textContent = "Loading the routine…";
        try {
            baseline = normalizeCategories(await getDoc(reference));
            categories = structuredClone(baseline);
            render();
            edit.hidden = !canManage;
        } catch {
            status.textContent = "Could not load the routine. Reload the page to try again.";
        }
    }

    function updateRowControls() {
        const rows = Array.from(editorItems.children);
        for (const [index, row] of rows.entries()) {
            row.querySelector("legend").textContent = "Exercise " + (index + 1);
            row.querySelector('[data-move="-1"]').disabled = index === 0;
            row.querySelector('[data-move="1"]').disabled = index === rows.length - 1;
        }
        add.disabled = rows.length >= itemLimit;
    }

    function createEditorRow(item = {}) {
        const row = editorTemplate.content.firstElementChild.cloneNode(true);
        for (const field of fields) row.querySelector('[name="' + field + '"]').value = item[field] ?? "";
        row.querySelector('[data-move="-1"]').addEventListener("click", () => {
            row.previousElementSibling?.before(row); updateRowControls(); row.querySelector("[name=name]").focus();
        });
        row.querySelector('[data-move="1"]').addEventListener("click", () => {
            row.nextElementSibling?.after(row); updateRowControls(); row.querySelector("[name=name]").focus();
        });
        row.querySelector(".routine-remove").addEventListener("click", () => {
            const sibling = row.nextElementSibling ?? row.previousElementSibling;
            row.remove(); updateRowControls(); (sibling?.querySelector("[name=name]") ?? add).focus();
        });
        return row;
    }

    function openEditor() {
        editorItems.replaceChildren(...categories[activeCategory].items.map(createEditorRow));
        categoryName.value = categories[activeCategory].label;
        updateRowControls(); formStatus.textContent = ""; edit.hidden = true; form.hidden = false;
        (editorItems.querySelector("[name=name]") ?? categoryName).focus();
    }

    async function saveRoutine(event) {
        event.preventDefault();
        if (!canManage || saving) return;
        const next = Array.from(editorItems.children, (row) => Object.fromEntries(
            fields.map((field) => [field, row.querySelector('[name="' + field + '"]').value.trim()])
        ));
        const label = categoryName.value.trim();
        if (!label || next.some((item) => !item.name)) {
            formStatus.textContent = "Enter a category name and a name for each exercise."; return;
        }
        saving = true; editorFields.disabled = true; categoryName.disabled = true; formStatus.textContent = "Saving…";
        try {
            const updated = structuredClone(categories);
            updated[activeCategory] = { label, items: next };
            await runTransaction(db, async (transaction) => {
                const latest = normalizeCategories(await transaction.get(reference));
                if (JSON.stringify(latest) !== JSON.stringify(baseline)) {
                    const error = new Error("Routine changed elsewhere."); error.code = "routine/conflict"; throw error;
                }
                transaction.set(reference, { categories: updated });
            });
            categories = updated; baseline = structuredClone(updated); render(); form.hidden = true;
            edit.hidden = false; status.textContent = "Routine saved."; edit.focus();
        } catch (error) {
            formStatus.textContent = error.code === "routine/conflict"
                ? "The routine changed while you were editing. Cancel and reopen the editor to load the latest version."
                : "Could not save the routine. Please try again.";
        } finally { saving = false; editorFields.disabled = false; categoryName.disabled = false; }
    }

    edit.addEventListener("click", openEditor);
    add.addEventListener("click", () => {
        if (editorItems.childElementCount >= itemLimit) return;
        const row = createEditorRow(); editorItems.append(row); updateRowControls(); row.querySelector("[name=name]").focus();
    });
    cancel.addEventListener("click", () => { form.hidden = true; categories = structuredClone(baseline); render(); edit.hidden = false; });
    form.addEventListener("submit", saveRoutine);
    void loadRoutine();
}
