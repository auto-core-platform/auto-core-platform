import { beforeAll, describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';
import { code128Bars } from '../common/pdf/code128.js';
import {
  inspectPdf,
  installTypst,
  textRuns,
  logoPng,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  buildWorkshopPdfFixtureOrder,
  buildWorkshopPdfFixtureOrderWithCheckIn,
} from './workshop-pdf.fixture.js';
import { buildWorkshopOrderDocument } from './workshop-pdf.document.js';
import { WorkshopPdfRenderer } from './workshop-pdf.renderer.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

const TENANT = 'tenant-a';
const ISSUED = new Date('2026-04-07T10:00:00.000Z');

const branding = (logo: boolean) => ({
  profile_id: 'profile-1',
  schema_version: 1 as const,
  preset_id: 'standard-v1' as const,
  renderer_version: 'invoice-brand-v1' as const,
  font_id: 'acp-sans-v1' as const,
  resolved_at: '2026-04-07T00:00:00.000Z',
  profile_revision: 1,
  tokens: {
    primary_color: '#1e3a8a',
    secondary_color: '#e5e7eb',
    header_band: 'primary' as const,
    footer_band: 'none' as const,
    header_text: 'Autohaus Alpha GmbH',
    footer_text: 'Autohaus Alpha GmbH',
  },
  logo: logo
    ? {
        asset_id: 'asset-1',
        bucket: 'brand-bucket',
        key: 'logos/alpha.png',
        generation: '1',
        sha256: createHash('sha256').update(logoPng).digest('hex'),
        mime_type: 'image/png' as const,
        width: 200,
        height: 80,
      }
    : null,
});

const dataUrl = async (format: 'jpeg' | 'png', width: number) => {
  const bytes = await sharp({
    create: { width, height: 90, channels: 3, background: '#336699' },
  })
    .toFormat(format)
    .toBuffer();
  return `data:image/${format};base64,${bytes.toString('base64')}`;
};

/** The fixture check-in with decodable pictures. */
async function checkInOrder(): Promise<WorkshopOrderForPdf> {
  const order = buildWorkshopPdfFixtureOrderWithCheckIn();
  const checkIn = order.check_in;
  if (!checkIn) throw new Error('fixture without check-in');
  checkIn.embedded = {
    photoDataUrls: { 'photo-1': await dataUrl('jpeg', 5000) },
    signatureDataUrl: await dataUrl('png', 300),
  };
  return order;
}

/** Dark/light run widths of the row pattern that repeats most (the bars), quiet zones cut. */
async function scanBarcodeRuns(pdf: Buffer): Promise<number[]> {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: 0 });
  const document = await task.promise;
  try {
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 8 });
    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    const context = canvas.getContext('2d');
    await page.render({
      canvas: canvas as never,
      canvasContext: context as never,
      viewport,
    }).promise;
    const { width, height } = canvas;
    const pixels = context.getImageData(0, 0, width, height).data;
    const patterns = new Map<string, { runs: number[]; rows: number }>();
    // Only the barcode area: the upper left of the page.
    for (let y = 0; y < height / 3; y += 4) {
      const runs: { dark: boolean; length: number }[] = [];
      for (let x = 0; x < width / 2; x += 1) {
        const dark = (pixels[(y * width + x) * 4] ?? 255) < 60;
        const last = runs[runs.length - 1];
        if (last?.dark === dark) last.length += 1;
        else runs.push({ dark, length: 1 });
      }
      const inner = runs.slice(1, -1).map((run) => run.length);
      if (inner.length < 20) continue;
      const key = inner.join();
      const seen = patterns.get(key);
      patterns.set(key, { runs: inner, rows: (seen?.rows ?? 0) + 1 });
    }
    const [bars] = [...patterns.values()].sort((a, b) => b.rows - a.rows);
    return bars?.runs ?? [];
  } finally {
    await task.destroy();
  }
}

/** Above the footer: the unbranded bottom margin of 22 mm. */
const BOTTOM_MARGIN_PT = (22 / 25.4) * 72;

describe('WorkshopPdfRenderer', () => {
  let renderer: WorkshopPdfRenderer;

  beforeAll(() => {
    installTypst();
    renderer = new WorkshopPdfRenderer(new TypstRenderer());
  }, 180_000);

  const render = async (
    order: WorkshopOrderForPdf,
    options: Partial<Parameters<WorkshopPdfRenderer['render']>[1]> = {},
  ) =>
    inspectPdf(
      await renderer.render(order, {
        tenantId: TENANT,
        documentLocale: 'de',
        renderMode: 'localized',
        ...options,
      }),
    );

  it('prints the job card with customer, vehicle, lines, notes and signature line', async () => {
    const { pages } = await render(buildWorkshopPdfFixtureOrder());
    const text = pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s/g, ' ');

    for (const expected of [
      'Werkstattkarte',
      'Test Driver',
      'VW Golf (2020)',
      '45 000 km',
      '80%',
      'Squeaking brakes',
      'Brake inspection',
      'PAD-01',
      'Brake pad set',
      'Wheel lock in the glove box',
      'Seite 1 von 1',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).toContain('Unterschrift Mechaniker');
    expect(text).not.toContain('&nbsp;');
  });

  it('prints urgency, pickup time, appointment, mechanic and bay (AUT-4034)', async () => {
    const { pages } = await render(
      buildWorkshopPdfFixtureOrder({
        priority: 'URGENT',
        scheduled_start_at: new Date('2026-01-19T07:00:00.000Z'),
        pickup_promised_at: new Date('2026-01-19T15:00:00.000Z'),
        mechanic: { name: 'Max Muster' },
        bay: { name: 'Bühne 2' },
      }),
    );
    const text = pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s/g, ' ');

    for (const expected of [
      'DRINGEND',
      '19.01.2026, 16:00',
      '19.01.2026, 08:00',
      'Max Muster',
      'Bühne 2',
      'Brake inspection',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('prints English labels with the German notice, and placeholders for an unnamed customer', async () => {
    const order = buildWorkshopPdfFixtureOrder({ tasks: [] });
    order.customer = {
      ...order.customer!,
      first_name: '',
      last_name: '',
    };

    const { pages } = await render(order, { documentLocale: 'en' });
    const text = pages[0]?.text ?? '';

    expect(text).toContain('Job card');
    expect(text).toContain('No tasks assigned yet.');
    expect(text).toContain('—');
    expect(text).toContain('Page 1 of 1');
    expect(text).toContain('German');
  });

  it('keeps legacy documents German', async () => {
    const { pages } = await render(buildWorkshopPdfFixtureOrder(), {
      renderMode: 'legacy',
    });

    expect(pages[0]?.text).toContain('Werkstattkarte');
  });

  it('prints the frozen check-in with photo, checklist, acknowledgement and signature', async () => {
    const { pages } = await render(await checkInOrder());
    const text = pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s/g, ' ');

    for (const expected of [
      'FAHRZEUGANNAHME',
      'Heckstoßstange',
      'Kratzer',
      'Light scratch',
      'Warning triangle present',
      'Test Signer',
      'ABS',
      '45 120 km',
    ]) {
      expect(text).toContain(expected);
    }
    // One photo and the signature.
    expect(pages.reduce((sum, page) => sum + page.images, 0)).toBe(2);
  });

  it('breaks long work lists over pages and repeats the table header', async () => {
    const order = buildWorkshopPdfFixtureOrder();
    order.tasks[0].line_items = Array.from({ length: 80 }, (_, index) => ({
      type: 'PART',
      item_no: `P-${index}`,
      description: `Ersatzteil ${'sehr lange Bezeichnung '.repeat(3)}${index}`,
      quantity: '1',
    }));

    const { pages } = await render(order);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]?.text).toContain('Art.-Nr.');
    expect(pages[1]?.text).toContain(`Seite 2 von ${pages.length}`);
    expect(pages.map((page) => page.text).join(' ')).toContain('P-79');
  });

  it.each([
    [
      '12 long lines',
      {
        mechanic_notes: null,
        line_items: Array.from({ length: 12 }, (_, index) => ({
          type: 'LABOR',
          item_no: `L-${index}`,
          description: `${'Ausführliche Beschreibung der Arbeit. '.repeat(9)}ZEILE${index}`,
          quantity: new Prisma.Decimal('1'),
        })),
      },
      'ZEILE11',
    ],
    [
      'a note of 70 short lines',
      {
        mechanic_notes: Array.from({ length: 70 }, (_, i) => `VL ${i}`).join(
          '\n',
        ),
        line_items: [
          {
            type: 'PART',
            item_no: 'PAD-01',
            description: 'TEILNACHDERNOTIZ',
            quantity: new Prisma.Decimal('1'),
          },
        ],
      },
      'TEILNACHDERNOTIZ',
    ],
  ])('keeps a job card with %s on the page', async (_name, task, marker) => {
    const order = buildWorkshopPdfFixtureOrder();
    const [first] = order.tasks ?? [];
    order.tasks = [{ ...first, ...task }];

    const runs = await textRuns(
      await renderer.render(order, {
        tenantId: TENANT,
        documentLocale: 'de',
        renderMode: 'localized',
      }),
    );

    const last = runs.find((run) => run.text.includes(marker));
    expect(last?.y).toBeGreaterThan(BOTTOM_MARGIN_PT);
    expect(runs.filter((run) => run.text.trim() && run.y < 0)).toEqual([]);
  });

  it('prints a task title over 300 characters in full (AUT-4034)', async () => {
    const order = buildWorkshopPdfFixtureOrder();
    order.tasks[0].title = `${'Bremsanlage vollständig prüfen. '.repeat(200)}TITELENDE`;

    const { pages } = await render(order);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map((page) => page.text).join(' ')).toContain('TITELENDE');
  });

  it('prints a barcode that scans as the contract number', async () => {
    const pdf = await renderer.render(buildWorkshopPdfFixtureOrder(), {
      tenantId: TENANT,
      documentLocale: 'de',
    });

    const scanned = await scanBarcodeRuns(pdf);
    const { bars } = code128Bars('W:WO-PDF-42');
    const modules = bars.flatMap(([x, w], index) => {
      const next = bars[index + 1];
      return next ? [w, next[0] - x - w] : [w];
    });
    const unit =
      scanned.reduce((sum, run) => sum + run, 0) /
      modules.reduce((sum, run) => sum + run, 0);
    expect(scanned.map((run) => Math.round(run / unit))).toEqual(modules);
  });

  it('shows the frozen letterhead logo, or only the header text without a logo', async () => {
    const withLogo = await render(buildWorkshopPdfFixtureOrder(), {
      branding: branding(true),
      logoPng,
    });
    const withoutLogo = await render(buildWorkshopPdfFixtureOrder(), {
      branding: branding(false),
    });

    expect(withLogo.pages[0]?.images).toBe(1);
    expect(withoutLogo.pages[0]?.images).toBe(0);
    expect(withoutLogo.pages[0]?.text).toContain('Autohaus Alpha GmbH');
  });

  it('fails closed when the frozen logo bytes do not match', async () => {
    await expect(
      renderer.render(buildWorkshopPdfFixtureOrder(), {
        tenantId: TENANT,
        documentLocale: 'de',
        branding: branding(true),
        logoPng: Buffer.from('other'),
      }),
    ).rejects.toMatchObject({
      response: { code: 'BRAND_RENDER_INPUT_UNAVAILABLE' },
    });
  });

  const printedText = async (order: WorkshopOrderForPdf) =>
    (await render(order)).pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s/g, ' ');

  it('states that no damage was recorded and prints the unmarked photo', async () => {
    const order = await checkInOrder();
    order.check_in!.snapshot.damage_markers = [];

    const text = await printedText(order);
    const { pages } = await render(order);

    expect(text).toContain('Keine Schäden aufgenommen');
    // The photo and the signature.
    expect(pages.reduce((sum, page) => sum + page.images, 0)).toBe(2);
  });

  it('prints signed check-in text that no font covers with a substitute', async () => {
    const order = await checkInOrder();
    order.check_in!.snapshot.damage_markers[0].note = 'Links → rechts';

    expect(await printedText(order)).toContain('Links \uFFFD rechts');
  });

  it('refuses the same character on a job card that can still be edited', async () => {
    const order = buildWorkshopPdfFixtureOrder({
      reported_issue: 'Links → rechts',
    });

    await expect(render(order)).rejects.toMatchObject({ status: 422 });
  });

  it.each([
    { status: 'INVOICED' },
    { status: 'CANCELLED' },
    { status: 'COMPLETED', purpose: 'STOCK_PREP' as const },
  ])('prints a locked order with a substitute: %o', async (locked) => {
    const order = buildWorkshopPdfFixtureOrder({
      reported_issue: 'Links → rechts',
      ...locked,
    });

    expect(await printedText(order)).toContain('Links \uFFFD rechts');
  });

  it('leaves out an undecodable photo but refuses an undecodable signature', async () => {
    const order = await checkInOrder();
    order.check_in!.embedded.photoDataUrls['photo-1'] =
      'data:image/heic;base64,AAAA';
    const document = await buildWorkshopOrderDocument(order, {
      tenantId: TENANT,
      documentLocale: 'de',
      issuedAt: ISSUED,
    });
    expect(Object.keys(document.images ?? {})).toEqual(['signature.png']);

    order.check_in!.embedded.signatureDataUrl = 'data:image/png;base64,AAAA';
    await expect(
      buildWorkshopOrderDocument(order, {
        tenantId: TENANT,
        documentLocale: 'de',
        issuedAt: ISSUED,
      }),
    ).rejects.toThrow('signature');
  });
});
