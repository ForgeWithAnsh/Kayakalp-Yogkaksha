import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { hindi, translate } from "../js/language-strings.js";

test("approved Hindi terminology and English fallback", () => {
    assert.equal(translate("Wellness Log", "hi"), "स्वास्थ्य रिकॉर्ड");
    assert.equal(translate("Attendance", "hi"), "उपस्थिति");
    assert.equal(translate("Daily Routine", "hi"), "दैनिक दिनचर्या");
    assert.equal(translate("Yoga Abhyas", "hi"), "योग अभ्यास");
    assert.equal(translate("Patanjali Kayakalp Yogkaksha", "hi"), "पतंजलि कायाकल्प योगकक्षा");
    assert.equal(translate("Attendance", "en"), "Attendance");
    assert.equal(translate("A member's message", "hi"), "A member's message");
    assert.ok(hindi.size > 500);
});

test("interface templates preserve member-provided names", () => {
    assert.equal(translate("Delete the tutorial video for Tree?", "hi"), "Tree का ट्यूटोरियल वीडियो हटाएँ?");
});

test("every app page loads the shared language module", () => {
    const pages = ["index.html", ...readdirSync("pages").filter((file) => file.endsWith(".html")).map((file) => "pages/" + file)];
    for (const page of pages) {
        assert.match(readFileSync(page, "utf8"), /src="(?:\.\.\/)?js\/language\.js"/, page);
    }
});
