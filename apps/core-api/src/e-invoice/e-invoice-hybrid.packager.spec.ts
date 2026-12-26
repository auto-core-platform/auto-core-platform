/**
 * AUT-4298 (ADR-0054 §6): the real packaging script on a native Typst PDF/A-3b, checked with
 * veraPDF, including broken output intents and attachments as negative controls.
 */
import { beforeAll, describe, expect, it } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  installPdfPackager,
  veraPdfFailures,
} from '../../test/support/hybrid-tools.js';
import {
  buildSnapshot,
  inspectPdf,
  itemTable,
  logoPng,
  rasterizeFirstPage,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  packageEInvoiceHybrid,
  verifyEInvoiceHybrid,
} from './e-invoice-hybrid.packager.js';

const XML = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">Ärger &amp; Öl</rsm:CrossIndustryInvoice>',
);

/** Rewrites a hybrid with pikepdf, to break exactly one of the things the checks require. */
function mutate(pdf: Buffer, code: string): Buffer {
  const directory = mkdtempSync(join(tmpdir(), 'acp-mutate-'));
  try {
    const path = join(directory, 'hybrid.pdf');
    writeFileSync(path, pdf);
    execFileSync(process.env.PDF_PACKAGER_PYTHON as string, [
      '-I',
      '-c',
      `import pikepdf,sys\npdf=pikepdf.open(sys.argv[1], allow_overwriting_input=True)\n${code}\npdf.save(sys.argv[1])`,
      path,
    ]);
    return readFileSync(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function attachmentsOf(pdf: Buffer) {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: 0 });
  const document = await task.promise;
  try {
    const attachments = await document.getAttachments();
    return await Promise.all(
      [...(attachments?.entries() ?? [])].map(async ([id, entry]) => ({
        name: entry.filename,
        content: Buffer.from(
          (await document.getAttachmentContent(id)) as Uint8Array,
        ),
      })),
    );
  } finally {
    await task.destroy();
  }
}

describe('Factur-X hybrid packaging (AUT-4298)', () => {
  let source: Buffer;
  let hybrid: Buffer;

  beforeAll(async () => {
    installPdfPackager();
    const lines = Array.from({ length: 60 }, (_, index) => `Position ${index}`);
    source = await new TypstRenderer().render({
      tenantId: 'tenant-a',
      snapshot: buildSnapshot({
        blocks: [{ type: 'title', text: 'Rechnung' }, itemTable(lines)],
      }),
      logoPng,
    });
    hybrid = await packageEInvoiceHybrid(source, XML);
  }, 300_000);

  it('is a PDF/A-3b that carries exactly the given XML bytes', async () => {
    expect(veraPdfFailures(hybrid)).toEqual([]);
    await expect(verifyEInvoiceHybrid(hybrid, XML)).resolves.toBeUndefined();
    expect(await attachmentsOf(hybrid)).toEqual([
      { name: 'factur-x.xml', content: XML },
    ]);
  }, 60_000);

  it('leaves every visible page as Typst rendered it', async () => {
    const before = await inspectPdf(source);
    const after = await inspectPdf(hybrid);
    expect(before.pages.length).toBeGreaterThan(1);
    expect(after.pages).toEqual(before.pages);
    expect(await rasterizeFirstPage(hybrid)).toEqual(
      await rasterizeFirstPage(source),
    );
  }, 60_000);

  it.each([
    [
      'the output intent is removed',
      'del pdf.Root.OutputIntents',
      'OUTPUT_INTENT',
    ],
    [
      'the attachment is not an alternative',
      "pdf.attachments['factur-x.xml'].obj.AFRelationship=pikepdf.Name.Source",
      'AF_RELATIONSHIP',
    ],
    ['the AF array is removed', 'del pdf.Root.AF', 'AF_IDENTITY'],
    [
      'a second file is attached',
      "pdf.attachments['other.txt']=pikepdf.AttachedFileSpec(pdf, b'x', filename='other.txt')",
      'ATTACHMENT_SET',
    ],
  ])(
    'refuses a hybrid when %s',
    async (_case, code, rule) => {
      await expect(
        verifyEInvoiceHybrid(mutate(hybrid, code), XML),
      ).rejects.toMatchObject({ rule });
    },
    60_000,
  );

  it('refuses other XML, a plain PDF and a source that already has a file', async () => {
    await expect(
      verifyEInvoiceHybrid(hybrid, Buffer.from('<other/>')),
    ).rejects.toMatchObject({ rule: 'XML_DIGEST' });
    await expect(verifyEInvoiceHybrid(source, XML)).rejects.toMatchObject({
      rule: 'FACTURX_XMP',
    });
    await expect(packageEInvoiceHybrid(hybrid, XML)).rejects.toMatchObject({
      rule: 'SOURCE_HAS_ATTACHMENT',
    });
  }, 60_000);

  it('gets a failing veraPDF report for a broken output intent', () => {
    const broken = mutate(hybrid, 'del pdf.Root.OutputIntents');
    expect(veraPdfFailures(broken)).not.toEqual([]);
  }, 60_000);
});
