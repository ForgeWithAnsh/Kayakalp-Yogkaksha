const messages = new Map([
    ["auth/unauthorized-domain", "Firebase is rejecting this website domain. Check Authentication → Settings → Authorized domains."],
    ["auth/operation-not-allowed", "Google sign-in is disabled for this Firebase project."],
    ["auth/invalid-oauth-client-id", "Firebase's Google OAuth client is invalid. Check the Google provider configuration in Firebase."],
    ["auth/popup-blocked", "Your browser blocked the Google sign-in popup. Allow pop-ups for this site and try again."],
    ["auth/popup-closed-by-user", "The Google sign-in window closed before sign-in finished."],
    ["auth/cancelled-popup-request", "Another sign-in window is already open. Finish or close it, then try again."],
    ["auth/account-exists-with-different-credential", "This email already uses another sign-in method. Sign in with that method first."],
    ["auth/network-request-failed", "The sign-in request could not reach Firebase. Check your connection and try again."],
    ["auth/web-storage-unsupported", "This browser is blocking the storage needed for Google sign-in. Allow site data and try again."],
    ["permission-denied", "Google sign-in succeeded, but Firebase denied access to your profile. Contact the organizer."],
    ["profile/missing", "Google sign-in succeeded, but this account has no profile yet. Continue through registration."]
]);

export function googleAuthErrorMessage(error) {
    return messages.get(error?.code)
        ?? `Google sign-in failed (${error?.code || "unknown error"}). Please share this code with the organizer.`;
}
