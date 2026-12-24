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

/** Items per reason code, in the order the reasons first appear. */
export function groupByCode<T extends { code: string }>(items: T[]): [string, T[]][] {
  const byCode = new Map<string, T[]>()
  for (const item of items) {
    byCode.set(item.code, [...(byCode.get(item.code) ?? []), item])
  }
  return [...byCode]
}

/** One group per blocker code. */
export function groupPreviewBlockers(blockers: AccountingExportBlockerDto[]): PreviewBlockerGroup[] {
  return groupByCode(blockers).map(([code, items]) => ({
    code,
    blocker: items[0],
    documentCount: new Set(items.flatMap((item) => item.documentId ?? item.documentNumber ?? [])).size,
    documentNumbers: [...new Set(items.flatMap((item) => item.documentNumber ?? []))],
  }))
}
