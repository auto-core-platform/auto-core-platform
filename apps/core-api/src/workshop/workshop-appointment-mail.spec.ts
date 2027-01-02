import { describe, expect, it } from 'vitest';
import {
  appointmentCalendarUid,
  buildAppointmentCalendar,
} from './workshop-appointment-calendar.js';
import {
  appointmentGreeting,
  appointmentReason,
  formatAppointmentLabel,
  workshopAddress,
} from './workshop-appointment-mail.js';

const AT = new Date('2026-12-10T09:00:00.000Z');

describe('appointment mail parts (AUT-4132)', () => {
  it('names weekday and time in the site time zone, marking a key drop', () => {
    expect(formatAppointmentLabel(AT, 'Europe/Vienna', 'de', true)).toBe(
      'Donnerstag, 10.12.2026, 10:00 Uhr (Schlüsselabgabe)',
    );
    expect(formatAppointmentLabel(AT, 'Europe/London', 'en')).toBe(
      'Thursday, 10/12/2026, 09:00',
    );
  });

  it('takes the reported issue on one line, else the planned tasks', () => {
    expect(appointmentReason({ reportedIssue: 'Bremsen\nquietschen' })).toBe(
      'Bremsen quietschen',
    );
    expect(appointmentReason({ taskTitles: ['Service', '§57a'] })).toBe(
      'Service, §57a',
    );
    expect(appointmentReason({})).toBeNull();
    expect(appointmentReason({ reportedIssue: 'x'.repeat(300) })).toHaveLength(
      200,
    );
  });

  it('prefers the site address and falls back to the legal entity', () => {
    const entity = { address_street: 'Ring 2', address_city: 'Graz' };
    expect(
      workshopAddress(
        {
          address_street: 'Gasse 1',
          address_zip: '1010',
          address_city: 'Wien',
        },
        entity,
      ),
    ).toBe('Gasse 1, 1010 Wien');
    expect(workshopAddress({ address_street: 'Gasse 1' }, entity)).toBe(
      'Ring 2, Graz',
    );
    expect(workshopAddress(null, null)).toBeNull();
  });

  it('greets by name; companies keep the neutral form', () => {
    const person = {
      type: 'PRIVATE' as const,
      first_name: 'Eva',
      last_name: 'Muster',
    };
    expect(appointmentGreeting({ ...person, salutation: 'MS' }, 'de')).toBe(
      'Sehr geehrte Frau Muster',
    );
    expect(appointmentGreeting(person, 'de')).toBe('Guten Tag Eva Muster');
    expect(appointmentGreeting({ ...person, type: 'COMPANY' }, 'de')).toBe(
      'Sehr geehrte Damen und Herren',
    );
  });
});

describe('appointment calendar file (AUT-4132)', () => {
  const entry = (now: Date, startAt = AT) =>
    buildAppointmentCalendar({
      uid: appointmentCalendarUid('order-1', null),
      startAt,
      summary: 'Werkstatt, Muster; ' + 'ü'.repeat(80),
      location: 'Gasse 1, Wien',
      description: 'Service\nTelefon: 1',
      now,
    });

  it('keeps the UID and raises the SEQUENCE when the appointment moves', () => {
    const first = entry(new Date('2026-12-01T08:00:00Z'));
    const moved = entry(
      new Date('2026-12-02T08:00:00Z'),
      new Date('2026-12-11T09:00:00Z'),
    );
    const read = (ics: string, key: string) =>
      new RegExp(`^${key}:(.*)\r$`, 'm').exec(ics)?.[1];
    expect(read(moved, 'UID')).toBe(read(first, 'UID'));
    expect(Number(read(moved, 'SEQUENCE'))).toBeGreaterThan(
      Number(read(first, 'SEQUENCE')),
    );
    expect(read(moved, 'DTSTART')).toBe('20261211T090000Z');
  });

  it('escapes text and folds long lines at 75 octets', () => {
    const ics = entry(AT);
    expect(ics).toContain('SUMMARY:Werkstatt\\, Muster\\; ');
    expect(ics).toContain('DESCRIPTION:Service\\nTelefon: 1');
    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
  });

  it('gives the next visit of a car that left its own entry', () => {
    expect(appointmentCalendarUid('order-1', AT)).not.toBe(
      appointmentCalendarUid('order-1', null),
    );
  });
});
