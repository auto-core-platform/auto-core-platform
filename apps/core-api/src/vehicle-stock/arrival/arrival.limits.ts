export const ARRIVAL_DAMAGE_MAX = 6;
/** The client downscales to about 1280px JPEG; this bounds one stored data URL (about 300 KB). */
export const ARRIVAL_PHOTO_MAX_CHARS = 400_000;
export const ARRIVAL_SIGNATURE_MAX_CHARS = 200_000;
export const ARRIVAL_PHOTO_PATTERN =
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
