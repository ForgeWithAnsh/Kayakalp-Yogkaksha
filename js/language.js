import { hindi, translate } from "./language-strings.js";

const key = "yogkaksha-language";
const readLocal = () => {
    try { return localStorage.getItem(key); } catch { return null; }
};
const writeLocal = (value) => {
    try { localStorage.setItem(key, value); } catch { /* Storage may be unavailable. */ }
};
const valid = (value) => value === "en" || value === "hi";
let language = readLocal();
if (!valid(language)) language = null;
const label = (value) => translate(value, language);
document.documentElement.lang = language || "en";

function translateNode(node) {
    if (language !== "hi" || !node.parentElement ||
        node.parentElement.closest("script, style, textarea, [contenteditable], [data-no-translate], .announcement-title, .announcement-message, .asana-name, #asanaVideoTitle, .routine-category, .routine-asana-list, .routine-group-card h2")) return;
    const original = node.nodeValue;
    if (!original) return;
    const text = original.trim().replace(/\s+/g, " ");
    const translated = label(text);
    if (translated !== text) {
        const option = node.parentElement.closest("option");
        // Options without a value use their text as the stored value.
        if (option && !option.hasAttribute("value")) option.value = option.textContent.trim();
        node.nodeValue = original.replace(/\S[\s\S]*\S|\S/, () => translated);
    }
}

function translateElement(element) {
    if (language !== "hi") return;
    for (const attr of ["placeholder", "aria-label", "title"]) {
        if (element.hasAttribute(attr)) {
            const value = element.getAttribute(attr);
            if (hindi.has(value)) element.setAttribute(attr, label(value));
        }
    }
}

function translateTree(root) {
    if (language !== "hi") return;
    if (root.nodeType === Node.TEXT_NODE) { translateNode(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    translateElement(root);
    root.querySelectorAll("[placeholder], [aria-label], [title]").forEach(translateElement);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) translateNode(node);
}

// The initial markup is authored by the app. Later changes can contain member
// content, so only translate known interface controls and status messages.
translateTree(document.body);
if (language === "hi") {
    document.title = document.title.split(" | ").map(label).join(" | ");
    const ui = "button:not(.routine-category), label, legend, option, [role=status], [role=alert], [id$=Status], [id$=Error], [id$=Message], .wellness-status, .attendance-status";
    const observer = new MutationObserver((changes) => {
        for (const change of changes) {
            if (change.type === "characterData") {
                if (change.target.parentElement?.closest(ui)) translateNode(change.target);
            } else if (change.type === "attributes") {
                translateElement(change.target);
            } else {
                for (const node of change.addedNodes) {
                    if (node.nodeType === Node.TEXT_NODE) {
                        if (node.parentElement?.closest(ui)) translateNode(node);
                    } else if (node.nodeType === Node.ELEMENT_NODE) {
                        if (node.matches(ui)) translateTree(node);
                        else node.querySelectorAll(ui).forEach(translateTree);
                        translateElement(node);
                    }
                }
            }
        }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ["placeholder", "aria-label", "title"] });
}

for (const method of ["alert", "confirm", "prompt"]) {
    const original = window[method].bind(window);
    window[method] = (message, ...args) => original(typeof message === "string" ? label(message) : message, ...args);
}

async function firebasePreferences() {
    const [{ auth, db }, firestore] = await Promise.all([
        import("./firebase.js"),
        import("https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js")
    ]);
    await auth.authStateReady();
    return { auth, db, ...firestore };
}

async function saveLanguage(value) {
    if (!valid(value)) throw new Error("Choose a language.");
    const { auth, db, doc, setDoc } = await firebasePreferences();
    if (auth.currentUser) {
        await setDoc(doc(db, "languagePreferences", auth.currentUser.uid), { language: value });
    }
    writeLocal(value);
    language = value;
    location.reload();
}

function showFirstChoice() {
    const dialog = document.createElement("dialog");
    dialog.className = "language-dialog";
    dialog.setAttribute("aria-labelledby", "language-dialog-title");
    dialog.innerHTML = `
        <h2 id="language-dialog-title">Choose your language / अपनी भाषा चुनें</h2>
        <div class="language-actions">
            <button type="button" data-language="en">English</button>
            <button type="button" data-language="hi">हिंदी</button>
        </div>
        <p role="status"></p>`;
    dialog.addEventListener("cancel", (event) => event.preventDefault());
    dialog.addEventListener("click", async (event) => {
        const value = event.target.closest("[data-language]")?.dataset.language;
        if (!value) return;
        // Before sign-in, remember the choice locally. Account sync happens
        // after authentication.
        writeLocal(value);
        if (/\/(signup|forgot-password)\.html$/.test(location.pathname)) location.replace("login.html");
        else location.reload();
    });
    document.body.append(dialog);
    dialog.showModal();
}

const isAccountPage = /\/(login|signup|forgot-password)\.html$/.test(location.pathname);
if (!language && isAccountPage) showFirstChoice();

const setting = document.getElementById("languageSettings");
if (setting) {
    const select = document.getElementById("languageSelect");
    const status = document.getElementById("languageStatus");
    select.value = language || "en";
    setting.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = setting.querySelector("button");
        button.disabled = true;
        try { await saveLanguage(select.value); }
        catch (error) {
            status.textContent = label("Could not save language. Try again.");
            button.disabled = false;
        }
    });
}

// Once authenticated, the account preference wins on a new device. For an
// existing account without a preference, save the choice made on this device.
async function syncLanguage() {
    const { auth, db, doc, runTransaction } = await firebasePreferences();
    const { onAuthStateChanged } = await import("https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js");
    onAuthStateChanged(auth, async (user) => {
        if (!user) return;
        try {
            const ref = doc(db, "languagePreferences", user.uid);
            const saved = await runTransaction(db, async (transaction) => {
                const snapshot = await transaction.get(ref);
                const existing = snapshot.data()?.language;
                if (valid(existing)) return existing;
                if (valid(language)) transaction.set(ref, { language });
                return language;
            });
            if (valid(saved) && auth.currentUser?.uid === user.uid && saved !== language) {
                writeLocal(saved);
                if (!isAccountPage) location.reload();
            }
        } catch (error) {
            console.warn("Language preference could not be synchronized.", error.code || "unknown");
        }
    });
}
void syncLanguage().catch(() => {});
