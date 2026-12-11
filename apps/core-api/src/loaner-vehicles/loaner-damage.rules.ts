export const LOANER_DAMAGE_NOTE_MAX_LENGTH = 500;
export const LOANER_DAMAGE_MAX_NEW_PER_PROTOCOL = 20;
/** Client downscales to ~1280px JPEG; this bounds the stored data URL (about 600 KB). */
export const LOANER_DAMAGE_MAX_PHOTO_CHARS = 800_000;
export const LOANER_DAMAGE_PHOTO_PATTERN =
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
