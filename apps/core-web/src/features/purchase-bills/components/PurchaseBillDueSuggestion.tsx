import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { createPurchaseBillApplyPaymentTermAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate } from '@/lib/format'
import type { PurchaseBillFormModel } from '../form-model'

/** "Zahlungsziel übernehmen: 15.11.2026" under a due date typed by hand (AUT-3260); also in Cmd+K. */
function ApplyButton({ form, suggestion }: { form: PurchaseBillFormModel; suggestion: string }) {
  const { t } = useTranslation('finance')
  const access = useActionAccess()
  const action = useMemo(() => createPurchaseBillApplyPaymentTermAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const id = form.initialData?.id ?? 'new'
  const record = useMemo(() => ({ id, enabled: true }), [id])
  const run = useStableRun(() => {
    form.setDueDate(null)
    form.queueSave({ dueDate: suggestion }, true)
  })
  const context = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, context, access)
  const date = parseLocalDate(suggestion)

  return (
    <RegistryActionButton
      action={action}
      record={record}
      runContext={context}
      access={access}
      label={t('purchaseBills.form.applyPaymentTerm', { date: date ? formatDate(date) : suggestion })}
      type="button"
      variant="outline"
      size="sm"
      showIcon={false}
      className="h-auto min-h-9 w-full whitespace-normal max-md:min-h-11"
    />
  )
}

export function PurchaseBillDueSuggestion({ form }: { form: PurchaseBillFormModel }) {
  return form.dueSuggestion ? <ApplyButton form={form} suggestion={form.dueSuggestion} /> : null
}
