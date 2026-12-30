/** Child process of `supplier-e-invoice-pdf.ts`; it only ever sees the bytes of one PDF. */
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { serveIsolatedWorker } from '../../common/process/isolated-worker.child.js';
import {
  detectInvoiceSyntax,
  SUPPLIER_XML_MAX_BYTES,
} from './supplier-e-invoice-xml.js';

const MAX_ATTACHMENTS = 50;

/**
 * pdf.js collects the embedded files in a Map by name, so of two files with one name only the last
 * would be left. The names mean nothing here: each file gets a number instead.
 */
class NumberedFilesMap<K, V> extends Map<K, V> {
  override set(key: K, value: V): this {
    const isFile = typeof key === 'string' && isFileSpecification(value);
    return super.set(isFile ? (`file-${this.size}` as K) : key, value);
  }
}
globalThis.Map = NumberedFilesMap;

/** A PDF dictionary with an embedded file (EF). */
function isFileSpecification(value: unknown): boolean {
  const dictionary = value as { has?: (key: string) => boolean } | null;
  return typeof dictionary?.has === 'function' && dictionary.has('EF') === true;
}

// Every failure is the same to the caller; no text of the file leaves the process.
serveIsolatedWorker(({ bytes }: { bytes: Buffer }) => findInvoiceXml(bytes));

async function findInvoiceXml(bytes: Buffer) {
  const loadingTask = getDocument({
    data: Uint8Array.from(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await loadingTask.promise;
    const { info } = await document.getMetadata();
    if ((info as Record<string, unknown>).EncryptFilterName) {
      throw new Error('Encrypted PDF');
    }
    const names = [...((await document.getAttachments())?.keys() ?? [])];
    if (names.length > MAX_ATTACHMENTS) throw new Error('Too many attachments');

    const found: Uint8Array[] = [];
    for (const name of names) {
      const content = await document.getAttachmentContent(name);
      if (content && detectInvoiceSyntax(content)) found.push(content);
    }
    const [xml] = found;
    const readable =
      found.length === 1 && xml.byteLength <= SUPPLIER_XML_MAX_BYTES;
    return { count: found.length, xml: readable ? Buffer.from(xml) : null };
  } finally {
    await loadingTask.destroy();
  }
}
