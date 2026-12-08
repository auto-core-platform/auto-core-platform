const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }

/** `anwesenheit_<employee>_<day>.csv`, e.g. anwesenheit_thomas-brunner_2026-12-05.csv. */
export function getAttendanceCsvFileName(employeeName: string | undefined, day: string): string {
  const slug = (employeeName ?? '')
    .toLowerCase()
    .replace(/[äöüß]/g, (char) => UMLAUTS[char] ?? char)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `anwesenheit_${slug || 'mitarbeiter'}_${day}.csv`
}
