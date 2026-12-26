import type { AccountingExportDocumentKind } from './accounting-export.types.js';

export type ManifestEntry = {
  id: string;
  kind: AccountingExportDocumentKind;
  number: string | null;
  date: string;
  snapshotHash?: string;
  part?: string;
  bookedGross?: string;
};

/** The stored manifest; anything that is not a document entry is skipped. */
export function readManifest(value: unknown): ManifestEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (entry): entry is ManifestEntry =>
      typeof (entry as ManifestEntry | null)?.id === 'string' &&
      typeof (entry as ManifestEntry).kind === 'string',
  );
}

export function manifestKey(document: {
  kind: AccountingExportDocumentKind;
  id: string;
  part?: string;
}): string {
  const key = `${document.kind}:${document.id}`;
  return document.part ? `${key}:${document.part}` : key;
}
