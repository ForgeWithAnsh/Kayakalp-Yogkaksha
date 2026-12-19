import { getUsersByApprovalStatus, updateApprovalStatus } from "./firebase.js";
import { checkSession } from "./session.js";
import { roleHasPermission } from "./role-permissions.js";
import { renderProfilePhoto } from "./profile-photo.js";
import { listLocations } from "./locations.js";

const user = await checkSession({ roles: ["admin", "host"] }).catch(() => null);
if (user && (user.role === "admin" || await roleHasPermission(user.role, "manageMembers").catch(() => false))) {
    initializeRequests(user);
} else if (user) {
    document.getElementById("requestStatus").textContent = "Member request access is disabled for your role.";
}

async function initializeRequests(user) {
    const locations = await listLocations({ includeInactive: true }).catch(() => []);
    const locationNames = new Map(locations.map((location) => [location.id, location.name]));
    const tabs = document.querySelectorAll(".tabButton");
    const status = document.getElementById("requestStatus");
    const actionStatus = document.getElementById("requestActionStatus");
    const list = document.getElementById("requestsContainer");
    const template = document.getElementById("requestCardTemplate");
    const details = document.getElementById("detailsOverlay");
    const pendingUpdates = new Set();
    const profileFields = {
        popupName: "fullName",
        popupEmail: "email",
        popupPhone: "phone",
        popupGender: "gender",
        popupDob: "dob",
        popupAddress: "address",
        popupPark: "park",
        popupHealth: "health"
    };
    let currentStatus = "pending";
    let requestVersion = 0;

    function approvalErrorMessage(error) {
        console.error("Could not update the member request", error);

        const code = String(error?.code || "").replace(/^functions\//, "");
        const messages = {
            "not-found": "The approval service or member record could not be found. Confirm Functions are deployed and reload requests.",
            "unavailable": "The approval service is unavailable. Check that Firebase Functions are deployed and try again.",
            "internal": "The approval function failed on the server. Check Firebase Console → Functions → setMemberApproval → Logs, and deploy the current functions code if an older version is running.",
            "permission-denied": "Only an approved Admin account can approve or reject member requests.",
            "unauthenticated": "Your sign-in expired. Sign out, sign in again as Admin, and retry.",
            "failed-precondition": "This request is no longer pending, or the member ID counter needs administrator maintenance."
        };

        return messages[code]
            || (error?.message ? `Could not update the request: ${error.message}` : "Could not update the request. Please try again.");
    }

    function requestLoadErrorMessage(error) {
        console.error("Could not load member requests", error);

        const code = String(error?.code || "").replace(/^firestore\//, "");
        if (code === "permission-denied") {
            return "Firestore denied access to the request list. Publish the current Firestore Rules and confirm this account is approved with the Admin role.";
        }
        if (code === "failed-precondition") {
            return "Firestore needs an index for this request query. Open the browser console for the index link, or deploy firestore.indexes.json.";
        }
        if (code === "unauthenticated") {
            return "Your sign-in expired. Sign out, sign in again, and reload the request list.";
        }
        if (code === "unavailable" || code === "deadline-exceeded") {
            return "Could not reach Firestore. Check your connection and select a request tab to retry.";
        }

        return `Could not load requests${code ? ` (${code})` : ""}. Select a tab to retry.`;
    }

    document.querySelector(".topBar p").textContent = user.role === "admin"
        ? "Review and approve requests across all parks."
        : `Review requests from ${locationNames.get(user.park) || user.park || "your park"}. Admins handle approvals.`;

    function openDetails(request) {
        for (const [id, field] of Object.entries(profileFields)) {
            document.getElementById(id).textContent = id === "popupPark"
                ? locationNames.get(request[field]) || request[field] || "—"
                : request[field] || "—";
        }
        renderProfilePhoto(document.getElementById("requestAvatar"), request.fullName, request.photoDataUrl);
        details.showModal();
    }

    function createCard(request) {
        const card = template.content.firstElementChild.cloneNode(true);
        const name = card.querySelector(".requestDetailsButton");
        const displayName = request.fullName || "Unnamed member";
        name.setAttribute("aria-label", `View ${displayName}’s registration details`);
        card.querySelector(".requestName").textContent = displayName;
        renderProfilePhoto(card.querySelector(".request-card-avatar"), displayName, request.photoDataUrl);
        name.addEventListener("click", () => openDetails(request));

        const approve = card.querySelector(".approveButton");
        const reject = card.querySelector(".rejectButton");
        const actions = card.querySelector(".requestActions");
        actions.hidden = user.role !== "admin" || currentStatus === "approved";
        reject.hidden = currentStatus !== "pending";
        approve.disabled = pendingUpdates.has(request.uid);
        reject.disabled = approve.disabled;
        approve.addEventListener("click", (event) => {
            event.stopPropagation();
            void saveRequest(request, "approved", [approve, reject]);
        });
        reject.addEventListener("click", (event) => {
            event.stopPropagation();
            void saveRequest(request, "rejected", [approve, reject]);
        });
        return card;
    }

    async function loadRequests() {
        const version = ++requestVersion;
        if (user.role === "host" && !user.park) {
            status.textContent = "Your account has no assigned park. Ask an administrator to assign one.";
            list.replaceChildren();
            return;
        }
        status.textContent = "Loading requests…";
        list.replaceChildren();
        list.setAttribute("aria-busy", "true");

        try {
            const requests = await getUsersByApprovalStatus(currentStatus, user.role === "host" ? user.park : null);
            if (version !== requestVersion) return;

            const cards = requests.map(createCard);
            list.replaceChildren(...cards);
            status.textContent = cards.length
                ? String(cards.length) + (cards.length === 1 ? " request found" : " requests found")
                : "No " + currentStatus + " requests.";
        } catch (error) {
            if (version === requestVersion) status.textContent = requestLoadErrorMessage(error);
        } finally {
            if (version === requestVersion) list.removeAttribute("aria-busy");
        }
    }

    async function saveRequest(request, nextStatus, buttons) {
        if (user.role !== "admin" || pendingUpdates.has(request.uid)) return;

        const verb = nextStatus === "approved" ? "Approve" : "Reject";
        const name = request.fullName || "this request";
        if (!window.confirm(verb + " " + name + "?")) return;

        pendingUpdates.add(request.uid);
        for (const button of buttons) button.disabled = true;
        actionStatus.textContent = "Updating request…";
        try {
            await updateApprovalStatus(request.uid, nextStatus);
            actionStatus.textContent = "Request " + nextStatus + ".";
        } catch (error) {
            actionStatus.textContent = approvalErrorMessage(error);
        } finally {
            pendingUpdates.delete(request.uid);
            await loadRequests();
        }
    }

    for (const tab of tabs) {
        tab.addEventListener("click", () => {
            currentStatus = tab.dataset.status;
            for (const item of tabs) {
                const selected = item === tab;
                item.classList.toggle("active", selected);
                item.setAttribute("aria-pressed", String(selected));
            }
            void loadRequests();
        });
    }

    document.getElementById("closePopupButton").addEventListener("click", () => details.close());
    details.addEventListener("click", (event) => {
        if (event.target === details) details.close();
    });

    void loadRequests();
}
