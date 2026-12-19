import { renderProfilePhoto } from "./profile-photo.js";
import { getPersonalAttendance } from "./app-data.js";
import { checkSession, goToPage } from "./session.js";
import { calculateProgress } from "./statistics.js";
import { getLocationName } from "./locations.js";

const user = await checkSession().catch(() => null);
if (user) initializeProfile(user);

function initializeProfile(profile) {
    const byId = (id) => document.getElementById(id);
    document.querySelector(".profile-card-large").dataset.profileRole = profile.role || "member";
    renderProfilePhoto(byId("profilePhoto"), profile.fullName, profile.photoDataUrl);
    const fields = {
        profileFullName: profile.fullName,
        profileMemberId: profile.memberId && "Member ID: " + profile.memberId,
        profileRole: "Role: " + (profile.role || "member").replace(/^./, (letter) => letter.toUpperCase()),
        profileAge: ageOn(new Date(), profile.dob),
        profileGender: profile.gender,
        profileDob: profile.dob,
        profilePhone: profile.phone,
        profileEmail: profile.email,
        profileAddress: profile.address,
        profilePark: profile.park
    };
    for (const [id, value] of Object.entries(fields)) byId(id).textContent = value ?? "—";
    getLocationName(profile.park).then((name) => { byId("profilePark").textContent = name || "—"; }).catch(() => {});

    byId("backButton").addEventListener("click", () => goToPage("../index.html"));
    byId("editProfileButton").addEventListener("click", () => goToPage("../pages/edit-profile.html"));

    getPersonalAttendance(profile).then((rows) => {
        const stats = calculateProgress(rows);
        byId("totalAttendance").textContent = stats.totalSessions;
        byId("currentStreak").textContent = stats.currentStreak;
    }).catch(() => {
        byId("profileStatsStatus").textContent = "Attendance is temporarily unavailable.";
    });
}

function ageOn(today, value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) return null;
    const [year, month, day] = value.split("-").map(Number);
    const hasBirthday = today.getMonth() + 1 > month || (today.getMonth() + 1 === month && today.getDate() >= day);
    const age = today.getFullYear() - year - Number(!hasBirthday);
    return age >= 0 ? age : null;
}
