import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, CircleDollarSign, Loader2, Package, ReceiptText } from 'lucide-react'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { Button } from '@/components/ui/button'
import { AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { formatCurrency } from '@/lib/utils'
import { PurchaseBillDraftMenu } from './PurchaseBillDraftMenu'
import { PurchaseBillDifferenceTile, PurchaseBillPostDialog } from './PurchaseBillPostControls'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { PurchaseBillFormModel } from '../form-model'

export function PurchaseBillPageHeader({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const { isEdit, initialData, onCancel, totals, totalDifference, saveStatus, isPending, isCreating, isPosting } = form

  const postBlockedReason = totals && totals.grandTotal <= 0 ? t('purchaseBills.form.postDisabledTotal') : null

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
      <div className="flex items-center gap-4">
        <Button variant="outline" size="icon" onClick={onCancel} aria-label={t('actions.back')}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {isEdit
              ? t('purchaseBills.form.editTitle', { number: initialData?.vendor_invoice_number })
              : t('purchaseBills.form.logNewTitle')}
          </h1>
        </div>
      </div>

      <div className="flex w-full flex-col gap-3 xl:w-auto xl:items-end">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4 xl:min-w-[560px]">
          <div className="rounded-xl border bg-muted/40 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Package className="h-3.5 w-3.5" />
              <span>{t('purchaseBills.form.summaryItems')}</span>
            </div>
            <div className="mt-1 text-sm font-medium">{totals ? formatCurrency(totals.subtotal) : '–'}</div>
          </div>
          <div className="rounded-xl border bg-muted/40 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ReceiptText className="h-3.5 w-3.5" />
              <span>{t('purchaseBills.form.summaryTax')}</span>
            </div>
            <div className="mt-1 text-sm font-medium">{totals ? formatCurrency(totals.taxTotal) : '–'}</div>
          </div>
          <div className="rounded-xl border border-primary/20 bg-primary/10 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs text-primary/80">
              <CircleDollarSign className="h-3.5 w-3.5" />
              <span>{t('purchaseBills.form.summaryTotal')}</span>
            </div>
            <div className="mt-1 text-sm font-semibold text-primary">
              {totals ? formatCurrency(totals.grandTotal) : '–'}
            </div>
          </div>
          <PurchaseBillDifferenceTile difference={totalDifference} />
        </div>

        <div className="flex items-center gap-4">
          {isEdit ? (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <DocumentSaveIndicator status={saveStatus} />

              <PurchaseBillPostDialog form={form}>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="default"
                    className="bg-info hover:bg-info/90 max-md:min-h-11"
                    disabled={isPending || postBlockedReason !== null}
                    aria-busy={isPosting}
                    aria-describedby={disabledReasonDescribedBy('post-bill-disabled-reason', postBlockedReason)}
                  >
                    {isPosting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                    {t('actions.postBill')}
                  </Button>
                </AlertDialogTrigger>
              </PurchaseBillPostDialog>
              <PurchaseBillDraftMenu form={form} />
              <DisabledReason id="post-bill-disabled-reason" reason={postBlockedReason} className="w-full" />
            </div>
          ) : (
            <div className="flex gap-2">
              <Button variant="outline" onClick={onCancel} disabled={isCreating}>
                {t('actions.cancel')}
              </Button>
              <Button variant="secondary" className="max-md:min-h-11" onClick={() => void form.handleCreateDraft()} disabled={isCreating} aria-busy={isCreating}>
                {isCreating ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Loader2 className="mr-2 h-4 w-4 hidden" />
                )}
                {t('actions.createDraft')}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
