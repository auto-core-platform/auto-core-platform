import { createPreviewThrottle } from '../common/throttling/preview.throttling.js';

export const WORKSHOP_ESTIMATE_PREVIEW_THROTTLER = 'workshop-estimate-preview';

export const {
  options: WORKSHOP_ESTIMATE_PREVIEW_THROTTLER_OPTIONS,
  guard: WorkshopEstimatePreviewThrottlerGuard,
} = createPreviewThrottle(
  WORKSHOP_ESTIMATE_PREVIEW_THROTTLER,
  /\/workshop\/estimates\/[^/]+\/preview\/?$/i,
);
