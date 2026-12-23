import type { components } from '@/api/generated/openapi'

type AccountingExportBlockerDto = components['schemas']['AccountingExportBlockerDto']

export type PreviewBlockerGroup = {
  code: string
  /** First blocker of the reason; carries the message shown once for the group. */
  blocker: AccountingExportBlockerDto
  /** Distinct documents; 0 for period or profile blockers that name none. */
  documentCount: number
  documentNumbers: string[]
}

/** One group per blocker code, in the order the reasons first appear. */
export function groupPreviewBlockers(blockers: AccountingExportBlockerDto[]): PreviewBlockerGroup[] {
  const byCode = new Map<string, AccountingExportBlockerDto[]>()
  for (const blocker of blockers) {
    byCode.set(blocker.code, [...(byCode.get(blocker.code) ?? []), blocker])
  }
  return [...byCode].map(([code, items]) => ({
    code,
    blocker: items[0],
    documentCount: new Set(items.flatMap((item) => item.documentId ?? item.documentNumber ?? [])).size,
    documentNumbers: [...new Set(items.flatMap((item) => item.documentNumber ?? []))],
  }))
}
