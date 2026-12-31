import type { StorageEngine } from 'multer';
import {
  PDF_MEDIA_TYPE,
  type SupplierMediaType,
  XML_MEDIA_TYPE,
} from './supplier-e-invoice-archive.js';
import { looksLikeXml } from './supplier-e-invoice-xml.js';

export const SUPPLIER_E_INVOICE_MAX_FILES = 10;
export const SUPPLIER_E_INVOICE_MAX_BYTES = 10 * 1024 * 1024;

const MAX_FILENAME_LENGTH = 120;
/** A PDF may start with a few foreign bytes. */
const PDF_SIGNATURE_SEARCH_BYTES = 1024;

const FILE_EMPTY_CODE = 'SUPPLIER_E_INVOICE_FILE_EMPTY';
const FILE_TOO_LARGE_CODE = 'SUPPLIER_E_INVOICE_FILE_TOO_LARGE';
const FILE_TYPE_UNSUPPORTED_CODE = 'SUPPLIER_E_INVOICE_FILE_TYPE_UNSUPPORTED';

export type SupplierUpload = Pick<
  Express.Multer.File,
  'originalname' | 'buffer' | 'size'
>;

/**
 * Keeps uploads in memory up to a limit per file. Multer's own limit fails the whole request; here
 * a file that is too large only loses its bytes and keeps its size, so the others are received.
 */
export function boundedMemoryStorage(maxBytes: number): StorageEngine {
  return {
    _handleFile(_request, file, callback) {
      let chunks: Buffer[] = [];
      let size = 0;
      file.stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) chunks = [];
        else chunks.push(chunk);
      });
      file.stream.once('error', callback);
      file.stream.once('end', () =>
        callback(null, { buffer: Buffer.concat(chunks), size }),
      );
    },
    _removeFile(_request, _file, callback) {
      callback(null);
    },
  };
}

/** The type from the content, or the code of the reason why the file is not received. */
export function checkSupplierUpload(
  file: SupplierUpload,
): { mediaType: SupplierMediaType } | { errorCode: string } {
  if (file.size === 0) return { errorCode: FILE_EMPTY_CODE };
  if (file.size > SUPPLIER_E_INVOICE_MAX_BYTES) {
    return { errorCode: FILE_TOO_LARGE_CODE };
  }
  if (looksLikeXml(file.buffer)) return { mediaType: XML_MEDIA_TYPE };
  const isPdf = file.buffer
    .subarray(0, PDF_SIGNATURE_SEARCH_BYTES)
    .includes('%PDF-');
  return isPdf
    ? { mediaType: PDF_MEDIA_TYPE }
    : { errorCode: FILE_TYPE_UNSUPPORTED_CODE };
}

/** Display name: base name only, no control characters or quotes, bounded length. */
export function supplierFilename(file: SupplierUpload): string {
  // multer reads the multipart filename as latin1
  const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[\p{Cc}\p{Cf}"]/gu, '')
    .trim();
  return Array.from(base).slice(0, MAX_FILENAME_LENGTH).join('') || 'document';
}
