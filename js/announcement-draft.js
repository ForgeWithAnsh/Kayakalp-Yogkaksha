function titleFromMessage(message) {
    const title = message.split("\n", 1)[0].trim().slice(0, 120);
    return /[\uD800-\uDBFF]$/.test(title) ? title.slice(0, -1) : title;
}

export function announcementContent(text, mediaKinds, important = false) {
    const message = text.trim();
    const title = titleFromMessage(message) || (mediaKinds.includes("image") && mediaKinds.includes("audio")
        ? "Photo and voice message" : mediaKinds.includes("image") ? "Photo" : "Voice message");
    return { title, message, important };
}

export function isInlineAnnouncement({ title, message }) {
    return Boolean(message && title === titleFromMessage(message));
}

export function announcementDraftText(announcement) {
    if (isInlineAnnouncement(announcement)) return announcement.message;
    if (!announcement.message && Object.keys(announcement.media ?? {}).length
        && ["Photo", "Voice message", "Photo and voice message"].includes(announcement.title)) return "";
    return [announcement.title, announcement.message].filter(Boolean).join("\n");
}

export function bindAnnouncementSend(button, send, now = () => performance.now()) {
    const holdTime = 1500;
    let press;
    let timer;
    function clear() {
        clearTimeout(timer);
        press = undefined;
        delete button.dataset.hold;
    }
    function start(id) {
        if (press || button.disabled) return;
        press = { id, started: now() };
        button.dataset.hold = "active";
        timer = setTimeout(() => { if (press) button.dataset.hold = "ready"; }, holdTime);
    }
    function finish(id) {
        if (press?.id !== id) return;
        const important = now() - press.started >= holdTime;
        clear();
        if (!button.disabled) send(important);
    }
    button.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        start(event.pointerId);
        if (press) button.setPointerCapture(event.pointerId);
    });
    button.addEventListener("pointerup", (event) => finish(event.pointerId));
    button.addEventListener("pointercancel", clear);
    button.addEventListener("lostpointercapture", clear);
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    button.addEventListener("keydown", (event) => {
        if (![" ", "Enter"].includes(event.key)) return;
        event.preventDefault();
        if (!event.repeat) start(event.key);
    });
    button.addEventListener("keyup", (event) => {
        if (![" ", "Enter"].includes(event.key)) return;
        event.preventDefault();
        finish(event.key);
    });
    button.addEventListener("blur", clear);
    button.addEventListener("click", (event) => {
        event.preventDefault();
        if (event.detail === 0 && !press && !button.disabled) send(false);
    });
}
