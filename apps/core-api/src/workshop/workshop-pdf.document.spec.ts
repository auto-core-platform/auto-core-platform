import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import type { DisplayLanguage } from '@prisma/client';
import sharp from 'sharp';
import type { PdfRenderMode } from '../common/i18n/pdf-render-mode.js';
import { CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN } from './workshop-check-in-acknowledgement.js';
import type { TypstBlock } from '../pdf-typst/typst-document.js';
import { buildWorkshopOrderDocument } from './workshop-pdf.document.js';
import {
  buildWorkshopPdfFixtureOrder,
  buildWorkshopPdfFixtureOrderWithCheckIn,
} from './workshop-pdf.fixture.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

const build = (
  order: WorkshopOrderForPdf,
  documentLocale: DisplayLanguage = 'de',
  renderMode: PdfRenderMode = 'localized',
) =>
  buildWorkshopOrderDocument(order, {
    tenantId: 'tenant-a',
    documentLocale,
    renderMode,
    issuedAt: new Date('2026-04-07T10:00:00.000Z'),
  });

/** The content blocks, with those nested in boxes, columns and keeps unwrapped. */
const flatten = (blocks: TypstBlock[]): TypstBlock[] =>
  blocks.flatMap((block) => {
    if (block.type === 'columns') return flatten(block.columns.flat());
    if (block.type === 'box' || block.type === 'keep')
      return flatten(block.blocks);
    return [block];
  });

const blocksOf = async (...args: Parameters<typeof build>) =>
  flatten((await build(...args)).snapshot.blocks);

/** The blocks as searchable text, with non-breaking spaces written as spaces. */
const textOf = async (...args: Parameters<typeof build>) =>
  JSON.stringify(await blocksOf(...args)).replace(/\s|\\u00a0|\\u202f/g, ' ');

const lineRows = async (...args: Parameters<typeof build>) =>
  (await blocksOf(...args)).flatMap((block) =>
    block.type === 'table' ? block.rows.map((row) => row.cells) : [],
  );

const withLines = (
  lines: { type: string; quantity: Prisma.Decimal | string | number }[],
) =>
  buildWorkshopPdfFixtureOrder({
    tasks: [
      {
        title: 'Lines',
        mechanic_notes: null,
        line_items: lines.map((line) => ({
          item_no: null,
          description: line.type,
          ...line,
        })),
      },
    ],
  });

describe('buildWorkshopOrderDocument', () => {
  it('titles the job card and labels every page with the order number', async () => {
    const { snapshot } = await build(buildWorkshopPdfFixtureOrder(), 'en');

    expect(snapshot.title).toBe('WO-PDF-42');
    expect(snapshot.footer).toEqual({
      label: 'Job card WO-PDF-42',
      page_numbers: true,
    });
    expect(snapshot.blocks[0]).toEqual({
      type: 'title',
      text: 'Job card',
      aside: 'Internal Document',
    });
  });

  it('labels the barcode with the order number without the scan prefix', async () => {
    const blocks = await blocksOf(buildWorkshopPdfFixtureOrder());

    expect(blocks.find((block) => block.type === 'barcode')).toMatchObject({
      value: 'WO-PDF-42',
    });
  });

  it('prints no barcode for a number Code 128 B cannot hold', async () => {
    const blocks = await blocksOf(
      buildWorkshopPdfFixtureOrder({ order_number: 'AUFTRAG-Ä' }),
    );

    expect(blocks.some((block) => block.type === 'barcode')).toBe(false);
  });

  it('prints the customer contact and vehicle identity', async () => {
    const text = await textOf(buildWorkshopPdfFixtureOrder(), 'en');

    for (const expected of [
      'Test Driver',
      '1010 Wien',
      'Phone: +431234567',
      'Email: driver@example.com',
      'VW Golf (2020)',
      'VIN-FIXTURE-001',
      'W-4242',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('prints the company name of a business customer', async () => {
    const order = buildWorkshopPdfFixtureOrder();
    order.customer = {
      ...order.customer!,
      type: 'COMPANY',
      company_name: 'Acme Motors GmbH',
    };

    expect(await textOf(order)).toContain('Acme Motors GmbH');
  });

  it('AUT-1882: prints dashes for an unknown vehicle, odometer and fuel level', async () => {
    const order = buildWorkshopPdfFixtureOrder({
      odometer: null,
      fuel_level: null,
      vehicle: { make: '', model: '', year: 0, vin: null, plate: null },
    });

    const text = await textOf(order);

    expect(text).toContain('— — (—)');
    expect(text).not.toContain('(0)');
    expect(text).not.toContain(' km');
    expect(text).not.toContain('%');
  });

  it('leaves out an absent reported issue and workshop note', async () => {
    const text = await textOf(
      buildWorkshopPdfFixtureOrder({
        reported_issue: null,
        workshop_note: null,
      }),
      'en',
    );

    expect(text).not.toContain('Reported Issue / Customer Complaint');
    expect(text).not.toContain('Note to the workshop');
  });

  it('AUT-3207: prints no empty box for a whitespace-only workshop note', async () => {
    const text = await textOf(
      buildWorkshopPdfFixtureOrder({ workshop_note: '   ' }),
      'en',
    );

    expect(text).not.toContain('Note to the workshop');
  });

  it('AUT-3886: leaves declined work off the job card', async () => {
    const task = { mechanic_notes: null, line_items: [] };
    const text = await textOf(
      buildWorkshopPdfFixtureOrder({
        tasks: [
          { ...task, title: 'Bremsen', customer_declined_at: null },
          { ...task, title: 'Ölwechsel', customer_declined_at: new Date() },
        ],
      }),
    );
    expect(text).toContain('Bremsen');
    expect(text).not.toContain('Ölwechsel');
  });

  it('AUT-4041: prints the key tag on the job card, and no line without one', async () => {
    const tagged = buildWorkshopPdfFixtureOrder({ key_tag: 'Haken 12' });

    expect(await textOf(tagged, 'en')).toContain('Key tag: Haken 12');
    expect(await textOf(buildWorkshopPdfFixtureOrder(), 'en')).not.toContain(
      'Key tag',
    );
  });

  it('prints mechanic notes and the workshop note under their titles', async () => {
    const text = await textOf(buildWorkshopPdfFixtureOrder(), 'en');

    for (const expected of [
      'Mechanic Notes:',
      'Check pads',
      'Note to the workshop',
      'Wheel lock in the glove box',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('AUT-985: formats decimal, quoted and numeric quantities without quotes', async () => {
    const rows = await lineRows(
      withLines([
        { type: 'LABOR', quantity: new Prisma.Decimal('2') },
        { type: 'LABOR', quantity: '"3"' },
        { type: 'PART', quantity: 2 },
        { type: 'LABOR', quantity: new Prisma.Decimal('1.5') },
        { type: 'PART', quantity: 1.5 },
      ]),
    );

    expect(rows.map((cells) => cells[3])).toEqual([
      '2',
      '3',
      '2',
      '1,5',
      '1,5',
    ]);
  });

  it.each([
    ['de', ['Arbeit', 'Teil', 'Gebühr']],
    ['en', ['Labor', 'Part', 'Fee']],
  ] as const)(
    'AUT-2502: shows the %s line item types',
    async (locale, labels) => {
      const order = withLines(
        ['LABOR', 'PART', 'FEE'].map((type) => ({ type, quantity: 1 })),
      );

      const rows = await lineRows(order, locale);

      expect(rows.map((cells) => cells[0])).toEqual(labels);
    },
  );

  it('uses German labels and no check-in section without a check-in', async () => {
    const text = await textOf(
      buildWorkshopPdfFixtureOrder(),
      'de',
      'localized',
    );

    expect(text).toContain('Werkstattkarte');
    expect(text).toContain('Gemeldetes Problem / Kundenbeanstandung');
    expect(text).not.toContain('Job card');
    expect(text).not.toContain('Fahrzeugannahme');
  });

  it('adds the authoritative German notice to localized English job cards only', async () => {
    const order = buildWorkshopPdfFixtureOrder();
    const notice = 'The German version of the legal texts is authoritative';

    expect(await textOf(order, 'en', 'localized')).toContain(notice);
    expect(await textOf(order, 'de', 'localized')).not.toContain(notice);
    expect(await textOf(order, 'en', 'legacy')).not.toContain(notice);
  });
});

describe('check-in signature time (AUT-4469)', () => {
  const signedAt = async (at: string, timeZone?: string) => {
    const picture = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#000' },
    })
      .png()
      .toBuffer();
    const order = buildWorkshopPdfFixtureOrderWithCheckIn();
    order.check_in!.embedded.signatureDataUrl = `data:image/png;base64,${picture.toString('base64')}`;
    order.check_in!.snapshot.signature!.signed_at = at;
    order.check_in!.time_zone = timeZone;
    return textOf(order);
  };

  it.each([
    ['winter, first of the month', '2026-01-31T23:30:00.000Z', '01.02.2026'],
    ['summer, first of the month', '2026-06-30T22:30:00.000Z', '01.07.2026'],
  ])('prints local time without UTC at 00:30 in %s', async (_n, at, day) => {
    const text = await signedAt(at);
    expect(text).toContain(`${day}, 00:30`);
    expect(text).not.toContain('UTC');
  });

  it('uses the time zone of the site', async () => {
    expect(
      await signedAt('2026-01-31T23:30:00.000Z', 'Europe/London'),
    ).toContain('31.01.2026, 23:30');
  });
});

describe('check-in section of the job card (AUT-3927)', () => {
  const signedOrder = async () => {
    const picture = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#000' },
    })
      .png()
      .toBuffer();
    const order = buildWorkshopPdfFixtureOrderWithCheckIn();
    order.check_in!.embedded.signatureDataUrl = `data:image/png;base64,${picture.toString('base64')}`;
    return order;
  };

  it('WHEN km are printed THEN header and check-in use one format', async () => {
    const order = await signedOrder();
    order.odometer = 125000;
    order.check_in!.snapshot.odometer = 125000;

    const text = await textOf(order);

    expect(text.match(/125 000 km/g)).toHaveLength(2);
    expect(text).not.toContain('125000');
  });

  it.each<PdfRenderMode>(['localized', 'legacy'])(
    'WHEN signed in English on a German %s job card THEN the section is English',
    async (renderMode) => {
      const order = await signedOrder();
      order.check_in!.snapshot.signature!.acknowledgement_text =
        CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN;

      const text = await textOf(order, 'de', renderMode);

      expect(text).toContain('Vehicle check-in');
      expect(text).toContain('Odometer');
      expect(text).not.toContain('Fahrzeugannahme');
    },
  );
});

describe('job card planning block and task boxes (AUT-4034)', () => {
  const planned = (overrides: Partial<WorkshopOrderForPdf> = {}) =>
    buildWorkshopPdfFixtureOrder({
      priority: 'URGENT',
      scheduled_start_at: new Date('2026-01-19T07:00:00.000Z'),
      scheduled_end_at: new Date('2026-01-19T09:30:00.000Z'),
      pickup_promised_at: new Date('2026-01-19T15:00:00.000Z'),
      mechanic: { name: 'Max Muster' },
      bay: { name: 'Bühne 2' },
      time_zone: 'Europe/Vienna',
      ...overrides,
    });
  const fieldRows = async (...args: Parameters<typeof build>) =>
    (await blocksOf(...args)).flatMap((block) =>
      block.type === 'fields' ? block.rows : [],
    );

  it('WHEN everything is set THEN pickup, appointment, urgency, mechanic and bay are on the card', async () => {
    const blocks = await blocksOf(planned());

    expect(blocks).toContainEqual({ type: 'title', text: 'DRINGEND' });
    expect(await fieldRows(planned())).toEqual(
      expect.arrayContaining([
        { label: 'Fertig bis', value: '19.01.2026, 16:00' },
        { label: 'Termin', value: '19.01.2026, 08:00 – 10:30' },
        { label: 'Mechaniker', value: 'Max Muster' },
        { label: 'Arbeitsplatz', value: 'Bühne 2' },
      ]),
    );
  });

  it.each([
    ['de', 'Serviceberater'],
    ['en', 'Service advisor'],
  ] as const)(
    'AUT-4906: WHEN the %s card gets the service advisor THEN the name is printed as %s',
    async (locale, label) => {
      const order = planned({ service_advisor_name: 'Eva Berger' });

      expect(await fieldRows(order, locale)).toContainEqual({
        label,
        value: 'Eva Berger',
      });
      expect(await textOf(planned(), locale)).not.toContain(label);
    },
  );

  it('WHEN the card is English THEN labels and urgency are English', async () => {
    const blocks = await blocksOf(planned(), 'en');

    expect(blocks).toContainEqual({ type: 'title', text: 'URGENT' });
    expect((await fieldRows(planned(), 'en')).map((row) => row.label)).toEqual(
      expect.arrayContaining(['Ready by', 'Appointment', 'Mechanic', 'Bay']),
    );
  });

  it.each([
    ['NORMAL', 'Normal'],
    ['HIGH', 'Hoch'],
  ] as const)(
    'WHEN the priority is %s THEN it is a field without the urgent line',
    async (priority, value) => {
      const order = planned({ priority });

      expect(await fieldRows(order)).toContainEqual({
        label: 'Priorität',
        value,
      });
      expect(await textOf(order)).not.toContain('DRINGEND');
    },
  );

  it('WHEN nothing is planned THEN no planning label is printed', async () => {
    const text = await textOf(buildWorkshopPdfFixtureOrder());

    for (const label of [
      'Fertig bis',
      'Termin',
      'Priorität',
      'DRINGEND',
      'Arbeitsplatz',
      '"Mechaniker"',
    ]) {
      expect(text).not.toContain(label);
    }
  });

  it('WHEN the site is in another time zone THEN the times are local to it', async () => {
    const rows = await fieldRows(
      planned({ time_zone: 'Europe/London', scheduled_end_at: null }),
    );

    expect(rows).toContainEqual({
      label: 'Fertig bis',
      value: '19.01.2026, 15:00',
    });
    expect(rows).toContainEqual({
      label: 'Termin',
      value: '19.01.2026, 07:00',
    });
  });

  it('WHEN the appointment ends on another day THEN both dates are printed', async () => {
    const rows = await fieldRows(
      planned({ scheduled_end_at: new Date('2026-01-20T09:00:00.000Z') }),
    );

    expect(rows).toContainEqual({
      label: 'Termin',
      value: '19.01.2026, 08:00 – 20.01.2026, 10:00',
    });
  });

  it('WHEN the order has tasks THEN each has an empty box, and only an own assignment is repeated', async () => {
    const [task] = buildWorkshopPdfFixtureOrder().tasks;
    const blocks = await blocksOf(
      planned({
        tasks: [
          { ...task, title: 'First', mechanic: { name: 'Max Muster' } },
          {
            ...task,
            title: 'Second',
            mechanic: { name: 'Eva Beispiel' },
            bay: { name: 'Bühne 3' },
          },
        ],
      }),
    );

    expect(blocks.filter((block) => block.type === 'checklist')).toEqual([
      { type: 'checklist', items: [{ label: 'First', checked: false }] },
      { type: 'checklist', items: [{ label: 'Second', checked: false }] },
    ]);
    expect(JSON.stringify(blocks)).toContain(
      'Mechaniker: Eva Beispiel · Arbeitsplatz: Bühne 3',
    );
    expect(JSON.stringify(blocks)).not.toContain('Mechaniker: Max Muster');
  });
});
