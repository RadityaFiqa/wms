/**
 * Calendar helpers on local YYYY-MM-DD strings, which compare correctly as text.
 */
const pad = (n: number) => String(n).padStart(2, "0");

export const toDateString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(value: string, days: number): string {
  const d = parseDate(value);
  d.setDate(d.getDate() + days);
  return toDateString(d);
}

/** First day of the month, `months` away from the month of the date */
export function monthStart(value: string, months = 0): string {
  const d = parseDate(value);
  return toDateString(new Date(d.getFullYear(), d.getMonth() + months, 1));
}

/** Last day of the month, `months` away from the month of the date */
export const monthEnd = (value: string, months = 0) => addDays(monthStart(value, months + 1), -1);

/** Days of the month in weeks starting on Monday; null for days of other months */
export function monthDays(month: string): (string | null)[] {
  const first = monthStart(month);
  const offset = (parseDate(first).getDay() + 6) % 7;
  const count = parseDate(monthEnd(first)).getDate();
  return [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: count }, (_, i) => addDays(first, i)),
  ];
}

export const formatDate = (value: string, options?: Intl.DateTimeFormatOptions) =>
  parseDate(value).toLocaleDateString("id-ID", options ?? { day: "2-digit", month: "short", year: "numeric" });
