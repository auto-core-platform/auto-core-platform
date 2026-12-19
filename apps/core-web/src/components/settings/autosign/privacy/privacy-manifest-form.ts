import type { PrivacyManifestEntry, PrivacyPdfField } from '@/api/privacy-declaration-templates'

/** One PDF field in the manifest editor. `NONE` means the field is not part of the manifest. */
export type ManifestRow = {
  pdfField: string
  /** Type found in the PDF; `null` when the manifest names a field the PDF does not have. */
  pdfType: PrivacyPdfField['type'] | null
  kind: PrivacyManifestEntry['kind'] | 'NONE'
  purpose: string
  channel: string
  required: boolean
  textSnapshot: string
}

export type ManifestBlockedReason = 'purpose' | 'channel' | 'pair'

const CONTROL_PREFIX = 'ACP~'

const emptyRow = (pdfField: string, pdfType: ManifestRow['pdfType']): ManifestRow => ({
  pdfField,
  pdfType,
  kind: 'NONE',
  purpose: '',
  channel: '',
  required: false,
  textSnapshot: '',
})

/** Rows for every form field of the PDF (except the hidden ACP control fields) plus every manifest entry. */
export function buildManifestRows(fields: readonly PrivacyPdfField[], manifest: readonly PrivacyManifestEntry[]): ManifestRow[] {
  const entries = new Map(manifest.map((entry) => [entry.pdfField, entry]))
  const rows = fields
    .filter((field) => !field.name.startsWith(CONTROL_PREFIX) || entries.has(field.name))
    .map((field) => ({ field: field.name, type: field.type as ManifestRow['pdfType'] }))
  const known = new Set(rows.map((row) => row.field))
  manifest.filter((entry) => !known.has(entry.pdfField)).forEach((entry) => rows.push({ field: entry.pdfField, type: null }))
  return rows.map(({ field, type }) => {
    const entry = entries.get(field)
    return entry
      ? {
          ...emptyRow(field, type),
          kind: entry.kind,
          purpose: entry.purpose ?? '',
          channel: entry.channel ?? '',
          required: entry.required,
          textSnapshot: entry.textSnapshot,
        }
      : emptyRow(field, type)
  })
}

/** Manifest entries of the rows that are in use; purpose and channel only travel with CONSENT. */
export function rowsToManifest(rows: readonly ManifestRow[]): PrivacyManifestEntry[] {
  return rows.flatMap((row): PrivacyManifestEntry[] => {
    if (row.kind === 'NONE') return []
    const consent = row.kind === 'CONSENT'
    return [
      {
        pdfField: row.pdfField,
        kind: row.kind,
        ...(consent && row.purpose ? { purpose: row.purpose as PrivacyManifestEntry['purpose'] } : {}),
        ...(consent && row.channel ? { channel: row.channel as PrivacyManifestEntry['channel'] } : {}),
        required: row.required,
        textSnapshot: row.textSnapshot,
      },
    ]
  })
}

/** First reason the manifest cannot be saved; `null` when it can. Drives the reason line under "Speichern". */
export function manifestBlockedReason(rows: readonly ManifestRow[]): ManifestBlockedReason | null {
  const consents = rows.filter((row) => row.kind === 'CONSENT')
  if (consents.some((row) => !row.purpose)) return 'purpose'
  if (consents.some((row) => !row.channel)) return 'channel'
  const pairs = consents.map((row) => `${row.purpose}/${row.channel}`)
  return new Set(pairs).size === pairs.length ? null : 'pair'
}
