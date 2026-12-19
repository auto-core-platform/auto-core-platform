import { CustomerConsentChannel, CustomerConsentPurpose } from '@prisma/client';

/** Field kinds of the manifest (ADR-0049 §6.2). */
export const MANIFEST_KINDS = [
  'NOTICE',
  'CONSENT',
  'CONTROL',
  'PREFILL',
] as const;
export type ManifestKind = (typeof MANIFEST_KINDS)[number];

/** Hidden control fields every privacy declaration carries (ADR-0049 §6.1). */
export const CONTROL_FIELD_NAMES = [
  'ACP~RequestId',
  'ACP~TemplateVersionId',
  'ACP~ControllerLegalEntityId',
] as const;

export const MAX_MANIFEST_ENTRIES = 100;
export const MAX_FIELD_NAME_LENGTH = 200;
export const MAX_TEXT_SNAPSHOT_LENGTH = 5000;

/** Manifest entry as stored (snake_case, ADR-0049 §6.2) and as the API sends it. */
export type ManifestEntry = {
  pdf_field: string;
  kind: ManifestKind;
  purpose?: CustomerConsentPurpose;
  channel?: CustomerConsentChannel;
  required: boolean;
  text_snapshot: string;
};

export class ManifestShapeError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** Structural rules a draft manifest must always satisfy (the PDF is checked separately at publish). */
export function assertManifestShape(entries: readonly ManifestEntry[]): void {
  if (entries.length > MAX_MANIFEST_ENTRIES) {
    throw new ManifestShapeError('fieldManifest', 'The manifest is too long.');
  }
  const names = new Set<string>();
  const pairs = new Set<string>();
  for (const entry of entries) {
    const name = entry.pdf_field;
    if (names.has(name)) {
      throw new ManifestShapeError(name, 'The PDF field is listed twice.');
    }
    names.add(name);
    if (entry.kind === 'CONSENT') {
      if (!entry.purpose || !entry.channel) {
        throw new ManifestShapeError(
          name,
          'A consent field needs a purpose and a channel.',
        );
      }
      const pair = `${entry.purpose}/${entry.channel}`;
      if (pairs.has(pair)) {
        throw new ManifestShapeError(
          name,
          'This purpose and channel already has a consent field.',
        );
      }
      pairs.add(pair);
    } else if (entry.purpose || entry.channel) {
      throw new ManifestShapeError(
        name,
        'Only consent fields have a purpose and a channel.',
      );
    }
  }
}

/** Reads a stored JSON value back into entries; anything unexpected is dropped, never trusted. */
export function readManifest(value: unknown): ManifestEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): ManifestEntry[] => {
    if (typeof item !== 'object' || item === null) {
      return [];
    }
    const row = item as Record<string, unknown>;
    if (
      typeof row.pdf_field !== 'string' ||
      !MANIFEST_KINDS.includes(row.kind as ManifestKind)
    ) {
      return [];
    }
    return [
      {
        pdf_field: row.pdf_field,
        kind: row.kind as ManifestKind,
        ...(typeof row.purpose === 'string'
          ? { purpose: row.purpose as CustomerConsentPurpose }
          : {}),
        ...(typeof row.channel === 'string'
          ? { channel: row.channel as CustomerConsentChannel }
          : {}),
        required: row.required === true,
        text_snapshot:
          typeof row.text_snapshot === 'string' ? row.text_snapshot : '',
      },
    ];
  });
}
