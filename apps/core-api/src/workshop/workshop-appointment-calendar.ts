/** The calendar file (RFC 5545) attached to the appointment mails (AUT-4132). Pure. */

const DURATION_MS = 30 * 60_000;
const MAX_LINE_OCTETS = 75;

export interface AppointmentCalendarInput {
  uid: string;
  startAt: Date;
  summary: string;
  location: string | null;
  description: string | null;
  /** When the mail is written. A later mail has a higher SEQUENCE, so it replaces the entry of the same UID. */
  now: Date;
}

/** One entry per visit: a move keeps the UID, the next visit of a car that left (AUT-4621) gets its own. */
export function appointmentCalendarUid(
  orderId: string,
  carWithCustomerSince: Date | null | undefined,
): string {
  const visit = carWithCustomerSince
    ? `-${carWithCustomerSince.getTime()}`
    : '';
  return `workshop-${orderId}${visit}@autocore`;
}

export function buildAppointmentCalendar(
  input: AppointmentCalendarInput,
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AutoCore//Workshop//DE',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.uid}`,
    `SEQUENCE:${Math.floor(input.now.getTime() / 1000)}`,
    `DTSTAMP:${utcStamp(input.now)}`,
    `DTSTART:${utcStamp(input.startAt)}`,
    `DTEND:${utcStamp(new Date(input.startAt.getTime() + DURATION_MS))}`,
    `SUMMARY:${escapeText(input.summary)}`,
    ...(input.location ? [`LOCATION:${escapeText(input.location)}`] : []),
    ...(input.description
      ? [`DESCRIPTION:${escapeText(input.description)}`]
      : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

function utcStamp(instant: Date): string {
  return instant.toISOString().replace(/[-:]|\.\d{3}/g, '');
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Lines longer than 75 octets continue on the next line after one space; characters are never split. */
function foldLine(line: string): string {
  const parts = [''];
  let octets = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char, 'utf8');
    if (octets + size > MAX_LINE_OCTETS) {
      parts.push(' ');
      octets = 1;
    }
    parts[parts.length - 1] += char;
    octets += size;
  }
  return parts.join('\r\n');
}
