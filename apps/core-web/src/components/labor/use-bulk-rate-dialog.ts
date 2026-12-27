import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useBulkLaborRate, type BulkLaborRateResult } from '@/api/labor'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { bulkRatePayload, parseBulkValue, type BulkRateFormState } from './bulk-rate-form'
import { todayIso } from './price-group-form'

type Options = { open: boolean; search: string; categoryId: string; mayChangeCategories: boolean; onClose: () => void }

const initialForm = (includeCategories: boolean): BulkRateFormState => ({
  mode: 'SET',
  value: '',
  validFrom: todayIso(),
  includeCategories,
  includeRates: null,
})

/** Form state, dry-run preview and apply of the bulk rate dialog. */
export function useBulkRateDialog({ open, search, categoryId, mayChangeCategories, onClose }: Options) {
  const { t } = useTranslation('settings')
  const { mutate, mutateAsync, reset, data, error, isPending } = useBulkLaborRate()
  const [form, setForm] = React.useState(() => initialForm(mayChangeCategories))
  const [lastPreview, setLastPreview] = React.useState<BulkLaborRateResult | null>(null)
  const [dateInvalid, setDateInvalid] = React.useState(false)
  const today = todayIso()
  const payload = React.useMemo(
    () => (dateInvalid ? null : bulkRatePayload(form, { search, categoryId }, today)),
    [dateInvalid, form, search, categoryId, today],
  )

  React.useEffect(() => {
    if (open) {
      setForm(initialForm(mayChangeCategories))
      setLastPreview(null)
      reset()
    }
  }, [open, mayChangeCategories, reset])

  React.useEffect(() => {
    if (open && payload) mutate({ ...payload, dryRun: true })
  }, [open, payload, mutate])

  // Keep the last preview while the next one loads, so the ticked rates do not jump away.
  React.useEffect(() => {
    if (data && !data.applied) setLastPreview(data)
  }, [data])

  const preview = payload && !error ? (data && !data.applied ? data : lastPreview) : null

  const apply = async () => {
    if (!payload) return
    try {
      const result = await mutateAsync({ ...payload, dryRun: false })
      const scheduled = result.validFrom > today
      const withdrawn = scheduled && result.changedCount + result.categoryCount === 0
      const planned = withdrawn ? 'labor.workValues.bulk.withdrawn' : 'labor.workValues.bulk.scheduled'
      toast.success(scheduled ? t(planned, { date: formatDate(result.validFrom) }) : t('labor.workValues.bulk.applied'))
      onClose()
    } catch (failure: unknown) {
      toast.error(getErrorMessage(failure, t('labor.workValues.toast.bulkFailed')))
    }
  }

  const disabledReason = () => {
    if (parseBulkValue(form.mode, form.value) === null) return t('labor.workValues.bulk.needValue')
    if (!payload) return t('labor.workValues.bulk.needDate')
    if (preview && preview.changedCount + preview.categoryCount + preview.plannedCount === 0) return t('labor.workValues.bulk.needChange')
    return null
  }

  return {
    form,
    today,
    setDateInvalid,
    update: (patch: Partial<BulkRateFormState>) => setForm((current) => ({ ...current, ...patch })),
    preview,
    previewError: payload && error ? getErrorMessage(error, t('labor.workValues.toast.bulkFailed')) : null,
    reason: disabledReason(),
    canApply: !isPending && preview !== null && disabledReason() === null,
    apply,
  }
}
