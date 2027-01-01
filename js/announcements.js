import { displayLocale } from "./language-locale.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import {
    announcementViewerKey, deleteAnnouncement, loadAnnouncementMedia, markAnnouncementRead,
    pinAnnouncement, setAnnouncementReaction, subscribeToAnnouncementReactions, subscribeToAnnouncementReads,
    subscribeToAnnouncements, unloadAnnouncementMedia
} from "./announcement-data.js";
import { initializeAnnouncementComposer } from "./announcement-composer.js";
import { isInlineAnnouncement, sanitizeAnnouncementMarkup } from "./announcement-draft.js";
import { announcementReactions, canEditAnnouncement, isPinned, sortAnnouncements } from "./announcement-options.js";
import { getSessionDate, SESSION_TIME_ZONE } from "./date.js";
import { checkSession, goToPage } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";
import { formatHostExperience, hostExperienceMonths } from "./host-profile.js";
import { renderProfilePhoto } from "./profile-photo.js";

const user = await checkSession().catch(() => null);
if (user?.role === "visitor") goToPage("../pages/login.html");
else if (user) {
    user.canPublishAnnouncements = await roleHasPermission(user.role, "publishAnnouncements").catch(() => false);
    initializeAnnouncements(user);
}

function createPinEditor() {
    const dialog = document.getElementById("announcementPinDialog");
    const form = document.getElementById("announcementPinForm");
    const date = document.getElementById("announcementPinDate");
    const status = document.getElementById("announcementPinStatus");
    const unpin = document.getElementById("unpinAnnouncementButton");
    let announcementId;

    async function save(pinnedUntil) {
        const controls = [...form.elements];
        for (const control of controls) control.disabled = true;
        status.textContent = "Saving…";
        try {
            await pinAnnouncement(announcementId, pinnedUntil);
            dialog.close();
        } catch {
            status.textContent = "Could not update the pin. Please try again.";
        } finally {
            for (const control of controls) control.disabled = false;
        }
    }

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        void save(new Date(date.value + "T23:59:59.999+05:30"));
    });
    unpin.addEventListener("click", () => void save(null));
    document.getElementById("cancelAnnouncementPin").addEventListener("click", () => dialog.close());
    return (announcement) => {
        announcementId = announcement.id;
        date.min = getSessionDate();
        date.value = isPinned(announcement) ? getSessionDate(announcement.pinnedUntil.toDate()) : date.min;
        unpin.hidden = !isPinned(announcement);
        status.textContent = "";
        dialog.showModal();
    };
}

function installAnnouncementHold(card, open) {
    let hold;
    let start;
    const cancel = () => {
        clearTimeout(hold);
        start = undefined;
    };
    const isControl = (target) => Boolean(target.closest("button, a, audio, video, .announcement-menu"));

    card.addEventListener("pointerdown", (event) => {
        cancel();
        if (!event.isPrimary || event.pointerType === "mouse" || event.button !== 0 || isControl(event.target)) return;
        start = { x: event.clientX, y: event.clientY };
        hold = setTimeout(open, 500);
    });
    card.addEventListener("pointermove", (event) => {
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    });
    for (const event of ["pointerup", "pointercancel", "pointerleave"]) card.addEventListener(event, cancel);
    card.addEventListener("contextmenu", (event) => {
        if (isControl(event.target)) return;
        event.preventDefault();
        cancel();
        open();
    });
    card.addEventListener("keydown", (event) => {
        if (event.target !== card) return;
        if (!["Enter", " ", "ContextMenu"].includes(event.key) && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        open();
    });
}

function initializeAnnouncements(user) {
    const list = document.getElementById("announcementsContainer");
    const template = document.getElementById("announcementCardTemplate");
    const status = document.getElementById("announcementStatus");
    const uid = announcementViewerKey(user);
    let canPublish = user.canPublishAnnouncements === true;
    let composer = null;
    if (canPublish) {
        try {
            composer = initializeAnnouncementComposer(uid, { isAdmin: user.role === "admin" });
        } catch (error) {
            console.error("Could not initialize announcement composer", error);
            document.getElementById("announcementEditor").hidden = true;
            canPublish = false;
        }
    }
    const openPinEditor = canPublish ? createPinEditor() : null;
    const dateFormat = new Intl.DateTimeFormat(displayLocale, {
        dateStyle: "medium", timeStyle: "short", timeZone: SESSION_TIME_ZONE
    });
    const cards = new Map();
    const publicProfiles = new Map();
    const authorDialog = document.getElementById("announcementAuthorDialog");
    const authorPhoto = document.getElementById("announcementAuthorPhoto");
    const authorTitle = document.getElementById("announcementAuthorTitle");
    const authorLocation = document.getElementById("announcementAuthorLocation");
    const authorAge = document.getElementById("announcementAuthorAge");
    const authorExperience = document.getElementById("announcementAuthorExperience");
    const authorIntroduction = document.getElementById("announcementAuthorIntroduction");
    const authorStatus = document.getElementById("announcementAuthorStatus");
    const imageDialog = document.getElementById("announcementImageDialog");
    const imageDialogImage = document.getElementById("announcementImageDialogImage");
    const imageDialogStatus = document.getElementById("announcementImageStatus");
    document.getElementById("closeAnnouncementAuthor").addEventListener("click", () => authorDialog.close());
    authorDialog.addEventListener("click", (event) => {
        if (event.target === authorDialog) authorDialog.close();
    });
    document.getElementById("closeAnnouncementImage").addEventListener("click", () => imageDialog.close());
    imageDialog.addEventListener("click", (event) => {
        if (event.target === imageDialog) imageDialog.close();
    });
    const marking = new Set();
    let announcements = [];
    let readIds;
    let loaded = false;
    let feedError = false;
    let activeMenu;

    function loadPublicProfile(uid) {
        if (!publicProfiles.has(uid)) {
            publicProfiles.set(uid, getDoc(doc(db, "hosts", uid)).then((snapshot) => snapshot.exists() ? snapshot.data() : null)
                .catch(() => null));
        }
        return publicProfiles.get(uid);
    }

    function showAuthorProfile(profile) {
        authorTitle.textContent = profile?.name || "Host profile unavailable";
        authorLocation.textContent = profile?.location || "";
        authorAge.textContent = Number.isInteger(profile?.age) ? `Age: ${profile.age}` : "";
        const experience = profile ? hostExperienceMonths(profile, getSessionDate()) : null;
        authorExperience.textContent = experience === null ? "" : `Experience: ${formatHostExperience(experience)}`;
        authorIntroduction.textContent = profile?.introduction || "";
        authorStatus.textContent = profile ? "" : "This publisher has not added a public About Hosts profile.";
        renderProfilePhoto(authorPhoto, profile?.name || "Host profile unavailable", profile?.photoDataUrl || "");
        authorDialog.showModal();
    }
    const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            cards.get(entry.target.dataset.announcementId)?.setVisibility(entry.intersectionRatio >= .01);
        }
    }, { root: list.closest(".announcement-feed"), threshold: .01 });

    function closeMenu() {
        activeMenu?.hidePopover();
        activeMenu = undefined;
    }

    document.addEventListener("pointerdown", (event) => {
        if (activeMenu && !activeMenu.contains(event.target)) closeMenu();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !activeMenu) return;
        event.preventDefault();
        closeMenu();
    });

    function createCard(initialAnnouncement) {
        let announcement = initialAnnouncement;
        const { id } = announcement;
        const node = template.content.firstElementChild.cloneNode(true);
        const find = (selector) => node.querySelector(selector);
        node.dataset.announcementId = id;
        const menu = find(".announcement-menu");
        const time = find("time");
        const labels = find(".announcement-labels");
        const authorButton = find(".announcement-author");
        const authorAvatar = find(".announcement-author-avatar");
        const authorName = find(".announcement-author-name");
        const title = find(".announcement-title");
        const message = find(".announcement-message");
        const media = find(".announcement-media");
        const reactions = find(".announcement-reactions");
        const management = find(".announcement-management");
        const edit = find(".edit-announcement");
        const remove = find(".delete-announcement");
        const pin = find(".pin-announcement");
        const actionStatus = find(".announcement-action-status");
        const readStatus = find(".announcement-read-status");
        const urls = new Set();
        let mediaGeneration = 0;
        let stopReactions;
        let selectedReaction;
        let savingReaction = false;
        let deleting = false;
        let mediaKey;
        let inView = false;
        let authorId;
        let authorRequest = 0;

        authorButton.addEventListener("click", () => {
            const request = authorRequest;
            const profileUid = authorId;
            if (!profileUid) { showAuthorProfile(null); return; }
            void loadPublicProfile(profileUid || "").then((profile) => {
                if (request === authorRequest && profileUid === authorId) showAuthorProfile(profile);
            });
        });

        function updateAuthor() {
            if (authorId === announcement.createdBy) return;
            authorId = announcement.createdBy || "";
            const request = ++authorRequest;
            authorName.textContent = "Loading public profile…";
            authorButton.setAttribute("aria-label", "View publisher’s public host profile");
            renderProfilePhoto(authorAvatar, "Host profile", "");
            if (!authorId) {
                authorName.textContent = "Public profile unavailable";
                return;
            }
            void loadPublicProfile(authorId).then((profile) => {
                if (request !== authorRequest || authorId !== announcement.createdBy) return;
                const name = profile?.name || "Public profile unavailable";
                authorName.textContent = name;
                authorButton.setAttribute("aria-label", `View ${name}’s public host profile`);
                renderProfilePhoto(authorAvatar, name, profile?.photoDataUrl || "");
            });
        }

        function clearMedia() {
            mediaGeneration++;
            if (imageDialog.open && imageDialogImage.dataset.announcementId === id) imageDialog.close();
            for (const url of urls) URL.revokeObjectURL(url);
            urls.clear();
            media.replaceChildren();
        }

        async function openFullImage(path, generation) {
            imageDialogImage.hidden = true;
            imageDialogImage.dataset.announcementId = id;
            imageDialogStatus.textContent = "Loading full-size photo…";
            imageDialog.showModal();
            try {
                const blob = await loadAnnouncementMedia(path);
                if (generation !== mediaGeneration || !imageDialog.open) return;
                const url = URL.createObjectURL(blob);
                urls.add(url);
                imageDialogImage.src = url;
                imageDialogImage.dataset.announcementId = id;
                imageDialogImage.hidden = false;
                imageDialogStatus.textContent = "";
            } catch {
                if (imageDialog.open) imageDialogStatus.textContent = "Could not load the full-size photo.";
            }
        }

        function renderMedia() {
            clearMedia();
            const generation = mediaGeneration;
            for (const kind of ["image", "audio"]) {
                const fullImagePath = kind === "image" ? announcement.media?.image : null;
                const previewImagePath = kind === "image" ? announcement.media?.imagePreview : null;
                const path = kind === "image" ? previewImagePath || fullImagePath : announcement.media?.[kind];
                if (!path) continue;
                const slot = document.createElement("div");
                slot.textContent = kind === "image" ? "Loading photo…" : "Loading voice message…";
                media.append(slot);
                loadAnnouncementMedia(path).then((blob) => {
                    if (generation !== mediaGeneration) return;
                    const item = document.createElement(kind === "image" ? "img" : "audio");
                    if (kind === "audio") item.controls = true;
                    else item.alt = "Photo attached to " + announcement.title;
                    const url = URL.createObjectURL(blob);
                    urls.add(url);
                    item.src = url;
                    if (kind === "image" && previewImagePath && fullImagePath && previewImagePath !== fullImagePath) {
                        const open = document.createElement("button");
                        open.type = "button";
                        open.className = "announcement-photo-preview";
                        open.setAttribute("aria-label", "Open full-size announcement photo");
                        open.title = "Open full-size photo";
                        open.append(item);
                        open.addEventListener("click", () => void openFullImage(fullImagePath, generation));
                        slot.replaceChildren(open);
                    } else {
                        slot.replaceChildren(item);
                    }
                }).catch(() => {
                    if (generation === mediaGeneration) slot.textContent = "Could not load this attachment.";
                });
            }
        }

        function updateMedia() {
            const nextMediaKey = JSON.stringify(announcement.media ?? {});
            if (nextMediaKey === mediaKey) return;
            mediaKey = nextMediaKey;
            renderMedia();
        }

        function markRead() {
            if (!inView || !readIds || readIds.has(id) || marking.has(id)) return;
            marking.add(id);
            readStatus.textContent = "";
            markAnnouncementRead(uid, id).catch(() => {
                readStatus.textContent = "Could not mark as read. Scroll away and back to try again.";
            }).finally(() => marking.delete(id));
        }

        function refreshReadState() {
            node.dataset.unread = String(Boolean(readIds && !readIds.has(id)));
            refreshLabels();
            markRead();
        }

        function refreshLabels() {
            const items = [
                [isPinned(announcement), "Pinned", "is-pinned"],
                [announcement.important, "Important", "is-important"],
                [node.dataset.unread === "true", "Unread", "is-unread"]
            ].filter(([shown]) => shown).map(([, text, kind]) => {
                const badge = document.createElement("span");
                badge.className = "announcement-chip " + kind;
                badge.textContent = text;
                return badge;
            });
            labels.replaceChildren(...items);
            labels.hidden = items.length === 0;
        }

        const reactionButtons = new Map();
        for (const [choice, label] of Object.entries(announcementReactions)) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.setAttribute("aria-pressed", "false");
            button.addEventListener("click", async () => {
                if (savingReaction) return;
                savingReaction = true;
                actionStatus.textContent = "";
                try {
                    await setAnnouncementReaction(id, uid, selectedReaction === choice ? null : choice);
                } catch {
                    actionStatus.textContent = "Could not save the reaction. Try again.";
                } finally {
                    savingReaction = false;
                }
            });
            reactions.append(button);
            reactionButtons.set(choice, button);
        }

        function watchReactions() {
            stopReactions?.();
            stopReactions = undefined;
            if (!menu.matches(":popover-open")) return;
            stopReactions = subscribeToAnnouncementReactions(id, (choices) => {
                selectedReaction = choices.get(uid);
                const counts = {};
                for (const choice of choices.values()) counts[choice] = (counts[choice] ?? 0) + 1;
                for (const [choice, button] of reactionButtons) {
                    button.setAttribute("aria-pressed", String(selectedReaction === choice));
                    button.textContent = announcementReactions[choice] + (counts[choice] ? " " + counts[choice] : "");
                }
            }, () => { actionStatus.textContent = "Could not load reactions."; });
        }

        menu.addEventListener("toggle", watchReactions);
        find(".announcement-menu-close").addEventListener("click", closeMenu);
        edit.addEventListener("click", () => {
            closeMenu();
            composer?.edit(announcement);
        });
        pin.addEventListener("click", () => {
            closeMenu();
            openPinEditor?.(announcement);
        });
        remove.addEventListener("click", async () => {
            if (deleting || !window.confirm("Delete “" + announcement.title + "”?")) return;
            remove.disabled = deleting = true;
            try {
                await deleteAnnouncement(id);
                composer?.closeIfEditing(id);
                void unloadAnnouncementMedia(Object.values(announcement.media ?? {}));
            } catch {
                actionStatus.textContent = "Could not delete the announcement. Please try again.";
            } finally {
                remove.disabled = deleting = false;
            }
        });
        installAnnouncementHold(node, () => {
            if (!node.isConnected || activeMenu === menu) return;
            closeMenu();
            node.focus({ preventScroll: true });
            menu.showPopover();
            activeMenu = menu;
            reactions.querySelector("button")?.focus({ preventScroll: true });
        });

        return {
            node,
            refreshReadState,
            setVisibility(visible) {
                inView = visible;
                if (inView) {
                    updateMedia();
                    markRead();
                }
            },
            update(nextAnnouncement) {
                announcement = nextAnnouncement;
                node.dataset.priority = announcement.important ? "important" : "normal";
                const date = announcement.createdAt?.toDate?.();
                if (date) {
                    time.dateTime = date.toISOString();
                    time.textContent = dateFormat.format(date);
                }
                title.textContent = announcement.title;
                title.hidden = isInlineAnnouncement(announcement);
                updateAuthor();
                if (announcement.messageFormat === "rich1") message.innerHTML = sanitizeAnnouncementMarkup(announcement.message);
                else message.textContent = announcement.message;
                message.hidden = !announcement.message;
                const canManage = canPublish && (user.role === "admin" || announcement.createdBy === uid);
                edit.hidden = !canPublish || (user.role !== "admin" && !canEditAnnouncement(announcement, uid));
                pin.hidden = remove.hidden = !canManage;
                management.hidden = edit.hidden && pin.hidden;
                pin.textContent = isPinned(announcement) ? "Manage pin" : "Pin";
                refreshReadState();
                if (inView) updateMedia();
            },
            dispose() {
                if (activeMenu === menu) closeMenu();
                observer.unobserve(node);
                clearMedia();
                stopReactions?.();
                node.remove();
            }
        };

    }

    function renderFeed() {
        const ordered = sortAnnouncements(announcements);
        const visible = new Set(ordered.map(({ id }) => id));
        for (const [id, card] of cards) {
            if (visible.has(id)) continue;
            card.dispose();
            cards.delete(id);
        }
        let previous;
        for (const announcement of ordered) {
            const { id } = announcement;
            if (!cards.has(id)) {
                const card = createCard(announcement);
                cards.set(id, card);
                observer.observe(card.node);
            }
            const card = cards.get(id);
            card.update(announcement);
            const next = previous ? previous.nextElementSibling : list.firstElementChild;
            if (next !== card.node) list.insertBefore(card.node, next);
            previous = card.node;
        }
        if (!feedError && loaded) status.textContent = ordered.length ? "" : "No announcements have been posted.";
    }

    const stopFeed = subscribeToAnnouncements((items) => {
        announcements = items;
        loaded = true;
        renderFeed();
    }, () => {
        feedError = true;
        status.textContent = "Could not load all announcements. Reload to try again.";
    });
    const stopReads = subscribeToAnnouncementReads(uid, (ids) => {
        readIds = ids;
        for (const card of cards.values()) card.refreshReadState();
    }, () => { status.textContent = "Could not load your unread indicators."; });
    const expiry = setInterval(renderFeed, 15000);
    window.addEventListener("pagehide", (event) => {
        if (event.persisted) return;
        stopFeed();
        stopReads();
        observer.disconnect();
        clearInterval(expiry);
        for (const card of cards.values()) card.dispose();
    });
}
