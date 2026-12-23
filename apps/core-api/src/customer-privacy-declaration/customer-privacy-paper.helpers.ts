import { BadRequestException } from '@nestjs/common';
import type { SignatureConsentChoice } from '../customer-consent/customer-consent-signature-ledger.service.js';
import {
  readManifest,
  type ManifestEntry,
} from '../settings/privacy-declaration/privacy-declaration-manifest.js';
import {
  addIsoDays,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';

/** A photo of a signed page or a scan; the same limit as other original documents. */
export const MAX_PAPER_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** `PURPOSE:CHANNEL`, how the form names one ticked consent box. */
export function consentChoiceKey(purpose: string, channel: string): string {
  return `${purpose}:${channel}`;
}

type ConsentEntry = ManifestEntry &
  Required<Pick<ManifestEntry, 'purpose' | 'channel'>>;

/** The consent boxes of a template version. */
export function consentEntries(manifest: unknown): ConsentEntry[] {
  return readManifest(manifest).filter(
    (entry): entry is ConsentEntry =>
      entry.kind === 'CONSENT' &&
      entry.purpose !== undefined &&
      entry.channel !== undefined,
  );
}

/**
 * The choices of a signed paper: every box of the signed version, ticked when its key was sent. A key the version
 * does not have is refused.
 */
export function paperChoices(
  manifest: unknown,
  granted: readonly string[],
): SignatureConsentChoice[] {
  const entries = consentEntries(manifest);
  const known = new Set(
    entries.map((entry) => consentChoiceKey(entry.purpose, entry.channel)),
  );
  if (granted.some((key) => !known.has(key))) {
    throw new BadRequestException({
      code: 'PRIVACY_PAPER_UNKNOWN_CONSENT',
      message: 'A consent is not part of this version of the declaration.',
    });
  }
  const ticked = new Set(granted);
  return entries.map((entry) => ({
    purpose: entry.purpose,
    channel: entry.channel,
    textSnapshot: entry.text_snapshot,
    selected: ticked.has(consentChoiceKey(entry.purpose, entry.channel)),
  }));
}

const SIGNING_TIME_ZONE = 'Europe/Vienna';

const VIENNA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: SIGNING_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Midnight at the start of a calendar day in Vienna. */
function viennaDayStart(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return zonedWallClockToUtc(SIGNING_TIME_ZONE, year, month, date, 0, 0);
}

/**
 * The signing day as instants: `suppliedAt` (noon UTC, or now for a signature of today) orders the receipt;
 * `dayStart` and `dayEnd` bound the Vienna calendar day, so a choice made after it is newer than the paper.
 */
export function signingDay(
  signedOn: string,
  now: Date,
): { suppliedAt: Date; dayStart: Date; dayEnd: Date } {
  const noon = new Date(`${signedOn}T12:00:00.000Z`);
  const valid =
    !Number.isNaN(noon.getTime()) && noon.toISOString().startsWith(signedOn);
  if (!valid || signedOn > VIENNA_DAY.format(now)) {
    throw new BadRequestException({
      code: 'PRIVACY_PAPER_DATE_INVALID',
      message: 'The signing date must be a day that is not in the future.',
    });
  }
  return {
    suppliedAt: noon > now ? now : noon,
    dayStart: viennaDayStart(signedOn),
    dayEnd: new Date(viennaDayStart(addIsoDays(signedOn, 1)).getTime() - 1),
  };
}
