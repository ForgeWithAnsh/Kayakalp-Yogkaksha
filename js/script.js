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
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { roleHasPermission } from "./role-permissions.js";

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

function setGreetingStyle({ fontFamily = "serif", color = "#143b2a", fontSize = 40 } = {}) {
    const title = byId("cardTitle");
    const families = {
        serif: '500 clamp(1.5rem, 4vw, 2.5rem)/1.08 var(--yoga-serif)',
        sans: '600 clamp(1.5rem, 4vw, 2.5rem)/1.12 var(--yoga-sans)',
        rounded: '600 clamp(1.5rem, 4vw, 2.5rem)/1.12 "Trebuchet MS", var(--yoga-sans)'
    };
    title.style.font = families[fontFamily] ?? families.serif;
    title.style.color = /^#[0-9a-f]{6}$/i.test(color) ? color : "#143b2a";
    const clampedFontSize = Math.min(64, Math.max(22, Number(fontSize) || 40));
    title.style.fontSize = `clamp(22px, ${clampedFontSize}px, 64px)`;
}

async function compressGreetingImage(file) {
    if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error("Choose a JPG, PNG, or WebP image up to 10 MB.");
    }
    const bitmap = await createImageBitmap(file);
    try {
        const ratio = Math.min(1, 720 / bitmap.width, 420 / bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.75, 0.62, 0.5, 0.38, 0.28]) {
            const image = canvas.toDataURL("image/jpeg", quality);
            if (image.length <= 47000) return image;
        }
        throw new Error("This image cannot be compressed enough. Choose a simpler image.");
    } finally {
        bitmap.close();
    }
}

async function initializeGreetingEditor(user) {
    const editButton = byId("editGreetingButton");
    const editor = byId("greetingEditor");
    const form = byId("greetingForm");
    const mode = byId("greetingMode");
    const text = byId("greetingText");
    const font = byId("greetingFont");
    const color = byId("greetingColor");
    const size = byId("greetingSize");
    const file = byId("greetingImageFile");
    const preview = byId("greetingImagePreview");
    const image = byId("homeGreetingImage");
    const status = byId("greetingEditorStatus");
    const reference = doc(db, "siteSettings", "greeting");
    let stored = {};
    let selectedImage = "";

    try {
        stored = (await getDoc(reference)).data() ?? {};
    } catch (error) {
        console.warn("Could not load homepage greeting settings", error);
    }
    mode.value = stored.mode === "image" ? "image" : "text";
    text.value = typeof stored.text === "string" ? stored.text : "";
    font.value = ["serif", "sans", "rounded"].includes(stored.fontFamily) ? stored.fontFamily : "serif";
    color.value = /^#[0-9a-f]{6}$/i.test(stored.color) ? stored.color : "#143b2a";
    size.value = String(Math.min(64, Math.max(22, Number(stored.fontSize) || 40)));
    selectedImage = typeof stored.imageDataUrl === "string" ? stored.imageDataUrl : "";

    if (stored.mode === "text" && text.value.trim()) {
        byId("cardTitle").textContent = text.value.trim();
        setGreetingStyle(stored);
    }
    if (stored.mode === "image" && selectedImage) {
        image.src = selectedImage;
        image.hidden = false;
    }
    if (user.role !== "admin") return;
    editButton.hidden = false;

    function updateMode() {
        const textMode = mode.value === "text";
        byId("greetingTextOptions").hidden = !textMode;
        byId("greetingImageOptions").hidden = textMode;
        updatePreview();
    }
    function updateSizeLabel() { byId("greetingSizeOutput").value = `${size.value} px`; }
    function updatePreview() {
        const sample = byId("greetingLivePreview");
        const fonts = {
            serif: 'var(--yoga-serif)',
            sans: 'var(--yoga-sans)',
            rounded: '"Trebuchet MS", var(--yoga-sans)'
        };
        sample.textContent = text.value.trim() || "Your greeting will appear here";
        sample.style.fontFamily = fonts[font.value] ?? fonts.serif;
        sample.style.color = color.value;
        sample.style.fontSize = `${size.value}px`;
    }

    mode.addEventListener("change", updateMode);
    for (const field of [text, font, color, size]) field.addEventListener("input", updatePreview);
    size.addEventListener("input", updateSizeLabel);
    file.addEventListener("change", async () => {
        const chosen = file.files?.[0];
        if (!chosen) return;
        status.textContent = "Preparing image…";
        try {
            selectedImage = await compressGreetingImage(chosen);
            preview.src = selectedImage;
            preview.hidden = false;
            status.textContent = "Image ready to save.";
        } catch (error) {
            selectedImage = stored.imageDataUrl ?? "";
            status.textContent = error.message;
        }
    });
    editButton.addEventListener("click", () => {
        status.textContent = "";
        preview.hidden = !selectedImage;
        if (selectedImage) preview.src = selectedImage;
        updateMode();
        updateSizeLabel();
        updatePreview();
        editor.showModal();
    });
    byId("cancelGreetingButton").addEventListener("click", () => {
        selectedImage = stored.imageDataUrl ?? "";
        file.value = "";
        editor.close();
    });
    editor.addEventListener("click", (event) => { if (event.target === editor) editor.close(); });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const save = byId("saveGreetingButton");
        if (mode.value === "text" && !text.value.trim()) {
            status.textContent = "Write a greeting before saving.";
            text.focus();
            return;
        }
        if (mode.value === "image" && !selectedImage) {
            status.textContent = "Choose an image before saving.";
            file.focus();
            return;
        }
        const settings = {
            mode: mode.value,
            text: text.value.trim(),
            fontFamily: font.value,
            color: color.value,
            fontSize: Number(size.value),
            imageDataUrl: selectedImage
        };
        save.disabled = true;
        status.textContent = "Saving…";
        try {
            await setDoc(reference, settings);
            stored = settings;
            image.hidden = settings.mode !== "image";
            if (!image.hidden) image.src = settings.imageDataUrl;
            if (settings.mode === "text") {
                byId("cardTitle").textContent = settings.text;
                setGreetingStyle(settings);
            } else {
                byId("cardTitle").removeAttribute("style");
                showGreeting(user);
            }
            editor.close();
        } catch (error) {
            console.error("Could not save homepage greeting", error);
            status.textContent = "Could not save the greeting. Please try again.";
        } finally {
            save.disabled = false;
        }
    });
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
    const canMarkAttendance = await roleHasPermission(user.role, "manageAttendance").catch(() => false);
    const canManageMembers = await roleHasPermission(user.role, "manageMembers").catch(() => false);
    byId("attendanceButton").hidden = !canMarkAttendance;
    byId("homeAttendanceCard").hidden = !canMarkAttendance;
    byId("allMembersButton").hidden = !canManageMembers;
    byId("allMembersCard").hidden = !canManageMembers;
    document.querySelector(".home-account-name").textContent = user.fullName || "My profile";
    byId("profileCard").dataset.profileRole = user.role || "member";
    byId("homeProgressLink").hidden = user.role === "visitor";
    renderProfilePhoto(byId("homeProfileInitial"), user.fullName, user.photoDataUrl);
    void initializeBrandPhoto(user);

    setupNavigation();
    showGreeting(user);
    void initializeGreetingEditor(user);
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
