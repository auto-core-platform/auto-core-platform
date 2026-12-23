import type { AgentProposal } from '@/api/agent-proposals'
import { i18n } from '@/lib/i18n'
import {
  formatProposalFieldValue,
  parseCustomerProposalDiff,
  translateProposalWarning,
} from './agent-proposal-customer-preview'

const NS = 'agent'

type WarningSource = Pick<AgentProposal, 'action_type' | 'preview_json'>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const translate = (key: string, values?: Record<string, string>): string =>
  String(i18n.t(`changePreview.warnings.${key}` as never, { ns: NS, ...values }))

/** `preview` (MCP write) and `result` (submitted proposal) of a stored preview. */
function previewSections(previewJson: unknown): Array<Record<string, unknown>> {
  if (!isRecord(previewJson)) return []
  return [previewJson.preview, previewJson.result].filter(isRecord)
}

const listOf = (section: Record<string, unknown>, key: string): unknown[] => {
  const list = section[key]
  return Array.isArray(list) ? list : []
}

/** "35.120 km → 55 km: …" for a warning that belongs to a changed field. */
function fieldWarnings(previewJson: unknown): Map<string, string> {
  const rows = new Map<string, string>()
  for (const { field, warning, before, after } of parseCustomerProposalDiff(previewJson)) {
    if (!warning) continue
    const shown = [before, after].map((value) => formatProposalFieldValue(field, value ?? null) ?? '—')
    rows.set(warning, `${shown.join(' → ')}: ${translateProposalWarning(warning) ?? translate('other')}`)
  }
  return rows
}

function duplicateCustomerWarning({ action_type, preview_json }: WarningSource): string[] {
  if (!action_type.startsWith('customer.')) return []
  const candidates = previewSections(preview_json).flatMap((section) => listOf(section, 'duplicate_candidates'))
  if (candidates.length === 0) return []
  const names = candidates
    .flatMap((candidate) =>
      isRecord(candidate) && typeof candidate.display_name_initials === 'string'
        ? [candidate.display_name_initials]
        : [],
    )
    .join(', ')
  return [names ? translate('duplicate_customer', { names }) : translate('duplicate_customer_unnamed')]
}

/** The localized warnings of a proposal preview; empty when the preview has none. */
export function proposalWarnings(proposal: WarningSource): string[] {
  const byField = fieldWarnings(proposal.preview_json)
  const listed = previewSections(proposal.preview_json).flatMap((section) => listOf(section, 'warnings'))
  const texts = [...new Set([...byField.keys(), ...listed])].map((warning) => {
    if (typeof warning !== 'string') return translate('other')
    return byField.get(warning) ?? translateProposalWarning(warning) ?? translate('other')
  })
  return [...new Set([...texts, ...duplicateCustomerWarning(proposal)])]
}

export const hasProposalWarnings = (proposal: WarningSource) => proposalWarnings(proposal).length > 0
