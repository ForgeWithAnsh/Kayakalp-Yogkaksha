import { geoapifyApiKey } from "./maps-config.js";

function getDevicePosition() {
    return new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true, timeout: 12000, maximumAge: 60000
        });
    });
}

async function lookupAddress({ latitude, longitude }) {
    const url = new URL("https://api.geoapify.com/v1/geocode/reverse");
    url.search = new URLSearchParams({ lat: latitude, lon: longitude, apiKey: geoapifyApiKey, format: "json" });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch(url, { signal: controller.signal, credentials: "omit" });
        if (!response.ok) throw new Error("Address lookup failed.");
        const data = await response.json();
        return data.results?.[0]?.formatted || "";
    } finally {
        window.clearTimeout(timeout);
    }
}

export function bindCurrentLocationButton(buttonId, fieldId, statusId) {
    const button = document.getElementById(buttonId);
    const field = document.getElementById(fieldId);
    const status = statusId ? document.getElementById(statusId) : null;
    if (!button || !field) return;
    const originalLabel = button.textContent;
    const report = (message) => { if (status) status.textContent = message; };
    button.addEventListener("click", async () => {
        if (!geoapifyApiKey) {
            report("Address lookup is not configured yet. Please enter your address manually.");
            return;
        }
        if (!navigator.geolocation) {
            report("Location is unavailable in this browser.");
            return;
        }
        if (field.value.trim() && !window.confirm("Replace your current address with the address found for your location?")) return;
        const previousValue = field.value;
        button.disabled = true;
        button.classList.add("location-loading");
        button.setAttribute("aria-busy", "true");
        button.textContent = "Finding location…";
        report("Getting your location…");
        try {
            const { coords } = await getDevicePosition();
            button.textContent = "Finding address…";
            report("Looking up your address…");
            const address = await lookupAddress(coords);
            if (!address) throw new Error("No address found.");
            if (field.value !== previousValue) {
                report("Your address changed while looking up the location. Your edits were kept.");
                return;
            }
            field.value = address;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
            report("Address added. Please check it and add your house number if needed.");
        } catch (error) {
            report(error.code === 1
                ? "Location permission was denied. Allow it in your browser settings and try again."
                : "Could not look up your address. Please enter it manually or try again.");
        } finally {
            button.disabled = false;
            button.classList.remove("location-loading");
            button.removeAttribute("aria-busy");
            button.textContent = originalLabel;
        }
    });
}
