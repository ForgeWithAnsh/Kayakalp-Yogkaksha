export function describeFirebaseFailure(error) {
    const code = typeof error?.code === "string" && /^[a-z0-9/-]{1,80}$/.test(error.code)
        ? error.code : "";
    const messages = {
        "storage/unauthorized": "Storage denied access. Check your upload permission.",
        "storage/unauthenticated": "Sign in again before uploading.",
        "storage/quota-exceeded": "Storage quota was exceeded. Contact the project administrator.",
        "storage/retry-limit-exceeded": "The upload timed out. Check your connection and try again.",
        "storage/canceled": "The upload was canceled.",
        "permission-denied": "The database denied the save. Check your permissions.",
        "unavailable": "The database is unavailable. Try again shortly."
    };
    return (messages[code] || "Please try again or contact the administrator.")
        + (code ? ` (${code})` : "");
}
