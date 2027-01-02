import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildWorkshopCheckInProtocolDocument,
  type WorkshopCheckInProtocolInput,
} from './workshop-check-in-protocol.document.js';
import { workshopOdometerText } from './workshop-pdf.content.js';
import { buildWorkshopPdfFixtureCheckInSnapshot } from './workshop-pdf.fixture.js';
import sharp from 'sharp';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { textRuns } from '../pdf-typst/typst-pdf.spec.support.js';

const TENANT = 'tenant-1';
let picture = '';

beforeAll(async () => {
  const bytes = await sharp({
    create: { width: 60, height: 40, channels: 3, background: '#336699' },
  })
    .png()
    .toBuffer();
  picture = `data:image/png;base64,${bytes.toString('base64')}`;
});

function protocolInput(
  overrides: Partial<WorkshopCheckInProtocolInput> = {},
): WorkshopCheckInProtocolInput {
  return {
    tenantId: TENANT,
    orderNumber: 'WO-1',
    documentLocale: 'de',
    commitmentsRecorded: true,
    embedded: {
      photoDataUrls: {},
      signatureDataUrl: picture,
    },
    facts: {
      time_zone: 'Europe/Vienna',
      company: null,
      customer: null,
      vehicle: {
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
        plate: null,
        vin: null,
      },
      customer_request: 'Bremsen <quietschen>',
      pickup_promised_at: null,
      callback_phone: '+43 1 234',
      approval_limit_cents: 35000,
      loaner: null,
    },
    snapshot: {
      condition: {
        schema_version: 1,
        tyre_season: 'WINTER',
        exterior_notes: '',
        interior_notes: '',
      },
      damage_markers: [],
      photos: [],
      media: [],
      checklist: [
        { id: 'i1', label_snapshot: 'Prüfpunkt', passed: true, notes: null },
      ],
      items_left: '',
      key_count: 2,
      warning_lights: [],
      odometer: 125010,
      fuel_level: 50,
      signature: {
        signed_by_name: 'pilot customer',
        signed_at: '2026-10-17T12:00:00.000Z',
        acknowledgement_text: 'Bestätigt.',
      },
    } as unknown as WorkshopCheckInProtocolInput['snapshot'],
    ...overrides,
  };
}

/** Headings are upper-cased and colons may be layout, so wording is compared without both. */
const lettersAndDigits = (value: string) =>
  value.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

const blocksOf = async (input: WorkshopCheckInProtocolInput) =>
  JSON.stringify(
    (await buildWorkshopCheckInProtocolDocument(input)).snapshot.blocks,
  );

describe('check-in protocol document (AUT-3907)', () => {
  it('WHEN commitments were frozen THEN request and commitments are printed, nothing internal', async () => {
    const blocks = await blocksOf(protocolInput());

    for (const expected of ['Bremsen <quietschen>', '+43 1 234', '350,00']) {
      expect(blocks).toContain(expected);
    }
    expect(blocks).not.toContain('INTERNES DOKUMENT');
    expect(blocks).not.toContain('Prüfpunkt');
  });

  it('AUT-3912: WHEN km and fuel were not readable THEN the record says so instead of a number', async () => {
    const input = protocolInput();
    input.snapshot = { ...input.snapshot, odometer: null, fuel_level: null };

    const blocks = await blocksOf(input);

    expect(blocks.match(/nicht ablesbar/g)).toHaveLength(2);
    expect(blocks).not.toContain(' km');
    expect(blocks).not.toContain('null');
  });

  it('WHEN the check-in predates the frozen commitments THEN neither section is printed', async () => {
    const blocks = await blocksOf(
      protocolInput({ commitmentsRecorded: false }),
    );

    expect(blocks).not.toContain('quietschen');
    expect(blocks).not.toContain('+43 1 234');
    expect(blocks).toContain('pilot customer');
  });

  it('WHEN damages have photos THEN each photo and the signature are embedded once', async () => {
    const snapshot = buildWorkshopPdfFixtureCheckInSnapshot();
    snapshot.media.push({ ...snapshot.media[0], id: 'photo-2' });

    const document = await buildWorkshopCheckInProtocolDocument(
      protocolInput({
        snapshot,
        embedded: {
          photoDataUrls: {
            'photo-1': picture,
            'photo-2': picture,
          },
          signatureDataUrl: picture,
        },
      }),
    );

    const blocks = JSON.stringify(document.snapshot.blocks);
    expect(blocks).toContain('Light scratch');
    for (const name of Object.keys(document.images ?? {})) {
      expect(blocks.split(`"${name}"`)).toHaveLength(2);
    }
    expect(Object.keys(document.images ?? {})).toHaveLength(3);
  });

  it('WHEN the company is known THEN its name and address head the document', async () => {
    const { facts } = protocolInput();
    const blocks = await blocksOf(
      protocolInput({
        facts: {
          ...facts,
          company: {
            name: 'Werkstatt Nord GmbH',
            address_street: 'Gasse 2',
            address_zip: '1020',
            address_city: 'Wien',
            phone: null,
            email: 'werkstatt@example.com',
          },
        },
      }),
    );

    for (const expected of [
      'Werkstatt Nord GmbH',
      'Gasse 2',
      '1020 Wien',
      'werkstatt@example.com',
    ]) {
      expect(blocks).toContain(expected);
    }
  });

  it('WHEN the customer language is English THEN the document is English', async () => {
    const { snapshot } = await buildWorkshopCheckInProtocolDocument(
      protocolInput({ documentLocale: 'en' }),
    );

    expect(snapshot.locale).toBe('en');
    expect(JSON.stringify(snapshot.blocks)).not.toContain('Annahmeprotokoll');
  });

  it('prints the wording of the customer copy on the page', async () => {
    const { facts, snapshot } = protocolInput();
    const document = await buildWorkshopCheckInProtocolDocument(
      protocolInput({
        snapshot: { ...snapshot, items_left: 'Regenschirm' },
        facts: {
          ...facts,
          pickup_promised_at: '2026-10-18T12:00:00.000Z',
        },
      }),
    );

    const runs = await textRuns(
      await new TypstRenderer().render({ tenantId: TENANT, ...document }),
    );
    const printed = lettersAndDigits(runs.map((run) => run.text).join(''));

    for (const expected of [
      'Annahmeprotokoll',
      '125.010 km',
      '50%',
      'Schlüsselanzahl: 2',
      'Regenschirm',
      'Zugesagte Abholung',
      '350,00',
      'Ersatzwagen: Keiner',
      'Kundenbestätigung',
    ]) {
      expect(printed).toContain(lettersAndDigits(expected));
    }
  });

  it.each([
    ['winter', '2026-01-15T09:52:00.000Z', '10:52'],
    ['summer', '2026-07-15T08:52:00.000Z', '10:52'],
  ])(
    'AUT-3927: WHEN signed in %s THEN the time is the workshop clock, without UTC',
    async (_season, signed_at, clock) => {
      const input = protocolInput();
      input.snapshot.signature!.signed_at = signed_at;

      const blocks = await blocksOf(input);

      expect(blocks).toContain(clock);
      expect(blocks).not.toContain('UTC');
    },
  );

  it('AUT-3927: WHEN km are printed THEN they use the format of the job card', async () => {
    const blocks = await blocksOf(protocolInput());

    expect(blocks).toContain(workshopOdometerText(125010));
  });

  it('AUT-3927: WHEN the statement falls on a page end THEN it stays with name and signature', async () => {
    const renderer = new TypstRenderer();
    const statementPages = new Set<number>();
    // Each step pushes the closing block one line further down, across the page end.
    for (let extraLines = 20; extraLines <= 56; extraLines += 3) {
      const { facts } = protocolInput();
      const input = protocolInput({
        facts: {
          ...facts,
          customer_request: Array(extraLines).fill('Zeile').join('\n'),
        },
      });
      input.snapshot.signature!.signed_by_name = 'Signaturname';
      input.snapshot.signature!.acknowledgement_text = 'Bestaetigungssatz.';
      const document = await buildWorkshopCheckInProtocolDocument(input);

      const runs = await textRuns(
        await renderer.render({ tenantId: TENANT, ...document }),
      );
      const pageOf = (text: string) =>
        runs.find((run) => run.text.includes(text))?.page;

      expect(pageOf('Signaturname')).toBe(pageOf('Bestaetigungssatz'));
      statementPages.add(pageOf('Bestaetigungssatz')!);
    }
    // The statement really moved from one page to the next within the range.
    expect(statementPages.size).toBeGreaterThan(1);
  }, 60_000);

  it('prints signed text that no font covers with a substitute', async () => {
    const { facts } = protocolInput();
    const document = await buildWorkshopCheckInProtocolDocument(
      protocolInput({
        facts: { ...facts, customer_request: 'Links → rechts' },
      }),
    );

    const runs = await textRuns(
      await new TypstRenderer().render({ tenantId: TENANT, ...document }),
    );

    expect(runs.map((run) => run.text).join('')).toContain(
      'Links \uFFFD rechts',
    );
  });
});
