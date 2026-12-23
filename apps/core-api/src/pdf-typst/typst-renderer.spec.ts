import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  buildSnapshot,
  inspectPdf,
  installTypst,
  logoPng,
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
    const items = Array.from({ length: 80 }, (_, index) => ({
      description: `Position ${index + 1}`,
      quantity: '1',
      unit_price: '10.00',
      total: '10.00',
    }));

    const { pages, fonts } = await inspectPdf(await render({ items }));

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

  it('labels English pages and renders an empty document without a logo', async () => {
    const snapshot = buildSnapshot({ locale: 'en', items: [], notes: '' });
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
        title: hostile,
        notes: `${hostile}\nzweite Zeile`,
        items: [
          { description: hostile, quantity: '1', unit_price: '1', total: '1' },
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

  it('cuts decorative texts to their line limits with an ellipsis', async () => {
    const snapshot = buildSnapshot();
    snapshot.branding.tokens.header_text = `${'WWWWWWWW '.repeat(12)}ENDE`;
    snapshot.branding.tokens.footer_text = `${'Fußzeile '.repeat(12)}ENDE`;

    const { pages } = await inspectPdf(
      await renderer.render({ tenantId: 'tenant-a', snapshot, logoPng }),
    );

    expect(pages[0]?.text).toContain('…');
    expect(pages[0]?.text).not.toContain('ENDE');
  });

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

  it('leaves the worker routes on their current renderers', async () => {
    const controller = await readFile(
      new URL('../pdf-worker/pdf-worker.controller.ts', import.meta.url),
      'utf8',
    );

    expect(controller).not.toMatch(/typst/i);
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
