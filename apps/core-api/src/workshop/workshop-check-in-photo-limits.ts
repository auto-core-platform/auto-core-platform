import type { UploadImageResizeLimits } from '../common/media/image-processing.types.js';

/** 48 MP phone photos (8064x6048) plus headroom; the web app normally shrinks them first. */
export const CHECK_IN_PHOTO_LIMIT_INPUT_PIXELS = 50_000_000;

/** Max dimensions for check-in photos after server-side normalisation. */
export const CHECK_IN_PHOTO_MAIN_LIMITS: UploadImageResizeLimits = {
  maxWidth: 2048,
  maxHeight: 2048,
};
