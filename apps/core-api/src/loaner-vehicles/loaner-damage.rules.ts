export const LOANER_DAMAGE_NOTE_MAX_LENGTH = 500;
/** With the photo cap below this stays under the 2 MB JSON limit of the two protocol routes. */
export const LOANER_DAMAGE_MAX_NEW_PER_PROTOCOL = 4;
/** Client downscales to ~1280px JPEG; this bounds one stored data URL (about 300 KB). */
export const LOANER_DAMAGE_MAX_PHOTO_CHARS = 400_000;
/** JSON body limit of hand-over, return and added charges (photos and fine notices). */
export const LOANER_PROTOCOL_BODY_LIMIT = '6mb';
/** The damage list returns at most this many (newest) damages. */
export const LOANER_DAMAGE_LIST_LIMIT = 50;
export const LOANER_DAMAGE_PHOTO_PATTERN =
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
