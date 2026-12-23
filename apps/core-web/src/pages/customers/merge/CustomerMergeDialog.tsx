import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { getErrorMessage } from '@/api/api-error'
import { useCustomerMergePreview, useMergeCustomer, type CustomerMergeFieldSources } from '@/api/customer-merge'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { CustomerMergePreviewPanel } from './CustomerMergePreviewPanel'

const REASON_ID = 'customer-merge-reason'

type CustomerMergeDialogProps = {
  sourceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Merges the open customer into a chosen target (AUT-2821). The content resets each time it opens. */
export function CustomerMergeDialog({ sourceId, open, onOpenChange }: CustomerMergeDialogProps) {
  const { t } = useTranslation('customers')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-xl'>
        <DialogHeader>
          <div className='flex items-center gap-1 pr-8'>
            <DialogTitle>{t('merge.title')}</DialogTitle>
            <InfoHint label={t('merge.infoAria')}>{t('merge.info')}</InfoHint>
          </div>
        </DialogHeader>
        <CustomerMergeForm sourceId={sourceId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function CustomerMergeForm({ sourceId, onClose }: { sourceId: string; onClose: () => void }) {
  const { t } = useTranslation('customers')
  const navigate = useNavigate()
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null)
  const [fieldSources, setFieldSources] = useState<CustomerMergeFieldSources>({})
  const preview = useCustomerMergePreview(sourceId, target?.id)
  const merge = useMergeCustomer(sourceId)

  const blockedBy = preview.data?.blockedBy
  const reason = !target
    ? t('merge.reasonTarget')
    : blockedBy || preview.isError
      ? t('merge.reasonBlocked')
      : preview.data
        ? null
        : t('merge.reasonPreview')
  const error = blockedBy
    ? getErrorMessage({ status: 409, data: { code: blockedBy } })
    : preview.isError
      ? getErrorMessage(preview.error)
      : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!target) return
    try {
      await merge.mutateAsync({ targetCustomerId: target.id, fieldSources })
      toast.success(t('merge.merged'))
      navigate(APP_ROUTE_PATHS.customerDetail.replace(':id', target.id), { replace: true })
    } catch (failure) {
      toast.error(getErrorMessage(failure))
    }
  }

  return (
    <form className='space-y-4' onSubmit={submit}>
      <div className='space-y-1'>
        <span className='text-sm font-medium'>{t('merge.target')}</span>
        <BillToCustomerPicker
          testId='customer-merge-target'
          required
          value={target}
          excludeId={sourceId}
          labels={{
            none: t('merge.targetNone'),
            search: t('merge.targetSearch'),
            loading: t('merge.targetLoading'),
            empty: t('merge.targetEmpty'),
            clear: t('merge.targetClear'),
            ariaLabel: t('merge.target'),
          }}
          onChange={(next) => {
            setTarget(next)
            setFieldSources({})
          }}
        />
      </div>
      {target && preview.isLoading ? <p className='text-sm text-muted-foreground'>{t('merge.loading')}</p> : null}
      {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
      {preview.data ? (
        <CustomerMergePreviewPanel preview={preview.data} fieldSources={fieldSources} onChange={setFieldSources} />
      ) : null}
      <DialogFooter className='gap-2'>
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>
          {t('merge.cancel')}
        </Button>
        <div className='flex flex-col gap-1'>
          <Button
            type='submit'
            variant='destructive'
            className='min-h-11'
            disabled={reason !== null || merge.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {t('merge.confirm')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}
