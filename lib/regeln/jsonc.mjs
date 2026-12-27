// JSON mit Kommentaren und Kommas am Ende, wie VS Code es liest. Nur zerlegen, nie auswerten.
// Offene Zeichenketten und Kommentare laufen bis zum Ende: Sonst sucht die Regex bei präparierten Dateien von jedem Zeichen aus neu.
const KOMMENTAR = /("(?:[^"\\]|\\[\s\S])*(?:"|\\?$))|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
const KOMMA_AM_ENDE = /("(?:[^"\\]|\\[\s\S])*(?:"|\\?$))|,(?=\s*[}\]])/g;

/** Text → Wert, oder undefined, wenn er auch mit dieser Nachsicht kein JSON ist. */
export function leseJsonc(text) {
  try {
    const wert = JSON.parse(String(text).replace(/^\ufeff/, '').replace(KOMMENTAR, (t, s) => s ?? ' ').replace(KOMMA_AM_ENDE, (t, s) => s ?? ''));
    JSON.stringify(wert); // zu tief verschachtelt? Dann lieber „nicht lesbar“ als ein Absturz weiter hinten.
    return wert;
  } catch { return undefined; }
}

export const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
