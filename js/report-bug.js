import { displayLocale } from "./language-locale.js";
import {
    collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { submitBugReport } from "./app-data.js";
import { checkSession } from "./session.js";
import { getLocationName } from "./locations.js";

const byId = (id) => document.getElementById(id);
const form = byId("issueReportForm");
const formSection = byId("reportFormSection");
const submitIssueSection = byId("submitIssueSection");
const myReportsSection = byId("myReportsSection");
const screenshot = byId("issueScreenshot");
const preview = byId("screenshotPreview");
const screenshotStatus = byId("screenshotStatus");
const removeScreenshot = byId("removeScreenshot");
const feedback = byId("reportFormStatus");
const submit = byId("submitButton");
const dateFormat = new Intl.DateTimeFormat(displayLocale, { dateStyle: "medium", timeZone: "Asia/Kolkata" });
let previewUrl = "";

function clearScreenshot() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    screenshot.value = "";
    preview.removeAttribute("src");
    preview.hidden = true;
    removeScreenshot.hidden = true;
    screenshotStatus.textContent = "JPG, PNG or WebP, up to 10 MB.";
}

function validScreenshot(file) {
    return file && ["image/jpeg", "image/png", "image/webp"].includes(file.type)
        && file.size > 0 && file.size <= 10 * 1024 * 1024;
}

screenshot.addEventListener("change", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    const file = screenshot.files?.[0];
    if (!file) return clearScreenshot();
    if (!validScreenshot(file)) {
        clearScreenshot();
        screenshotStatus.textContent = "Choose a JPG, PNG or WebP image up to 10 MB.";
        return;
    }
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    preview.hidden = false;
    removeScreenshot.hidden = false;
    screenshotStatus.textContent = file.name + " · compressed before sending";
});
removeScreenshot.addEventListener("click", clearScreenshot);

async function compressScreenshot(file) {
    if (!file) return "";
    if (!validScreenshot(file)) throw new Error("Choose a JPG, PNG or WebP image up to 10 MB.");
    const bitmap = await createImageBitmap(file);
    try {
        const ratio = Math.min(1, 1280 / bitmap.width, 1280 / bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.78, 0.66, 0.54, 0.42, 0.3]) {
            const image = canvas.toDataURL("image/jpeg", quality);
            if (image.length <= 280000) return image;
        }
        throw new Error("This screenshot is too detailed. Try a smaller image.");
    } finally {
        bitmap.close();
    }
}

function setFeedback(message, error = false) {
    feedback.textContent = message;
    feedback.dataset.error = String(error);
}

function textElement(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
}

function renderReport(report, { showReporter = false, canUpdate = false } = {}) {
    const card = document.createElement("article");
    card.className = "report-ticket";
    const header = document.createElement("header");
    const statusLabel = { open: "Not checked yet", noted: "Under review", resolved: "Resolved" }[report.status || "open"] || "Not checked yet";
    const badge = textElement("span", statusLabel, "report-badge");
    badge.dataset.status = report.status || "open";
    header.append(textElement("h3", report.title || "Issue report"), badge);
    const date = report.createdAt?.toDate?.();
    const meta = [report.category, date ? dateFormat.format(date) : "", showReporter ? report.reporterName || report.reportedBy : ""]
        .filter(Boolean).join(" · ");
    card.append(header, textElement("p", meta), textElement("p", report.description || "", "report-ticket-description"));
    if (report.device) card.append(textElement("p", "Device · " + report.device));
    if (report.screenshotDataUrl?.startsWith("data:image/jpeg;base64,")) {
        const image = document.createElement("img");
        image.src = report.screenshotDataUrl;
        image.alt = "Screenshot attached to this report";
        image.loading = "lazy";
        card.append(image);
    }
    if (canUpdate) {
        const actions = document.createElement("div");
        actions.className = "report-ticket-actions";
        const result = textElement("p", "", "report-help");
        for (const [status, label] of [["open", "Reopen"], ["noted", "Mark noted"], ["resolved", "Resolve"]]) {
            if (status === report.status) continue;
            const button = textElement("button", label, "report-secondary");
            button.type = "button";
            button.addEventListener("click", async () => {
                for (const control of actions.querySelectorAll("button")) control.disabled = true;
                result.textContent = "Updating…";
                try {
                    await updateDoc(doc(db, "bugReports", report.id), {
                        status, statusUpdatedBy: currentUser.uid, statusUpdatedAt: serverTimestamp()
                    });
                    result.textContent = "Status updated.";
                } catch {
                    result.textContent = "Could not update this report. Try again.";
                } finally {
                    for (const control of actions.querySelectorAll("button")) control.disabled = false;
                }
            });
            actions.append(button);
        }
        actions.append(result);
        card.append(actions);
    }
    return card;
}

byId("openReportForm").addEventListener("click", () => {
    formSection.hidden = false;
    submitIssueSection.hidden = true;
    byId("issueTitle").focus();
    formSection.scrollIntoView({ behavior: "smooth", block: "start" });
});
byId("backToReportsButton").addEventListener("click", () => {
    formSection.hidden = true;
    submitIssueSection.hidden = false;
    myReportsSection.scrollIntoView({ behavior: "smooth", block: "start" });
});
const submittedDialog = byId("reportSubmittedDialog");
byId("closeReportSubmittedDialog").addEventListener("click", () => {
    submittedDialog.close();
    submitIssueSection.scrollIntoView({ behavior: "smooth", block: "start" });
});

function showSubmittedDetails(values) {
    const details = byId("reportSubmittedDetails");
    details.replaceChildren();
    for (const [label, value] of values) {
        if (!value) continue;
        details.append(textElement("dt", label), textElement("dd", value));
    }
    submittedDialog.showModal();
}

let currentUser;
const subscriptions = new Map();
function watchReports({ allReports = false, canUpdate = false } = {}) {
    const prefix = allReports ? "adminIssues" : "myReports";
    const status = byId(prefix + "Status");
    const list = byId(prefix + "List");
    const retry = byId(allReports ? "retryAdminIssues" : "retryMyReports");
    subscriptions.get(prefix)?.();
    status.textContent = "Loading reports…";
    retry.hidden = true;
    const reports = collection(db, "bugReports");
    const source = allReports
        ? currentUser.role === "host"
            ? query(reports, where("reporterPark", "==", currentUser.park))
            : reports
        : query(reports, where("reportedBy", "==", currentUser.uid));
    const stop = onSnapshot(source, (snapshot) => {
        const items = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
            .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        status.textContent = items.length ? "" : allReports ? "No issue reports have been submitted yet." : "You have not submitted any issue reports yet.";
        list.replaceChildren(...items.map((item) => renderReport(item, { showReporter: allReports, canUpdate })));
        retry.hidden = true;
    }, (error) => {
        console.error("Could not load issue reports", error);
        status.textContent = "Could not load reports. Please try again.";
        retry.hidden = false;
    });
    subscriptions.set(prefix, stop);
    retry.onclick = () => watchReports({ allReports, canUpdate });
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!currentUser || !["member", "moderator"].includes(currentUser.role) || submit.disabled) return;
    const title = byId("issueTitle").value.trim();
    const category = byId("issueCategory").value;
    const description = byId("issueDescription").value.trim();
    const device = byId("device").value.trim();
    const screenshotName = screenshot.files?.[0]?.name || "";
    if (!title || !category || !description) {
        setFeedback("Enter a title, category and description.", true);
        return;
    }
    submit.disabled = true;
    setFeedback("Sending report…");
    try {
        const image = await compressScreenshot(screenshot.files?.[0]);
        const reporterName = (currentUser.fullName || "").trim().slice(0, 120);
        await submitBugReport(currentUser.uid, {
            title, category, description, device,
            reporterPark: typeof currentUser.park === "string" ? currentUser.park : "",
            ...(reporterName ? { reporterName } : {}),
            ...(image ? { screenshotDataUrl: image } : {})
        });
        form.reset();
        clearScreenshot();
        setFeedback("");
        formSection.hidden = true;
        submitIssueSection.hidden = false;
        showSubmittedDetails([
            ["Title", title], ["Category", category], ["Description", description],
            ["Device", device], ["Screenshot", screenshotName]
        ]);
    } catch (error) {
        console.error("Could not send issue report", error);
        setFeedback(error.message?.startsWith("This screenshot") || error.message?.startsWith("Choose a")
            ? error.message : "Could not send your report. Check your connection and try again.", true);
    } finally {
        submit.disabled = false;
    }
});

try {
    currentUser = await checkSession();
    if (currentUser) {
        const canSubmit = ["member", "moderator"].includes(currentUser.role);
        const canReview = ["admin", "host"].includes(currentUser.role);
        if (canSubmit) {
            byId("reportPageTitle").textContent = "Report an Issue";
            byId("reportPageDescription").textContent = "Tell us what happened so we can help.";
            submitIssueSection.hidden = false;
            myReportsSection.hidden = false;
            submit.disabled = false;
            watchReports();
        } else if (canReview) {
            byId("reportPageTitle").textContent = "Check for issues";
            const host = currentUser.role === "host";
            const hostParkName = host ? await getLocationName(currentUser.park).catch(() => currentUser.park) : "";
            byId("reportPageDescription").textContent = host
                ? `Review issue reports for ${hostParkName || "your assigned park"}.`
                : "Review issue reports submitted by Members and Moderators across all parks.";
            byId("adminIssuesTitle").textContent = host ? "Reports for your park" : "Submitted issue reports";
            byId("adminIssuesSection").hidden = false;
            if (host && !currentUser.park) {
                byId("adminIssuesStatus").textContent = "Your account has no assigned park. Ask an administrator to assign one.";
            } else {
                watchReports({ allReports: true, canUpdate: currentUser.role === "admin" });
            }
        } else {
            byId("reportPageDescription").textContent = "Issue reporting is not enabled for your role.";
        }
    }
} catch (error) {
    console.error("Could not initialize issue reporting", error);
    setFeedback("Could not verify your account. Reload the page to try again.", true);
    byId("myReportsStatus").textContent = "Reports are unavailable until your account is verified.";
}
window.addEventListener("pagehide", () => {
    for (const stop of subscriptions.values()) stop();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
}, { once: true });
