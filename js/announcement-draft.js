function titleFromMessage(message) {
    const title = message.split("\n", 1)[0].trim().slice(0, 120);
    return /[\uD800-\uDBFF]$/.test(title) ? title.slice(0, -1) : title;
}

function appendSafeNodes(source, target) {
    for (const node of source.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
            target.append(document.createTextNode(node.textContent));
            continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = node.tagName;
        if (tag === "BR") {
            target.append(document.createElement("br"));
            continue;
        }
        const allowed = { B: "strong", STRONG: "strong", I: "em", EM: "em", S: "s", STRIKE: "s", DEL: "s" };
        const safeTag = allowed[tag];
        const bigger = tag === "SPAN" && node.classList.contains("announcement-text-bigger");
        if (safeTag || bigger) {
            const safe = document.createElement(bigger ? "span" : safeTag);
            if (bigger) safe.className = "announcement-text-bigger";
            appendSafeNodes(node, safe);
            target.append(safe);
            continue;
        }
        if (["DIV", "P"].includes(tag) && target.childNodes.length && target.lastChild.nodeName !== "BR") {
            target.append(document.createElement("br"));
        }
        appendSafeNodes(node, target);
    }
}

export function sanitizeAnnouncementMarkup(markup) {
    const input = document.createElement("template");
    input.innerHTML = String(markup ?? "");
    const output = document.createElement("div");
    appendSafeNodes(input.content, output);
    return output.innerHTML;
}

export function plainAnnouncementText(markup) {
    const safe = document.createElement("template");
    safe.innerHTML = sanitizeAnnouncementMarkup(markup);
    let text = "";
    const walk = (node) => {
        for (const child of node.childNodes) {
            if (child.nodeType === Node.TEXT_NODE) text += child.textContent;
            else if (child.nodeName === "BR") text += "\n";
            else walk(child);
        }
    };
    walk(safe.content);
    return text;
}

function escapeHtml(text) {
    const element = document.createElement("span");
    element.textContent = text;
    return element.innerHTML;
}

export function announcementContent(markup, mediaKinds, important = false) {
    const message = sanitizeAnnouncementMarkup(markup).trim();
    const title = titleFromMessage(plainAnnouncementText(message).trim()) || (mediaKinds.includes("image") && mediaKinds.includes("audio")
        ? "Photo and voice message" : mediaKinds.includes("image") ? "Photo" : "Voice message");
    return { title, message, messageFormat: "rich1", important };
}

export function isInlineAnnouncement({ title, message, messageFormat }) {
    const plain = messageFormat === "rich1" ? plainAnnouncementText(message) : message;
    return Boolean(plain && title === titleFromMessage(plain));
}

export function announcementDraftText(announcement) {
    const message = announcement.messageFormat === "rich1"
        ? plainAnnouncementText(announcement.message) : announcement.message;
    if (isInlineAnnouncement(announcement)) return message;
    if (!announcement.message && Object.keys(announcement.media ?? {}).length
        && ["Photo", "Voice message", "Photo and voice message"].includes(announcement.title)) return "";
    return [announcement.title, message].filter(Boolean).join("\n");
}

export function announcementDraftMarkup(announcement) {
    const rich = announcement.messageFormat === "rich1";
    const message = rich ? sanitizeAnnouncementMarkup(announcement.message) : escapeHtml(announcement.message || "");
    if (isInlineAnnouncement(announcement)) return message;
    if (!announcement.message && Object.keys(announcement.media ?? {}).length
        && ["Photo", "Voice message", "Photo and voice message"].includes(announcement.title)) return "";
    return [escapeHtml(announcement.title || ""), message].filter(Boolean).join("<br>");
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
