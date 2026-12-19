export function bindCurrentLocationButton(buttonId, fieldId, statusId) {
    const button = document.getElementById(buttonId);
    const field = document.getElementById(fieldId);
    const status = statusId ? document.getElementById(statusId) : null;
    if (!button || !field) return;

    button.addEventListener("click", () => {
        if (!navigator.geolocation) {
            if (status) status.textContent = "Location is unavailable in this browser.";
            return;
        }
        button.disabled = true;
        if (status) status.textContent = "Getting your location…";
        navigator.geolocation.getCurrentPosition(({ coords }) => {
            const point = `Latitude ${coords.latitude.toFixed(5)}, longitude ${coords.longitude.toFixed(5)}`;
            field.value = point;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
            if (status) status.textContent = "Current coordinates added. You can edit the address field.";
            button.disabled = false;
        }, (error) => {
            if (status) status.textContent = error.code === error.PERMISSION_DENIED
                ? "Location permission was denied. Allow it in your browser settings and try again."
                : "Could not get your location. Check the device setting and try again.";
            button.disabled = false;
        }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
    });
}
