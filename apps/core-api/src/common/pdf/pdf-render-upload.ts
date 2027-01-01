import { PdfStorageConfigurationError } from './pdf-bucket.js';

export type PdfUploadResult = {
  bucket: string;
  key: string;
  etag: string | null;
};

const isClientError = (error: unknown): boolean => {
  const maybeStatus = (error as { status?: unknown } | null | undefined)
    ?.status;
  const status = typeof maybeStatus === 'number' ? maybeStatus : undefined;
  return status !== undefined && status >= 400 && status < 500;
};

/** Waits before the second and the third attempt; each is stretched by a random factor from 1 to 2. */
const RETRY_WAITS_MS = [1000, 2000];

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The latest error with the most frequent message, so a single odd failure does not hide the usual one. */
function mainError(errors: unknown[]): unknown {
  const messageOf = (error: unknown) =>
    (error as { message?: unknown } | null | undefined)?.message;
  const countOf = (error: unknown) =>
    errors.filter((other) => messageOf(other) === messageOf(error)).length;
  const highest = Math.max(...errors.map(countOf));
  return errors.findLast((error) => countOf(error) === highest);
}

/** Up to three attempts. A 4xx answer or a missing bucket fails at once, another attempt would not help. */
export async function renderAndUploadPdf(params: {
  render: () => Promise<Buffer>;
  upload: (pdf: Buffer) => Promise<PdfUploadResult>;
  onRetry?: (error: unknown, attempt: number) => void;
}): Promise<PdfUploadResult> {
  const errors: unknown[] = [];
  for (;;) {
    try {
      const pdf = await params.render();
      return await params.upload(pdf);
    } catch (error) {
      if (
        isClientError(error) ||
        error instanceof PdfStorageConfigurationError
      ) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      errors.push(error);
      if (errors.length > RETRY_WAITS_MS.length) throw mainError(errors);
      params.onRetry?.(error, errors.length);
      await wait(
        Math.round((1 + Math.random()) * RETRY_WAITS_MS[errors.length - 1]),
      );
    }
  }
}
