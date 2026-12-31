/** Child process of `supplier-e-invoice-pdf.ts`; it only ever sees the bytes of one file. */
import { serveIsolatedWorker } from '../../common/process/isolated-worker.child.js';
import { parseSupplierEInvoice } from './supplier-e-invoice-parser.js';
import type {
  SupplierFileWorkerRequest,
  SupplierFileWorkerResult,
  SupplierXmlReading,
} from './supplier-e-invoice-pdf.js';
import {
  detectInvoiceSyntax,
  SUPPLIER_XML_MAX_BYTES,
  SupplierXmlRejectedError,
} from './supplier-e-invoice-xml.js';

const MAX_ATTACHMENTS = 50;
/** Names that only an e-invoice has; anything else inside is a profile we do not read. */
const INVOICE_FILE_NAMES: ReadonlySet<string> = new Set([
  'factur-x.xml',
  'zugferd-invoice.xml',
  'xrechnung.xml',
]);

/**
 * pdf.js collects the embedded files in a Map by name, so of two files with one name only the last
 * would be left. The names are no keys here: each file gets a number instead.
 */
class NumberedFilesMap<K, V> extends Map<K, V> {
  override set(key: K, value: V): this {
    const isFile = typeof key === 'string' && isFileSpecification(value);
    return super.set(isFile ? (`file-${this.size}` as K) : key, value);
  }
}

/** A PDF dictionary with an embedded file (EF). */
function isFileSpecification(value: unknown): boolean {
  const dictionary = value as { has?: (key: string) => boolean } | null;
  return typeof dictionary?.has === 'function' && dictionary.has('EF') === true;
}

// Every failure is the same to the caller; no text of the file leaves the process.
serveIsolatedWorker(
  async ({
    bytes,
    isPdf,
  }: SupplierFileWorkerRequest): Promise<SupplierFileWorkerResult> =>
    isPdf ? readPdf(bytes) : { count: 1, xml: null, reading: read(bytes) },
);

function read(xml: Uint8Array): SupplierXmlReading {
  try {
    return { parsed: parseSupplierEInvoice(xml) };
  } catch (error) {
    if (!(error instanceof SupplierXmlRejectedError)) throw error;
    return { rejection: error.code };
  }
}

async function readPdf(bytes: Buffer): Promise<SupplierFileWorkerResult> {
  // Loaded only for a PDF: an XML file does not need it.
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  globalThis.Map = NumberedFilesMap;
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
    const files = [...((await document.getAttachments()) ?? [])];
    if (files.length > MAX_ATTACHMENTS) throw new Error('Too many attachments');

    const found: Uint8Array[] = [];
    for (const [key] of files) {
      const content = await document.getAttachmentContent(key);
      if (content && detectInvoiceSyntax(content)) found.push(content);
    }
    return pdfResult(
      found,
      files.map(([, file]) => file.filename),
    );
  } finally {
    await loadingTask.destroy();
  }
}

function pdfResult(
  found: Uint8Array[],
  names: string[],
): SupplierFileWorkerResult {
  const [xml] = found;
  if (!xml) {
    const isNamedInvoice = names.some((name) =>
      INVOICE_FILE_NAMES.has(name.toLowerCase()),
    );
    return {
      count: 0,
      xml: null,
      reading: isNamedInvoice ? { rejection: 'UNSUPPORTED_PROFILE' } : null,
    };
  }
  const isReadable =
    found.length === 1 && xml.byteLength <= SUPPLIER_XML_MAX_BYTES;
  return {
    count: found.length,
    xml: isReadable ? Buffer.from(xml) : null,
    reading: isReadable ? read(xml) : null,
  };
}
