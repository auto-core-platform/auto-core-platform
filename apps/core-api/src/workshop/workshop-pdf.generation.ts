import { readStoredRenderInputText } from './workshop-order-pdf-render-input.js';

export type CachedPdfMetadata = {
  bucket: string;
  key: string;
  generatedAt: Date;
};

export type WorkshopPdfCacheFields = {
  pdf_storage_bucket: string | null;
  pdf_storage_key: string | null;
  pdf_generated_at: Date | null;
  updatedAt: Date;
  pdf_render_input?: unknown;
};

export type WorkshopPdfCacheContext = {
  checkInContentSha256: string | null;
  checkInCompletedAt: Date | null;
  /** Newest change of a task; writing a task does not touch the order. */
  tasksUpdatedAt?: Date | null;
  /** The name a new PDF would print; the company switch and a renamed person do not touch the order. */
  serviceAdvisorName?: string | null;
};

export const readCachedWorkshopPdfMetadata = (
  order: WorkshopPdfCacheFields,
  context: WorkshopPdfCacheContext = {
    checkInContentSha256: null,
    checkInCompletedAt: null,
  },
): CachedPdfMetadata | null => {
  if (
    !order.pdf_storage_key ||
    !order.pdf_storage_bucket ||
    !order.pdf_generated_at
  ) {
    return null;
  }

  const isCacheValid =
    order.pdf_generated_at > new Date(order.updatedAt.getTime() - 2000);

  if (!isCacheValid) {
    return null;
  }

  if (
    context.checkInCompletedAt &&
    order.pdf_generated_at < context.checkInCompletedAt
  ) {
    return null;
  }

  if (
    context.tasksUpdatedAt &&
    order.pdf_generated_at < context.tasksUpdatedAt
  ) {
    return null;
  }

  const storedCheckInSha = readStoredRenderInputText(
    order.pdf_render_input,
    'check_in_content_sha256',
  );
  if (storedCheckInSha !== context.checkInContentSha256) {
    return null;
  }

  const storedAdvisorName = readStoredRenderInputText(
    order.pdf_render_input,
    'service_advisor_name',
  );
  if (storedAdvisorName !== (context.serviceAdvisorName ?? null)) {
    return null;
  }

  return {
    bucket: order.pdf_storage_bucket,
    key: order.pdf_storage_key,
    generatedAt: order.pdf_generated_at,
  };
};
