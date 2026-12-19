import { loginUser, loginWithGoogle } from "./firebase.js";
import { loadCurrentUser, routeAccount } from "./session.js";
import { setSubmitBusy, setupPasswordVisibility } from "./account-form.js";

const byId = (id) => document.getElementById(id);
const email = byId("emailInput");
const password = byId("passwordInput");
const submit = byId("loginButton");
const status = byId("loginError");

const loginMessages = new Map([
    ["auth/invalid-credential", "Incorrect email or password."],
    ["auth/user-not-found", "Incorrect email or password."],
    ["auth/wrong-password", "Incorrect email or password."],
    ["auth/invalid-email", "Enter a valid email address."],
    ["auth/user-disabled", "This account is disabled. Contact the organizer."],
    ["auth/operation-not-allowed", "Email and password sign-in is disabled. Contact the organizer."],
    ["auth/unauthorized-domain", "Sign-in is unavailable on this website. Contact the organizer."],
    ["auth/too-many-requests", "Too many attempts. Try again later."],
    ["auth/network-request-failed", "Check your connection and try again."],
    ["profile/missing", "Your registration is incomplete. Return to registration to finish it."],
    ["permission-denied", "Sign-in succeeded, but we couldn’t access your profile. Contact the organizer."]
]);

setupPasswordVisibility(byId("togglePassword"), password);

byId("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;

    setSubmitBusy(submit, true);
    status.textContent = "";
    try {
        await loginUser(email.value.trim(), password.value);
        routeAccount(await loadCurrentUser({ refresh: true }));
    } catch (error) {
        console.warn("Login failed", error.code ?? "unknown");
        status.textContent = loginMessages.get(error.code) ?? "We couldn’t sign you in. Try again.";
    } finally {
        setSubmitBusy(submit, false);
    }
});

byId("forgotPasswordButton").addEventListener("click", () => {
    const destination = new URL("forgot-password.html", location.href);
    location.assign(destination);
});
byId("googleLoginButton").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    status.textContent = "";
    try {
        await loginWithGoogle();
        try {
            routeAccount(await loadCurrentUser({ refresh: true }));
        } catch (error) {
            if (error.code !== "profile/missing") throw error;
            location.assign("signup.html?google=1");
        }
    } catch (error) {
        console.warn("Google sign-in failed", error.code ?? "unknown");
        status.textContent = error.code === "auth/unauthorized-domain"
            ? "Google sign-in is not enabled for this website yet. Contact the organizer."
            : "We couldn’t sign you in with Google. Try again.";
    } finally {
        button.disabled = false;
    }
});
byId("createAccountButton").addEventListener("click", () => location.assign("signup.html"));
