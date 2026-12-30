import {
  IsolatedWorkerError,
  runIsolatedWorker,
} from '../../common/process/isolated-worker.js';

const MEGABYTE = 1024 * 1024;
const MEMORY_LIMIT_BYTES = 256 * MEGABYTE;
/** Stops an attachment that unpacks to far more than its file. */
const RESIDENT_LIMIT_BYTES = 512 * MEGABYTE;
const WALL_TIME_MS = 15_000;
const HEAP_MB = 192;
const SEMI_SPACE_MB = 16;

export type EmbeddedInvoiceXml =
  | { kind: 'NONE' }
  | { kind: 'XML'; xml: Buffer }
  | {
      kind: 'REJECTED';
      finding: 'AMBIGUOUS_PAYLOAD' | 'PDF_UNREADABLE' | 'XML_TOO_LARGE';
    };

/** How many invoices the PDF holds, and the bytes when it is exactly one of a readable size. */
type WorkerResult = { count: number; xml: Uint8Array | null };

/** The one invoice XML inside a PDF, found by content in an isolated process. */
export async function extractEmbeddedInvoiceXml(
  pdf: Buffer,
): Promise<EmbeddedInvoiceXml> {
  let result: WorkerResult;
  try {
    result = await runIsolatedWorker<WorkerResult>({
      worker: new URL('./supplier-e-invoice-pdf-worker.ts', import.meta.url),
      request: { bytes: pdf },
      memoryLimitBytes: MEMORY_LIMIT_BYTES,
      residentLimitBytes: RESIDENT_LIMIT_BYTES,
      wallTimeMs: WALL_TIME_MS,
      heapMb: HEAP_MB,
      semiSpaceMb: SEMI_SPACE_MB,
    });
  } catch (error) {
    // A process that never started says nothing about the file.
    if (
      !(error instanceof IsolatedWorkerError) ||
      error.reason === 'NOT_STARTED'
    ) {
      throw error;
    }
    return { kind: 'REJECTED', finding: 'PDF_UNREADABLE' };
  }
  if (result.count === 0) return { kind: 'NONE' };
  if (result.count > 1)
    return { kind: 'REJECTED', finding: 'AMBIGUOUS_PAYLOAD' };
  return result.xml
    ? { kind: 'XML', xml: Buffer.from(result.xml) }
    : { kind: 'REJECTED', finding: 'XML_TOO_LARGE' };
}
