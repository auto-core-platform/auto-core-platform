import { createPreviewThrottle } from '../common/throttling/preview.throttling.js';

export const {
  options: INVOICE_PREVIEW_THROTTLER_OPTIONS,
  guard: InvoicePreviewThrottlerGuard,
} = createPreviewThrottle('invoice-preview', /\/invoices\/[^/]+\/preview\/?$/i);
