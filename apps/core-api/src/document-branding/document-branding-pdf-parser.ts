import {
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  IsolatedWorkerError,
  type IsolatedWorkerFailure,
  runIsolatedWorker,
} from '../common/process/isolated-worker.js';
import { pdfStructureText } from './document-branding-pdf-structure-text.js';

const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_PROCESS_MEMORY_BYTES = 256 * 1024 * 1024;
const MAX_PROCESS_WALL_TIME_MS = 15_000;
const WORKER_HEAP_MB = 192;
const WORKER_SEMI_SPACE_MB = 16;

type PdfWorkerResult = {
  pageCount: number;
  width: number;
  height: number;
  raster: Buffer;
};

/** How a failure of the process itself is answered; the worker names its own reasons. */
const PROCESS_FAILURES: Partial<
  Record<IsolatedWorkerFailure, { code: string; message: string }>
> = {
  TIMEOUT: {
    code: 'BRAND_PDF_PROCESS_TIMEOUT',
    message: 'PDF validation exceeded its 15-second processing limit.',
  },
  MEMORY: {
    code: 'BRAND_PDF_MEMORY_LIMIT',
    message: 'PDF validation exceeded its 256 MiB process limit.',
  },
};

export type DocumentBrandPdfRaster = {
  pageCount: number;
  width: number;
  height: number;
  raster: Buffer;
  warning: 'PDF_ADDITIONAL_PAGES_IGNORED' | null;
};

export class DocumentBrandingPdfParser {
  static readonly memoryLimitBytes = MAX_PROCESS_MEMORY_BYTES;
  static readonly wallTimeLimitMs = MAX_PROCESS_WALL_TIME_MS;

  async validateAndRasterize(bytes: Buffer): Promise<DocumentBrandPdfRaster> {
    if (bytes.byteLength > MAX_INPUT_BYTES) {
      throw new PayloadTooLargeException({
        code: 'BRAND_UPLOAD_TOO_LARGE',
        message: 'Document branding upload exceeds its size limit.',
      });
    }
    if (!startsWithPdfSignature(bytes)) {
      throw parserException('BRAND_PDF_INVALID', 'The PDF file is malformed.');
    }
    if (hasEncryptedTrailer(bytes)) {
      throw parserException(
        'BRAND_PDF_ENCRYPTED',
        'Encrypted PDF files are not accepted.',
      );
    }

    return this.runIsolatedParser(bytes);
  }

  private async runIsolatedParser(
    bytes: Buffer,
  ): Promise<DocumentBrandPdfRaster> {
    let result: PdfWorkerResult;
    try {
      result = await runIsolatedWorker<PdfWorkerResult>({
        worker: new URL(
          './document-branding-pdf-parser-worker.ts',
          import.meta.url,
        ),
        request: { bytes },
        memoryLimitBytes: MAX_PROCESS_MEMORY_BYTES,
        wallTimeMs: MAX_PROCESS_WALL_TIME_MS,
        heapMb: WORKER_HEAP_MB,
        semiSpaceMb: WORKER_SEMI_SPACE_MB,
      });
    } catch (error) {
      if (!(error instanceof IsolatedWorkerError)) throw error;
      throw toParserException(error);
    }
    return {
      pageCount: result.pageCount,
      width: result.width,
      height: result.height,
      raster: Buffer.from(result.raster),
      warning: result.pageCount > 1 ? 'PDF_ADDITIONAL_PAGES_IGNORED' : null,
    };
  }
}

function toParserException(
  error: IsolatedWorkerError,
): UnprocessableEntityException {
  if (error.code) return parserException(error.code, error.message);
  const { code, message } = PROCESS_FAILURES[error.reason] ?? {
    code: 'BRAND_PDF_INVALID',
    message: 'PDF validation could not safely process this file.',
  };
  return parserException(code, message);
}

function startsWithPdfSignature(bytes: Buffer): boolean {
  return bytes.subarray(0, 5).toString('ascii') === '%PDF-';
}

function hasEncryptedTrailer(bytes: Buffer): boolean {
  return /\/Encrypt\b/.test(pdfStructureText(bytes));
}

function parserException(
  code: string,
  message: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({ code, message });
}
