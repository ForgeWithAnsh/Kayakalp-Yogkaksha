import { submitBugReport } from "./app-data.js";
import { checkSession } from "./session.js";

/* ==========================================================
   REPORT ISSUE PAGE
========================================================== */


/* ==========================================================
   BACK BUTTON
========================================================== */

const backButton =
    document.getElementById("backButton");

if(backButton){

    backButton.addEventListener("click", function(){

        window.history.back();

    });

}


/* ==========================================================
   ELEMENTS
========================================================== */

const issueTitle =
    document.getElementById("issueTitle");

const issueCategory =
    document.getElementById("issueCategory");

const issueDescription =
    document.getElementById("issueDescription");

const device =
    document.getElementById("device");

const screenshotInput = document.getElementById("issueScreenshot");
const screenshotStatus = document.getElementById("screenshotStatus");
const screenshotPreview = document.getElementById("screenshotPreview");

const submitButton =
    document.getElementById("submitButton");


/* ==========================================================
   POPUP ELEMENTS
========================================================== */

const popupOverlay =
    document.getElementById("messagePopupOverlay");

const popupIcon =
    document.getElementById("popupIcon");

const popupTitle =
    document.getElementById("popupTitle");

const popupMessage =
    document.getElementById("popupMessage");

const popupButton =
    document.getElementById("popupButton");

let screenshotObjectUrl;

screenshotInput.addEventListener("change", () => {
    const file = screenshotInput.files?.[0];
    if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
    screenshotObjectUrl = "";
    screenshotPreview.hidden = !file;
    if (!file) {
        screenshotStatus.textContent = "Add a screenshot to help explain the issue.";
        return;
    }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) {
        screenshotInput.value = "";
        screenshotPreview.hidden = true;
        screenshotStatus.textContent = "Choose a JPG, PNG, or WebP screenshot up to 10 MB.";
        return;
    }
    screenshotObjectUrl = URL.createObjectURL(file);
    screenshotPreview.src = screenshotObjectUrl;
    screenshotStatus.textContent = "Screenshot selected. It will be compressed before sending.";
});

async function compressScreenshot(file) {
    if (!file) return "";
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error("Choose a JPG, PNG, or WebP screenshot up to 10 MB.");
    }
    const bitmap = await createImageBitmap(file);
    try {
        const ratio = Math.min(1, 1280 / bitmap.width, 1280 / bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.78, 0.66, 0.54, 0.42, 0.3]) {
            const screenshot = canvas.toDataURL("image/jpeg", quality);
            if (screenshot.length <= 280000) return screenshot;
        }
        throw new Error("This screenshot is too detailed to save. Try a smaller image.");
    } finally {
        bitmap.close();
    }
}


/* ==========================================================
   SHOW POPUP
========================================================== */

function showPopup(icon, title, message){

    popupIcon.textContent = icon;

    popupTitle.textContent = title;

    popupMessage.textContent = message;

    popupOverlay.classList.add("show");

}


/* ==========================================================
   CLOSE POPUP
========================================================== */

popupButton.addEventListener("click", function(){

    popupOverlay.classList.remove("show");

});

popupOverlay.addEventListener("click", function(event){

    if(event.target === popupOverlay){

        popupOverlay.classList.remove("show");

    }

});


/* ==========================================================
   SUBMIT REPORT
========================================================== */

submitButton.addEventListener("click", async function(){

    if(issueTitle.value.trim() === ""){

        showPopup(

            "⚠️",

            "Missing Title",

            "Please enter an issue title."

        );

        return;

    }


    if(issueCategory.selectedIndex === 0){

        showPopup(

            "⚠️",

            "Select Category",

            "Please choose an issue category."

        );

        return;

    }


    if(issueDescription.value.trim() === ""){

        showPopup(

            "⚠️",

            "Missing Description",

            "Please describe the issue."

        );

        return;

    }


    submitButton.disabled = true;
    try {
        const user = await checkSession();
        if (!user) return;
        const screenshot = await compressScreenshot(screenshotInput.files?.[0]);
        await submitBugReport(user.uid, {
            title: issueTitle.value.trim(),
            category: issueCategory.value,
            description: issueDescription.value.trim(),
            device: device.value.trim(),
            ...(screenshot ? { screenshotDataUrl: screenshot } : {})
        });
        showPopup("✅", "Report sent", "Thank you for reporting the issue.");
    } catch {
        showPopup("⚠️", "Report not sent", "Check your connection and try again.");
        return;
    } finally {
        submitButton.disabled = false;
    }


    issueTitle.value = "";

    issueCategory.selectedIndex = 0;

    issueDescription.value = "";

    device.value = "";
    screenshotInput.value = "";
    screenshotPreview.hidden = true;
    screenshotPreview.removeAttribute("src");
    screenshotStatus.textContent = "Add a screenshot to help explain the issue.";
    if (screenshotObjectUrl) URL.revokeObjectURL(screenshotObjectUrl);
    screenshotObjectUrl = "";

});
