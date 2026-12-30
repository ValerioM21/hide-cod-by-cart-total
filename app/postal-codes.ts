// Reading postal codes typed, pasted or uploaded by the merchant. Used by
// the form in the browser (live count, CSV) and by the server (validation),
// so both read a list the same way.

// The codes are stored as one text, sorted and separated by spaces:
// "110001 4000*". A metafield over 10,000 bytes never reaches the Function;
// the rest is left for the other fields of the rule. About 1,400 Indian
// PIN codes fit.
export const MAX_ZIP_LIST_LENGTH = 9_900;

const EXACT_CODE = /^(?=.*\d)[A-Z0-9]{3,10}$/; // every real code has a digit
const PREFIX = /^[A-Z0-9]{1,9}\*$/; // "1100*": all codes starting with 1100

export type ZipList = { codes: string[]; invalid: string[] };

// Same rule as normalizeZip in the Function: "110 001" -> "110001",
// "sw1a-1aa" -> "SW1A1AA", US ZIP+4 "10001-1234" -> "10001".
export function normalizeZip(value: string): string {
  return value
    .trim()
    .replace(/^(\d{5})-\d{4}$/, "$1")
    .replace(/[\s-]+/g, "")
    .toUpperCase();
}

// "110001-110096" would read as one long code, "1010-1090" as a wrong one.
function isRange(value: string): boolean {
  const parts = /^(\d{4,})\s*-\s*(\d{4,})$/.exec(value);
  return parts !== null && parts[1].length === parts[2].length;
}

// Commas, semicolons, tabs or new lines separate codes. Spaces do not,
// because many codes contain one ("SW1A 1AA", "110 001"), unless every
// piece is a complete number ("110001 110002").
export function parseZipCodes(text: string): ZipList {
  const codes = new Set<string>();
  const invalid = new Set<string>();
  for (const part of text.split(/[,;\t\r\n]+/)) {
    const value = part.trim();
    if (value === "") {
      continue;
    }
    const pieces = /^\d{4,}\*?(\s+\d{4,}\*?)+$/.test(value)
      ? value.split(/\s+/)
      : [value];
    for (const piece of pieces) {
      const code = normalizeZip(piece);
      if (!isRange(piece) && (EXACT_CODE.test(code) || PREFIX.test(code))) {
        codes.add(code);
      } else {
        invalid.add(piece);
      }
    }
  }
  return { codes: [...codes], invalid: [...invalid] };
}

// Numeric codes with fewer digits than the longest one in the list, such as
// 7100 next to 20121: often 07100 after Excel removed the zero. They are only
// pointed out, never corrected, because 7100 is a real code elsewhere.
export function findShortCodes(codes: string[]): string[] {
  const numeric = codes.filter((code) => /^\d+$/.test(code));
  const longest = numeric.reduce((max, code) => Math.max(max, code.length), 0);
  return numeric.filter((code) => code.length < longest);
}

// Sorted by character code, the order the Function's search relies on:
// no localeCompare here.
export function joinZipCodes(codes: string[]): string {
  return [...codes].sort().join(" ");
}

const ZIP_HEADER =
  /(^|[^a-z])(pin|zip|cap|plz)([^a-z]|$)|(pin|zip|post)[ _-]?codes?|postal|postcode/i;

function splitCsvLine(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
    } else if (char === separator && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  return [...cells, cell.trim()];
}

// Takes the codes out of a CSV file. With several columns only the one
// titled "Pincode", "ZIP", "Postal code"... is read: phone numbers or
// weights in the others could pass for codes. Returns null when it is not
// clear which column to read, rather than guessing.
export function readZipCsv(text: string): ZipList | null {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  const first = lines[0] ?? "";
  const separator = [";", "\t", ","].find((char) => first.includes(char)) ?? ",";
  const rows = lines.map((line) => splitCsvLine(line, separator));

  const column = (rows[0] ?? []).findIndex((cell) => ZIP_HEADER.test(cell));
  if (column !== -1) {
    return parseZipCodes(
      rows.slice(1).map((row) => row[column] ?? "").join("\n"),
    );
  }

  const list = parseZipCodes(rows.flat().join("\n"));
  const oneColumn = rows.every((row) => row.length === 1);
  return oneColumn || list.invalid.length === 0 ? list : null;
}

// "PINCODE, 12 and 3 more": for the messages about what was not read.
export function describeInvalid(invalid: string[]): string {
  const shown = invalid
    .slice(0, 5)
    .map((item) => (item.length > 20 ? `${item.slice(0, 20)}…` : item))
    .join(", ");
  return invalid.length > 5 ? `${shown} and ${invalid.length - 5} more` : shown;
}
