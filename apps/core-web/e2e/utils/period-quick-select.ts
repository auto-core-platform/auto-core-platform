// Fixed browser clock so quick picks never depend on the real "today" (AUT-1293).
export const PICK_NOW = new Date(2026, 5, 15, 12, 0, 0);

/** `dd.MM.yyyy` as typed in DateField; month overflow (-1, 12) rolls over like Date. */
export const dotted = (year: number, monthIndex: number, day: number) => {
  const date = new Date(year, monthIndex, day);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
};

export const monthEnd = (year: number, monthIndex: number) => new Date(year, monthIndex + 1, 0).getDate();
