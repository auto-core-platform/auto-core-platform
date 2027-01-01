import { useTranslation } from 'react-i18next'

import { useCanEditPaymentTerms } from '@/components/customers/use-can-edit-payment-terms'
import { InfoHint } from '@/components/ui/info-hint'
import type { CustomerMergeFieldSources, CustomerMergePreview } from '@/api/customer-merge'
import { CustomerPhoneLine } from '@/components/customers/CustomerOtherPhones'
import { describeMergeField, differingMergeFields, phonesAfterMerge } from './customer-merge-view'

type CustomerMergePreviewPanelProps = {
  preview: CustomerMergePreview
  fieldSources: CustomerMergeFieldSources
  onChange: (fieldSources: CustomerMergeFieldSources) => void
}

const SIDES = ['source', 'target'] as const
const COUNTS = ['vehicles', 'workshopOrders', 'salesOrders', 'invoices', 'legacyDocuments', 'tyreSets', 'notes'] as const

/** Without the permission the target keeps its terms (AUT-2827): both values are shown, nothing to choose. */
function KeptPaymentTerms({ values }: { values: { side: (typeof SIDES)[number]; label: string; value: string }[] }) {
  const { t } = useTranslation('customers')
  return (
    <div className='space-y-1' data-testid='customer-merge-payment-terms-kept'>
      <div className='flex items-center gap-2'>
        <span className='text-sm font-medium'>{t('merge.groups.paymentTerms')}</span>
        <InfoHint label={t('dialog.paymentTerms.readOnlyHintLabel')}>{t('dialog.paymentTerms.readOnlyHint')}</InfoHint>
      </div>
      <dl className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
        {values.map(({ side, label, value }) => (
          <div key={side} className='min-w-0 break-words rounded-md border p-2 text-sm'>
            <dt className='text-xs text-muted-foreground'>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className='text-xs text-muted-foreground'>{t('merge.paymentTermsKept')}</p>
    </div>
  )
}

/** AUT-4905: every number is kept; the ones above the limit are named before the merge. */
function PhonesAfterMerge({ preview, side }: { preview: CustomerMergePreview; side: (typeof SIDES)[number] | undefined }) {
  const { t } = useTranslation('customers')
  const phones = phonesAfterMerge(preview, side)
  if (phones.length < 2) return null
  const excess = phones.slice(preview.phoneLimit).map((entry) => entry.phone)
  return (
    <div className='space-y-1' data-testid='customer-merge-phones'>
      <div className='text-sm font-medium'>{t('merge.phonesAfter')}</div>
      <ol className='space-y-1'>
        {phones.map((entry) => (
          <li key={entry.phone}>
            <CustomerPhoneLine entry={entry} callable={false} />
          </li>
        ))}
      </ol>
      {excess.length > 0 ? (
        <p role='status' className='break-words rounded-md border border-warning/50 p-3 text-sm' data-testid='customer-merge-phones-over-limit'>
          {t('merge.phonesOverLimit', { total: phones.length, limit: preview.phoneLimit, phones: excess.join(', ') })}
        </p>
      ) : null}
    </div>
  )
}

/** Master data side by side, then what each record holds and what the target holds afterwards. */
export function CustomerMergePreviewPanel({ preview, fieldSources, onChange }: CustomerMergePreviewPanelProps) {
  const { t } = useTranslation('customers')
  const sideLabel = { source: t('merge.thisRecord'), target: t('merge.targetRecord') }
  const formatDays = (days: unknown) => (days === null || days === undefined ? '' : t('merge.days', { count: Number(days) }))
  const canEditPaymentTerms = useCanEditPaymentTerms()

  return (
    <div className='space-y-4'>
      {differingMergeFields(preview).map((group) => group === 'paymentTerms' && !canEditPaymentTerms ? (
        <KeptPaymentTerms key={group} values={SIDES.map((side) => ({
          side,
          label: sideLabel[side],
          value: describeMergeField(preview[side].customer, group, formatDays) || t('merge.empty'),
        }))} />
      ) : (
        <fieldset key={group} className='space-y-1'>
          <legend className='text-sm font-medium'>{t(`merge.groups.${group}`)}</legend>
          <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
            {SIDES.map((side) => (
              <label key={side} className='flex min-h-11 cursor-pointer items-center gap-2 rounded-md border p-2 text-sm has-[:checked]:border-primary'>
                <input
                  type='radio'
                  name={`merge-${group}`}
                  checked={(fieldSources[group] ?? preview.defaultFieldSources[group]) === side}
                  onChange={() => onChange({ ...fieldSources, [group]: side })}
                />
                <span className='min-w-0 break-words'>
                  <span className='block text-xs text-muted-foreground'>{sideLabel[side]}</span>
                  {describeMergeField(preview[side].customer, group, formatDays) || t('merge.empty')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <PhonesAfterMerge preview={preview} side={fieldSources.phone ?? preview.defaultFieldSources.phone} />
      <table className='w-full text-sm' data-testid='customer-merge-counts'>
        <thead>
          <tr className='text-left text-xs text-muted-foreground'>
            <th className='py-1 font-medium'>{t('merge.records')}</th>
            <th className='py-1 text-right font-medium'>{sideLabel.source}</th>
            <th className='py-1 text-right font-medium'>{sideLabel.target}</th>
            <th className='py-1 text-right font-medium'>{t('merge.after')}</th>
          </tr>
        </thead>
        <tbody>
          {COUNTS.map((key) => (
            <tr key={key} className='border-t'>
              <th className='py-1 text-left font-normal'>{t(`merge.counts.${key}`)}</th>
              <td className='py-1 text-right tabular-nums'>{preview.source.counts[key]}</td>
              <td className='py-1 text-right tabular-nums'>{preview.target.counts[key]}</td>
              <td className='py-1 text-right font-medium tabular-nums'>
                {preview.source.counts[key] + preview.target.counts[key]}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
