import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  buildSnapshot,
  inspectPdf,
  itemTable,
  installTypst,
  logoPng,
  textRuns,
} from './typst-pdf.spec.support.js';
import { TypstRenderer } from './typst-renderer.js';

describe('TypstRenderer', () => {
  let workDirectory: string;
  let renderer: TypstRenderer;

  beforeAll(async () => {
    installTypst();
    workDirectory = await mkdtemp(join(tmpdir(), 'typst-spec-'));
    renderer = new TypstRenderer({ workDirectory });
  }, 180_000);

  afterAll(async () => {
    await rm(workDirectory, { recursive: true, force: true });
  });

  const render = (overrides = {}, tenantId = 'tenant-a') =>
    renderer.render({
      tenantId,
      snapshot: buildSnapshot(overrides),
      logoPng,
    });

  it('renders several pages with logo, decorative texts, page numbers and embedded fonts', async () => {
    const blocks = [
      itemTable(
        Array.from({ length: 80 }, (_, index) => `Position ${index + 1}`),
      ),
    ];

    const { pages, fonts } = await inspectPdf(await render({ blocks }));

    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, index) => {
      expect(page.text).toContain(`Seite ${index + 1} von ${pages.length}`);
      expect(page.text).toContain('AutoCore Demo GmbH');
      expect(page.text).toContain('UID: ATU12345678');
      expect(page.images).toBe(1);
    });
    expect(pages.map((page) => page.text).join(' ')).toContain('Position 80');
    expect(fonts.size).toBeGreaterThanOrEqual(2);
    for (const [name, embedded] of fonts) {
      expect(name).toContain('NotoSans');
      expect(embedded).toBe(true);
    }
  });

  it.each([
    ['primary', 'secondary', ['#1e3a5f'], ['#e5e7eb']],
    ['secondary', 'primary', ['#e5e7eb'], ['#1e3a5f']],
    ['none', 'primary', [], ['#1e3a5f']],
    ['secondary', 'none', ['#e5e7eb'], []],
  ] as const)(
    'paints the header band %s and the footer band %s',
    async (header, footer, headerFills, footerFills) => {
      const snapshot = buildSnapshot();
      snapshot.branding.tokens.header_band = header;
      snapshot.branding.tokens.footer_band = footer;

      const { pages } = await inspectPdf(
        await renderer.render({ tenantId: 'tenant-a', snapshot, logoPng }),
      );

      // Bands are the only shapes 2 mm high.
      const bandHigh = (shape: { height: number }) =>
        Math.abs(shape.height - (2 * 72) / 25.4) < 0.1;
      const bands = (pages[0]?.shapes ?? []).filter(bandHigh);
      // A band set to "none" leaves no empty box behind.
      expect(pages[0]?.outlines.filter(bandHigh)).toEqual([]);
      const fills = (top: boolean) =>
        bands.filter((band) => band.y > 421 === top).map((band) => band.fill);
      expect(fills(true)).toEqual(headerFills);
      expect(fills(false)).toEqual(footerFills);
    },
  );

  it('keeps the rule above the total clear of the figures', async () => {
    const blocks = [
      {
        type: 'totals' as const,
        rows: [
          { label: 'Netto:', value: '€ 100,00' },
          { label: 'Brutto:', value: '€ 120,00', strong: true },
        ],
      },
    ];
    const pdf = await render({ blocks });

    const { pages } = await inspectPdf(pdf);
    const total = (await textRuns(pdf)).find((run) => run.text === '€ 120,00');
    const rules = pages[0]?.outlines.filter((line) => line.height === 0) ?? [];

    expect(rules).toHaveLength(1);
    // Figures of the 11 pt total reach about 8 pt above the baseline.
    expect((rules[0]?.y ?? 0) - (total?.y ?? 0)).toBeGreaterThan(10);
  });

  it.each([
    ['#e5e7eb', '#000000'],
    ['#475569', '#ffffff'],
    ['#0f172a', '#ffffff'],
  ])(
    'keeps the table header on %s readable with %s labels',
    async (secondary, label) => {
      const snapshot = buildSnapshot();
      snapshot.branding.tokens.secondary_color = secondary;

      const { pages } = await inspectPdf(
        await renderer.render({ tenantId: 'tenant-a', snapshot, logoPng }),
      );

      expect(pages[0]?.shapes.map((shape) => shape.fill)).toContain(secondary);
      for (const word of ['Beschreibung', 'Menge', 'Gesamt']) {
        expect(pages[0]?.textFills.get(word)).toBe(label);
      }
    },
  );

  it('labels English pages and renders an empty document without a logo', async () => {
    const snapshot = buildSnapshot({ locale: 'en', blocks: [] });
    snapshot.branding.logo = null;

    const { pages } = await inspectPdf(
      await renderer.render({ tenantId: 'tenant-a', snapshot }),
    );

    expect(pages).toHaveLength(1);
    expect(pages[0]?.text).toContain('Page 1 of 1');
    expect(pages[0]?.images).toBe(0);
  });

  it('keeps special characters, line breaks, #read and #panic as text', async () => {
    const hostile =
      '#panic("STOP") #read("/etc/passwd") $x$ @ref <l> [a] \\ *b*';

    const { pages } = await inspectPdf(
      await render({
        title: 'RE-1',
        blocks: [
          { type: 'title', text: hostile },
          { type: 'text', text: `${hostile}\nzweite Zeile` },
          itemTable([hostile]),
        ],
      }),
    );
    const text = pages[0]?.text ?? '';

    expect(text).toContain('#panic("STOP")');
    expect(text).toContain('#read("/etc/passwd")');
    expect(text).toContain('$x$ @ref <l> [a] \\ *b*');
    expect(text).toContain('zweite Zeile');
    expect(text).not.toContain('root:x:');
  });

  it('cuts the header text to its line limit with an ellipsis', async () => {
    const snapshot = buildSnapshot();
    snapshot.branding.tokens.header_text = `${'WWWWWWWW '.repeat(12)}ENDE`;

    const { pages } = await inspectPdf(
      await renderer.render({ tenantId: 'tenant-a', snapshot, logoPng }),
    );

    expect(pages[0]?.text).toContain('…');
    expect(pages[0]?.text).not.toContain('ENDE');
  });

  const address =
    'Drittfirma Linz GmbH · Landstraße 12 · 4020 Linz · UID ATU12345675';

  it.each([
    ['invoice', 'Rechnung RE2-2026-0001', `${address} · ${'x'.repeat(120)}`],
    ['credit note', 'Stornorechnung GS2-2026-0001', `${address} · `.repeat(2)],
    ['widest glyphs', 'Rechnung RE2-2026-0001', 'W'.repeat(120)],
  ])(
    'prints all 120 footer characters on every page of an %s without overlap',
    async (_name, label, long) => {
      const footerText = long.slice(0, 120);
      const snapshot = buildSnapshot({
        footer: { label, page_numbers: true },
        blocks: [
          itemTable(
            Array.from({ length: 80 }, (_, index) => `Position ${index + 1}`),
          ),
        ],
      });
      snapshot.branding.tokens.footer_text = footerText;
      const squash = (value: string) => value.replace(/\s+/g, '');

      const pdf = await renderer.render({
        tenantId: 'tenant-a',
        snapshot,
        logoPng,
      });
      const { pages } = await inspectPdf(pdf);
      const runs = await textRuns(pdf);

      expect(pages.length).toBeGreaterThan(1);
      pages.forEach((page, index) => {
        expect(squash(page.text)).toContain(squash(footerText));
        expect(page.text).not.toContain('…');
        expect(page.text).toContain(label);
        expect(page.text).toContain(`Seite ${index + 1} von ${pages.length}`);
        // The footer starts below the last body line and ends on the paper.
        const onPage = runs.filter((run) => run.page === index + 1 && run.text);
        const body = onPage.filter((run) => run.text.startsWith('Position'));
        const footerTop = onPage.find((run) => run.text === label)?.y ?? 0;
        expect(Math.min(...body.map((run) => run.y))).toBeGreaterThan(
          footerTop,
        );
        expect(Math.min(...onPage.map((run) => run.y))).toBeGreaterThan(0);
      });
    },
  );

  it("rejects another tenant's snapshot before any file is written", async () => {
    await expect(render({}, 'tenant-b')).rejects.toMatchObject({
      code: 'TENANT_MISMATCH',
    });
    await expect(readdir(workDirectory)).resolves.toEqual([]);
  });

  it('removes the job directory after success and failure', async () => {
    await render();
    const slow = new TypstRenderer({ workDirectory, timeoutMs: 1 });
    await expect(
      slow.render({
        tenantId: 'tenant-a',
        snapshot: buildSnapshot(),
        logoPng,
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });

    await expect(readdir(workDirectory)).resolves.toEqual([]);
  });

  it('attaches no file to the PDF (no Factur-X packaging yet)', async () => {
    const task = getDocument({
      data: Uint8Array.from(await render()),
      verbosity: 0,
    });
    const document = await task.promise;

    await expect(document.getAttachments()).resolves.toBeNull();
    await task.destroy();
  });

  it('fails closed when no toolchain is installed', async () => {
    const missing = new TypstRenderer({ home: workDirectory, workDirectory });

    await expect(
      missing.render({
        tenantId: 'tenant-a',
        snapshot: buildSnapshot(),
        logoPng,
      }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});
