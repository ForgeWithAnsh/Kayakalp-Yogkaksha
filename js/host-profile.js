export function ageOnDate(birthday, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday ?? "") || birthday > today) return null;
    return Number(today.slice(0, 4)) - Number(birthday.slice(0, 4)) -
        Number(today.slice(5) < birthday.slice(5));
}

export function hostExperienceMonths(host, today) {
    if (!Number.isInteger(host.experienceMonths) || !/^\d{4}-\d{2}-\d{2}$/.test(host.experienceSince ?? "")) {
        return null;
    }
    const [startYear, startMonth, startDay] = host.experienceSince.split("-").map(Number);
    const [year, month, day] = today.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const elapsed = (year - startYear) * 12 + month - startMonth - Number(day < Math.min(startDay, lastDay));
    return host.experienceMonths + Math.max(0, elapsed);
}

export function formatHostExperience(months) {
    const years = Math.floor(months / 12);
    const remaining = months % 12;
    const parts = [];
    if (years) parts.push(years + (years === 1 ? " year" : " years"));
    if (remaining || !years) parts.push(remaining + (remaining === 1 ? " month" : " months"));
    return parts.join(" and ");
}
