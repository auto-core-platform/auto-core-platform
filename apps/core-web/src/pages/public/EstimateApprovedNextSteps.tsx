import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchPublicEstimatePdf } from '@/api/public-estimate-approvals'
import type { PublicEstimateView } from '@/api/public-estimate-approvals'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/format'
import { PublicEstimateWithdraw } from './PublicEstimateWithdraw'
import { useEstimateWithdrawal } from './use-estimate-withdrawal'

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

/** What the customer keeps after approving: the next step, the amount, the workshop's phone and the PDF (AUT-3882). */
export function EstimateApprovedNextSteps({ token, view }: { token: string; view: PublicEstimateView }) {
  const { t } = useTranslation('workshop')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const phone = view.seller.phone?.trim()
  const withdrawal = useEstimateWithdrawal(token)

  const savePdf = async () => {
    setSaving(true)
    setFailed(false)
    try {
      const blob = await fetchPublicEstimatePdf(token)
      saveBlob(blob, `${view.document.estimate_number}-v${view.document.version}.pdf`)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className='space-y-2 pt-2 text-sm' data-testid='approved-next-steps'>
      {!withdrawal.withdrawal?.withdrawn_at && <p>{t('publicEstimateApproval.nextStep')}</p>}
      <p className='font-semibold'>
        {t('publicEstimateApproval.approvedAmount', { amount: formatCurrency(Number(view.totals.total_gross)) })}
      </p>
      {phone && (
        <a className='flex min-h-11 items-center underline' href={`tel:${phone.replace(/[^+\d]/g, '')}`}>
          {t('publicEstimateApproval.call', { phone })}
        </a>
      )}
      <Button variant='outline' className='min-h-11 w-full' disabled={saving} onClick={() => void savePdf()}>
        {t('publicEstimateApproval.savePdf')}
      </Button>
      {failed && (
        <p className='text-destructive' role='alert'>
          {t('publicEstimateApproval.pdfFailed')}
        </p>
      )}
      {/* A failed status check only matters where there can be a contract: this link has one, or the order just placed showed the terms. */}
      <PublicEstimateWithdraw
        state={{
          ...withdrawal,
          unreadable: withdrawal.unreadable && Boolean(view.has_distance_contract || view.distance_contract),
        }}
      />
    </div>
  )
}
