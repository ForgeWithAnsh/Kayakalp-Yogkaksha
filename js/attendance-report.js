import { loadAttendanceRecords, loadMembers } from "./attendance-data.js";
import { getAttendanceStatus } from "./attendance-model.js";
import { getSessionDate } from "./date.js";

const byId = (id) => document.getElementById(id);
const months = Array.from({ length: 12 }, (_, index) =>
    new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, index, 1))));

async function loadMonth(year, month, park, role) {
    const members = await loadMembers({ park, role });
    const names = new Map(members.map((member) => [member.uid, member]));
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const records = [];
    for (let start = 1; start <= days; start += 6) {
        const batch = Array.from({ length: Math.min(6, days - start + 1) }, (_, index) => start + index);
        const results = await Promise.all(batch.map(async (day) => {
            const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            return { day, rows: await loadAttendanceRecords({ date, park }) };
        }));
        records.push(...results);
    }
    const present = new Map();
    for (const { day, rows } of records) {
        for (const record of rows) {
            if (getAttendanceStatus(record) !== "present") continue;
            const member = names.get(record.uid);
            if (!present.has(record.uid)) present.set(record.uid, {
                name: record.fullName || member?.fullName || record.memberId || member?.memberId || "Unknown member",
                days: []
            });
            present.get(record.uid).days.push(day);
        }
    }
    return [...present.values()].sort((a, b) => a.name.localeCompare(b.name, "en-IN"));
}

function wrapText(context, text, width) {
    const lines = [];
    let line = "";
    for (const word of String(text).split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (line && context.measureText(next).width > width) {
            lines.push(line);
            line = word;
        } else line = next;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
}

function drawPages(rows, title, scope) {
    const pages = [];
    let canvas, context, y;
    function newPage() {
        canvas = document.createElement("canvas");
        canvas.width = 1240;
        canvas.height = 1754;
        context = canvas.getContext("2d");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#173c2c";
        context.font = "bold 36px system-ui, sans-serif";
        context.fillText("Patanjali Kayakalp Yogkaksha", 64, 76);
        context.font = "bold 28px system-ui, sans-serif";
        context.fillText(title, 64, 122);
        context.font = "22px system-ui, sans-serif";
        context.fillText(scope, 64, 158);
        context.fillStyle = "#e4eee5";
        context.fillRect(64, 190, 1112, 48);
        context.fillStyle = "#173c2c";
        context.font = "bold 22px system-ui, sans-serif";
        context.fillText("S. no.", 78, 222);
        context.fillText("Name", 175, 222);
        context.fillText("Days present", 610, 222);
        y = 238;
        pages.push(canvas);
    }
    newPage();
    rows.forEach((row, index) => {
        context.font = "22px system-ui, sans-serif";
        const names = wrapText(context, row.name, 415);
        const days = wrapText(context, row.days.join(", "), 545);
        const height = Math.max(names.length, days.length) * 30 + 20;
        if (y + height > 1670) newPage();
        context.font = "22px system-ui, sans-serif";
        context.fillStyle = "#172c22";
        context.fillText(String(index + 1), 78, y + 30);
        names.forEach((line, n) => context.fillText(line, 175, y + 30 + n * 30));
        days.forEach((line, n) => context.fillText(line, 610, y + 30 + n * 30));
        y += height;
        context.fillStyle = "#d4ded6";
        context.fillRect(64, y - 1, 1112, 1);
    });
    pages.forEach((page, index) => {
        const ctx = page.getContext("2d");
        ctx.fillStyle = "#52665a";
        ctx.font = "18px system-ui, sans-serif";
        ctx.fillText(`Page ${index + 1} of ${pages.length}`, 64, 1710);
    });
    return pages;
}

async function makePdf(rows, title, scope) {
    const pages = drawPages(rows, title, scope);
    const encoder = new TextEncoder();
    const chunks = [];
    const offsets = [0];
    let size = 0;
    const write = (value) => {
        const bytes = typeof value === "string" ? encoder.encode(value) : value;
        chunks.push(bytes);
        size += bytes.length;
    };
    const object = (id, body) => {
        offsets[id] = size;
        write(`${id} 0 obj\n${body}\nendobj\n`);
    };
    write("%PDF-1.4\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
    for (let i = 0; i < pages.length; i++) {
        const id = 3 + i * 3;
        const image = await new Promise((resolve, reject) => pages[i].toBlob(
            (blob) => blob ? resolve(blob) : reject(new Error("Could not render PDF.")), "image/jpeg", 0.92));
        const bytes = new Uint8Array(await image.arrayBuffer());
        object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
        offsets[id + 1] = size;
        write(`${id + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
        write(bytes);
        write("\nendstream\nendobj\n");
        const commands = "q 595.28 0 0 841.89 0 0 cm /Im0 Do Q";
        object(id + 2, `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`);
    }
    const xref = size;
    write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (const offset of offsets.slice(1)) write(`${String(offset).padStart(10, "0")} 00000 n \n`);
    write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: "application/pdf" });
}

export function initializeAttendanceReport(user, getPark, getScope) {
    if (!["admin", "host"].includes(user.role)) return;
    const open = byId("attendance-report-open");
    const dialog = byId("attendance-report");
    const year = byId("attendance-report-year");
    const month = byId("attendance-report-month");
    const preview = byId("attendance-report-preview");
    const download = byId("attendance-report-download");
    const status = byId("attendance-report-status");
    const body = byId("attendance-report-rows");
    const [currentYear, currentMonth] = getSessionDate().split("-").map(Number);
    let report = null;
    year.replaceChildren(...Array.from({ length: currentYear - 1899 }, (_, i) =>
        new Option(String(currentYear - i), String(currentYear - i))));
    month.replaceChildren(...months.map((name, i) => new Option(name, String(i))));
    open.hidden = false;
    function invalidate() {
        report = null;
        download.disabled = true;
        body.replaceChildren();
        status.textContent = "Select a month and year, then show the preview.";
    }
    async function showPreview() {
        invalidate();
        const selectedYear = Number(year.value);
        const selectedMonth = Number(month.value);
        if (selectedYear === currentYear && selectedMonth >= currentMonth) {
            status.textContent = "Choose the current month or an earlier month.";
            if (selectedMonth > currentMonth - 1) return;
        }
        const park = getPark();
        const scope = getScope();
        preview.disabled = year.disabled = month.disabled = true;
        status.textContent = "Loading monthly attendance…";
        try {
            const rows = await loadMonth(selectedYear, selectedMonth, park, user.role);
            report = { rows, title: `${months[selectedMonth]} ${selectedYear}`, scope, year: selectedYear, month: selectedMonth };
            body.replaceChildren(...rows.map((row, index) => {
                const tr = document.createElement("tr");
                for (const value of [index + 1, row.name, row.days.join(", ")]) {
                    const cell = document.createElement("td");
                    cell.textContent = value;
                    tr.append(cell);
                }
                return tr;
            }));
            status.textContent = rows.length ? `${rows.length} members with at least one present day.` : "No present attendance found for this month.";
            download.disabled = !rows.length;
        } catch (error) {
            status.textContent = `Could not load the report${error.code ? ` (${error.code})` : ""}. Try again.`;
        } finally { preview.disabled = year.disabled = month.disabled = false; }
    }
    open.addEventListener("click", () => {
        year.value = String(currentYear);
        month.value = String(currentMonth - 1);
        byId("attendance-report-scope").textContent = getScope();
        dialog.showModal();
        void showPreview();
    });
    year.addEventListener("change", invalidate);
    month.addEventListener("change", invalidate);
    preview.addEventListener("click", () => void showPreview());
    byId("attendance-report-close").addEventListener("click", () => dialog.close());
    download.addEventListener("click", async () => {
        if (!report) return;
        const selected = report;
        download.disabled = true;
        try {
            const blob = await makePdf(selected.rows, selected.title, selected.scope);
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `attendance-${selected.year}-${String(selected.month + 1).padStart(2, "0")}.pdf`;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 10000);
        } catch {
            status.textContent = "Could not create the PDF. Try again.";
        } finally { download.disabled = !report; }
    });
}
