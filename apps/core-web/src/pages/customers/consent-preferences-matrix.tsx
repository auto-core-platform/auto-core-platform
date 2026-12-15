import { Check, Minus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatStatusLabel, translateEnumWithGenericFallback } from '@/lib/i18n'

export type ConsentPreferenceRow = {
  channel: string
  purpose: string
  effective_status: string | null
  allowed: boolean
  reason?: string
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

export function buildConsentMatrix(rows: readonly ConsentPreferenceRow[]) {
  const purposes = Array.from(new Set(rows.map((row) => row.purpose)))
  const channels = Array.from(new Set(rows.map((row) => row.channel)))
  const cells = new Map(rows.map((row) => [`${row.purpose}|${row.channel}`, row]))
  return { purposes, channels, cell: (purpose: string, channel: string) => cells.get(`${purpose}|${channel}`) }
}

function MatrixCell({ row }: { row: ConsentPreferenceRow | undefined }) {
  const { t } = useTranslation('customers')
  const reasons = useReasonLabels()
  if (!row) return <td className='px-1 py-2.5 text-center text-muted-foreground'>—</td>
  const reasonKey = asKnownReason(row.reason)
  return (
    <td className='px-1 py-2.5 align-middle'>
      <div className='flex flex-col items-center gap-0.5 text-center'>
      {row.allowed ? (
        <span role='img' aria-label={t('consent.yes')}>
          <Check className='size-4 text-success' aria-hidden />
        </span>
      ) : reasonKey ? (
        <span className='text-xs text-muted-foreground'>{reasons[reasonKey]}</span>
      ) : (
        <span role='img' aria-label={t('consent.no')}>
          <Minus className='size-4 text-muted-foreground' aria-hidden />
        </span>
      )}
      {row.effective_status ? (
        <span className='text-xs text-muted-foreground'>{formatStatusLabel(row.effective_status)}</span>
      ) : null}
      </div>
    </td>
  )
}

/** Purposes as rows, channels as columns: every label appears once, cells hold only the state. */
export function ConsentPreferencesMatrix({ rows }: { rows: readonly ConsentPreferenceRow[] }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const { purposes, channels, cell } = buildConsentMatrix(rows)

  return (
    <div data-testid='consent-preferences-matrix' className='space-y-2'>
      <table className='w-full table-fixed border-collapse text-sm'>
        <caption className='sr-only'>{t('consent.allowed')}</caption>
        <thead>
          <tr className='border-b border-border text-xs text-muted-foreground'>
            <th scope='col' className='w-1/3 py-2 pr-2 text-left font-medium'>
              {t('consent.purpose')}
            </th>
            {channels.map((channel) => (
              <th key={channel} scope='col' className='px-1 py-2 text-center font-medium'>
                {translateEnumWithGenericFallback('consentChannel', channel)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {purposes.map((purpose) => (
            <tr key={purpose} className='border-b border-border last:border-0'>
              <th scope='row' className='py-2.5 pr-2 text-left text-sm font-medium text-foreground'>
                {translateEnumWithGenericFallback('consentPurpose', purpose)}
              </th>
              {channels.map((channel) => (
                <MatrixCell key={channel} row={cell(purpose, channel)} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className='text-xs text-muted-foreground'>{t('consent.legend')}</p>
    </div>
  )
}
