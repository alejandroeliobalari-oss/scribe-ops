/**
 * Reads Humanity CSV rows through a column mapping into typed rows. Pure.
 * Blocked columns (patient-like or notes headers) are never read, even if mapped.
 */
import { isBlockedHeader, parseCsv, personKey, type HumanityMapping } from "@scribe-ops/shared";
import { EMAIL_RE, parseSheetDate } from "../sheets/values";

export interface EmployeeRow {
  row: number;
  name: string;
  email: string | null;
  phone: string | null;
  sites: string[];
  startDate: string | null;
}

export interface ShiftRow {
  row: number;
  /** Local date the Shift starts on. */
  date: string;
  start: string;
  end: string;
  employee: string | null;
  employeeEmail: string | null;
  provider: string;
  site: string | null;
}

export interface ReadResult<T> {
  rows: T[];
  problems: { row: number; label: string; detail: string }[];
}

/** "9:00 AM", "9am", "09:00", "9:00a", "21:30:00", "0900" -> "HH:MM"; null if unreadable. */
export function parseTime(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\./g, "");
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?(?::\d{2})?\s*(a|am|p|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  const ap = m[3];
  if (!m[2] && !ap && m[1]!.length <= 2 && h > 24) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap.startsWith("p") && h !== 12) h += 12;
    if (ap.startsWith("a") && h === 12) h = 0;
  }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** A date and/or time in one cell: "12/18/2026 9:00 AM", "2026-12-18T09:00", "Dec 18, 2026 9am", or just a time. */
export function parseDateTime(raw: string): { date: string | null; time: string | null } {
  const s = raw.trim().replace(/T/, " ");
  const t = parseTime(s);
  if (t) return { date: null, time: t };
  const m = s.match(/^(.*?)[\s,]+(\d{1,2}(?::\d{2}){0,2}\s*(?:[ap]\.?m?\.?)?)$/i);
  if (m) {
    const date = parseSheetDate(m[1]!.replace(/,$/, ""));
    const time = parseTime(m[2]!);
    if (date && time) return { date, time };
  }
  return { date: parseSheetDate(s), time: null };
}

function reader(header: string[], mapping: HumanityMapping) {
  return (cells: string[], key: string): string => {
    const i = mapping[key];
    if (i === undefined || i === null || i >= header.length || isBlockedHeader(header[i] ?? "")) return "";
    return (cells[i] ?? "").trim();
  };
}

export function readCsv(csv: string): { header: string[]; body: string[][] } {
  const [header = [], ...body] = parseCsv(csv);
  return { header, body };
}

export function readEmployees(csv: string, mapping: HumanityMapping): ReadResult<EmployeeRow> {
  const { header, body } = readCsv(csv);
  const get = reader(header, mapping);
  const out: ReadResult<EmployeeRow> = { rows: [], problems: [] };
  body.forEach((cells, i) => {
    const row = i + 2;
    const name = get(cells, "name") || [get(cells, "firstName"), get(cells, "lastName")].filter(Boolean).join(" ");
    const emailRaw = get(cells, "email").toLowerCase();
    const label = name || emailRaw || `Row ${row}`;
    if (!name) return out.problems.push({ row, label, detail: "No name" });
    if (emailRaw && !EMAIL_RE.test(emailRaw)) return out.problems.push({ row, label, detail: `"${emailRaw}" is not an email address` });
    const start = get(cells, "startDate");
    out.rows.push({
      row,
      name,
      email: emailRaw || null,
      phone: get(cells, "phone") || null,
      sites: get(cells, "sites").split(/[,;|]/).map((s) => s.trim()).filter(Boolean),
      startDate: start ? parseSheetDate(start) ?? parseDateTime(start).date : null,
    });
  });
  return out;
}

export function readShifts(csv: string, mapping: HumanityMapping): ReadResult<ShiftRow> {
  const { header, body } = readCsv(csv);
  const get = reader(header, mapping);
  const out: ReadResult<ShiftRow> = { rows: [], problems: [] };
  body.forEach((cells, i) => {
    const row = i + 2;
    const provider = get(cells, "provider");
    const employee = get(cells, "employee");
    const label = [provider, get(cells, "date"), get(cells, "start")].filter(Boolean).join(" · ") || `Row ${row}`;
    if (!provider) return out.problems.push({ row, label, detail: "No provider" });
    const start = parseDateTime(get(cells, "start"));
    const end = parseDateTime(get(cells, "end"));
    const dateCell = get(cells, "date");
    const date = start.date ?? (dateCell ? parseDateTime(dateCell).date : null);
    if (!date) return out.problems.push({ row, label, detail: "Can't read the date" });
    if (!start.time || !end.time) return out.problems.push({ row, label, detail: "Can't read the start or end time" });
    // Humanity lists open shifts with an empty employee or a placeholder like "Open Shift".
    const isOpen = !employee || /^(open|open shift|unassigned|none|-+)$/i.test(employee);
    out.rows.push({
      row,
      date,
      start: start.time,
      end: end.time,
      employee: isOpen ? null : employee,
      employeeEmail: isOpen ? null : get(cells, "employeeEmail").toLowerCase() || null,
      provider,
      site: get(cells, "site") || null,
    });
  });
  return out;
}

/**
 * Finds the one record a free-text name points at: the same name (ignoring titles, order,
 * punctuation), or, when the text holds more than a name (Humanity Positions like
 * "Dr. Ann Lee - Main Clinic"), the single record all of whose name words appear in it.
 */
export function matchName<T extends { name: string }>(text: string, records: readonly T[]): T | null {
  const key = personKey(text);
  if (!key) return null;
  const sorted = key.split(" ").sort().join(" ");
  const exact = records.filter((r) => personKey(r.name).split(" ").sort().join(" ") === sorted);
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const words = new Set(key.split(" "));
  const within = records.filter((r) => {
    const w = personKey(r.name).split(" ").filter(Boolean);
    return w.length > 0 && w.every((x) => words.has(x));
  });
  if (within.length === 1) return within[0]!;
  // Prefer the longest name when one is a strict superset of the others ("Ann Lee" over "Lee").
  if (within.length > 1) {
    const best = [...within].sort((a, b) => personKey(b.name).length - personKey(a.name).length);
    const top = personKey(best[0]!.name).split(" ");
    if (best.slice(1).every((r) => personKey(r.name).split(" ").every((x) => top.includes(x)))) return best[0]!;
  }
  return null;
}
