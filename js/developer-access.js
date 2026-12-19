export const developerEmail = "forgewithansh@gmail.com";

export function isDeveloperEmail(email) {
    return typeof email === "string" && email.trim().toLowerCase() === developerEmail;
}
