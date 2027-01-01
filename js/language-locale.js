let preference;
try { preference = localStorage.getItem("yogkaksha-language"); } catch { /* Use English. */ }
export const displayLocale = preference === "hi" ? "hi-IN" : "en-IN";

export function untranslatedOption(text, value) {
    const option = new Option(text, value);
    option.dataset.noTranslate = "";
    return option;
}
