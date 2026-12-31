import {
  type IsolatedWorkerFailure,
  IsolatedWorkerError,
  runIsolatedWorker,
} from '../../common/process/isolated-worker.js';
import type { ParsedSupplierEInvoice } from './supplier-e-invoice-parser.js';
import type { SupplierXmlRejection } from './supplier-e-invoice-xml.js';

const MEGABYTE = 1024 * 1024;
const MEMORY_LIMIT_BYTES = 256 * MEGABYTE;
/** Stops an attachment that unpacks to far more than its file. */
const RESIDENT_LIMIT_BYTES = 512 * MEGABYTE;
const WALL_TIME_MS = 15_000;
const HEAP_MB = 192;
const SEMI_SPACE_MB = 16;
/** Every file starts a process; more at a time would take the memory of the API. */
const MAX_PARALLEL_WORKERS = 2;

/** What one invoice XML says, or why it was not read. */
export type SupplierXmlReading =
  { parsed: ParsedSupplierEInvoice } | { rejection: SupplierXmlRejection };

export type SupplierFileReading =
  | { kind: 'NONE' }
  | { kind: 'XML'; xml: Buffer; reading: SupplierXmlReading }
  | {
      kind: 'REJECTED';
      finding:
        | 'AMBIGUOUS_PAYLOAD'
        | 'PDF_UNREADABLE'
        | 'UNSUPPORTED_PROFILE'
        | 'XML_TOO_LARGE';
    };

export type SupplierFileWorkerRequest = { bytes: Buffer; isPdf: boolean };

/** How many invoices the file holds, and what the one that can be read says. */
export type SupplierFileWorkerResult = {
  count: number;
  /** The XML taken out of a PDF. */
  xml: Uint8Array | null;
  reading: SupplierXmlReading | null;
};

/** The other failures say nothing about the file: the check can be repeated. */
const FAILURES_OF_THE_FILE: ReadonlySet<IsolatedWorkerFailure> = new Set([
  'REPORTED',
  'MEMORY',
]);

/** Finds the one invoice XML by content and reads it, both in an isolated process. */
export async function readSupplierFile(
  file: Buffer,
  isPdf: boolean,
): Promise<SupplierFileReading> {
  let result: SupplierFileWorkerResult;
  try {
    result = await withWorkerSlot(() =>
      runIsolatedWorker<SupplierFileWorkerResult>({
        worker: new URL('./supplier-e-invoice-worker.ts', import.meta.url),
        request: { bytes: file, isPdf } satisfies SupplierFileWorkerRequest,
        memoryLimitBytes: MEMORY_LIMIT_BYTES,
        residentLimitBytes: RESIDENT_LIMIT_BYTES,
        wallTimeMs: WALL_TIME_MS,
        heapMb: HEAP_MB,
        semiSpaceMb: SEMI_SPACE_MB,
      }),
    );
  } catch (error) {
    if (
      !(error instanceof IsolatedWorkerError) ||
      !FAILURES_OF_THE_FILE.has(error.reason)
    ) {
      throw error;
    }
    return isPdf
      ? { kind: 'REJECTED', finding: 'PDF_UNREADABLE' }
      : { kind: 'XML', xml: file, reading: { rejection: 'XML_MALFORMED' } };
  }
  return isPdf ? pdfReading(result) : xmlReading(file, result);
}

function xmlReading(
  file: Buffer,
  { reading }: SupplierFileWorkerResult,
): SupplierFileReading {
  if (!reading) throw new Error('The worker did not read the XML.');
  return { kind: 'XML', xml: file, reading };
}

function pdfReading({
  count,
  xml,
  reading,
}: SupplierFileWorkerResult): SupplierFileReading {
  if (count === 0) {
    return reading
      ? { kind: 'REJECTED', finding: 'UNSUPPORTED_PROFILE' }
      : { kind: 'NONE' };
  }
  if (count > 1) return { kind: 'REJECTED', finding: 'AMBIGUOUS_PAYLOAD' };
  return xml && reading
    ? { kind: 'XML', xml: Buffer.from(xml), reading }
    : { kind: 'REJECTED', finding: 'XML_TOO_LARGE' };
}

let running = 0;
const waiting: Array<() => void> = [];

/** First come, first served; a finished run hands its slot on. */
async function withWorkerSlot<T>(run: () => Promise<T>): Promise<T> {
  if (running < MAX_PARALLEL_WORKERS) running += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}
