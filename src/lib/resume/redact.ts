const email = /[\p{L}\p{N}._%+-]+\s*@\s*[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const url = /(?:\b(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>"']+|\b(?:[a-z\d-]+\.)+(?:com|org|net|io|dev|me|co|in|uk|edu|info|app|ai|pro|site|tech|xyz|ca|au|de|fr)(?![\w-])(?:[/?#][^\s<>"']*)?)/gi;
const phone = /(?<!\w)(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{2,5})[ .-]?\d(?:[\d .-]*\d)?(?:[ \t]*(?:x|ext\.?)[ \t]*\d{1,6})?(?!\w)/gi;
const street = /^(?:\s*(?:address|location)\s*:|\s*(?:\d+[a-z]?\s+|(?:flat|unit|apt|suite)\s+#?\w+[ ,]+).+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|terrace|place|sector)\b)/i;
const name = /^\p{Lu}[\p{L}\p{M}'’-]*(?:\s+\p{Lu}[\p{L}\p{M}'’.-]*){1,4}$/u;

function normalize(text: string) {
  return text.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/[\u200B-\u200D\uFEFF]/g, '');
}

function redactLine(line: string) {
  if (street.test(line)) return '';
  return line.replace(email, '').replace(url, '').replace(phone, (match) => {
    const number = match.split(/(?:x|ext\.?)[ \t]*\d+$/i)[0];
    return number.replace(/\D/g, '').length >= 7 ? '' : match;
  });
}

export function hasContactDetails(text: string): boolean {
  return normalize(text).split(/\r?\n/).some((line) => redactLine(line) !== line);
}

export function redactContact(text: string): string {
  const lines = normalize(text).split(/\r?\n/);
  const header = lines.findIndex((line) => line.trim() && !/^(resume|cv|curriculum vitae)$/i.test(line.trim()));

  // This header heuristic cannot reliably identify names elsewhere or in every format.
  return lines.map((line, index) => {
    const cleaned = redactLine(line);
    if (index === header && name.test(cleaned.trim().replace(/[|·, -]+$/, ''))) return '';
    return cleaned;
  }).join('\n').trim();
}
