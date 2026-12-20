import { Check, Minus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { translateEnumWithGenericFallback } from '@/lib/i18n'

export type ConsentPreferenceRow = {
  channel: string
  purpose: string
  effective_status: string | null
  allowed: boolean
  reason?: string
  source?: string | null
  signature_request_id?: string | null
}

const KNOWN_REASONS = [
  'MARKETING_PERMISSION_MISSING',
  'CONTACT_WITHDRAWN',
  'PROCESSING_RESTRICTED',
  'NO_CONTACT_POINT',
  'SOFT_OPT_IN_INCOMPLETE',
] as const

type KnownReason = (typeof KNOWN_REASONS)[number]

function asKnownReason(reason: string | undefined): KnownReason | null {
  return KNOWN_REASONS.find((known) => known === reason) ?? null
}

function useReasonLabels(): Record<KnownReason, string> {
  const { t } = useTranslation('customers')
  return {
    MARKETING_PERMISSION_MISSING: t('consent.reasons.MARKETING_PERMISSION_MISSING'),
    CONTACT_WITHDRAWN: t('consent.reasons.CONTACT_WITHDRAWN'),
    PROCESSING_RESTRICTED: t('consent.reasons.PROCESSING_RESTRICTED'),
    NO_CONTACT_POINT: t('consent.reasons.NO_CONTACT_POINT'),
    SOFT_OPT_IN_INCOMPLETE: t('consent.reasons.SOFT_OPT_IN_INCOMPLETE'),
  }
}

function mostCommon(values: readonly string[]): string | null {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  let best: string | null = null
  for (const [value, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = value
  return best
}

export function buildConsentMatrix(rows: readonly ConsentPreferenceRow[]) {
  const purposes = Array.from(new Set(rows.map((row) => row.purpose)))
  const channels = Array.from(new Set(rows.map((row) => row.channel)))
  const cells = new Map(rows.map((row) => [`${row.purpose}|${row.channel}`, row]))
  return { purposes, channels, cell: (purpose: string, channel: string) => cells.get(`${purpose}|${channel}`) }
}

function cellReason(row: ConsentPreferenceRow, reasons: Record<KnownReason, string>, fallback: string) {
  const key = asKnownReason(row.reason)
  return key ? reasons[key] : fallback
}

function MatrixCell({ label, blocked, showText }: { label: string | null; blocked: boolean; showText: boolean }) {
  return (
    <td className='min-w-0 px-1 py-2.5 text-center align-middle'>
      {label === null ? (
        <span className='text-muted-foreground'>—</span>
      ) : showText ? (
        <span className='break-words text-xs text-muted-foreground hyphens-auto'>{label}</span>
      ) : (
        <span role='img' aria-label={label} title={label} className='inline-flex min-h-6 items-center'>
          {blocked ? (
            <Minus className='size-4 text-muted-foreground' aria-hidden />
          ) : (
            <Check className='size-4 text-success' aria-hidden />
          )}
        </span>
      )}
    </td>
  )
}

/** Purposes as rows, channels as columns: every label once; cells are icons, the blocked reason is stated once. */
export function ConsentPreferencesMatrix({ rows }: { rows: readonly ConsentPreferenceRow[] }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const reasons = useReasonLabels()
  const { purposes, channels, cell } = buildConsentMatrix(rows)
  const commonReason = mostCommon(
    rows.filter((row) => !row.allowed).map((row) => cellReason(row, reasons, t('consent.no'))),
  )

  return (
    <div data-testid='consent-preferences-matrix' className='space-y-2'>
      <table className='w-full table-fixed border-collapse text-sm'>
        <caption className='sr-only'>{t('consent.allowed')}</caption>
        <thead>
          <tr className='border-b border-border text-xs text-muted-foreground'>
            <th scope='col' className='w-2/5 py-2 pr-2 text-left font-medium'>
              <span className='inline-flex items-center gap-1'>
                {t('consent.purpose')}
                <InfoHint label={t('consent.legendLabel')}>{t('consent.legend')}</InfoHint>
              </span>
            </th>
            {channels.map((channel) => (
              <th key={channel} scope='col' className='min-w-0 break-words px-1 py-2 text-center font-medium'>
                {translateEnumWithGenericFallback('consentChannel', channel)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {purposes.map((purpose) => (
            <tr key={purpose} className='border-b border-border last:border-0'>
              <th scope='row' className='min-w-0 break-words hyphens-auto py-2.5 pr-2 text-left text-sm font-medium text-foreground'>
                {translateEnumWithGenericFallback('consentPurpose', purpose)}
              </th>
              {channels.map((channel) => {
                const row = cell(purpose, channel)
                const label = row ? (row.allowed ? t('consent.yes') : cellReason(row, reasons, t('consent.no'))) : null
                return (
                  <MatrixCell
                    key={channel}
                    label={label}
                    blocked={row ? !row.allowed : false}
                    showText={row ? !row.allowed && label !== commonReason : false}
                  />
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {commonReason ? (
        <p data-testid='consent-blocked-reasons' className='text-xs text-muted-foreground'>
          {t('consent.blockedLine', { reasons: commonReason })}
        </p>
      ) : null}
    </div>
  )
}
