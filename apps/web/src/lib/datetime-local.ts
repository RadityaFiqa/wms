/** Value for <input type="datetime-local"> in the browser's time zone (YYYY-MM-DDTHH:mm) */
export function toDateTimeLocal(value: Date | string): string {
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
