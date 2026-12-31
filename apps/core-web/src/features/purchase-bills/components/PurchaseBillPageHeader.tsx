import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ArrowLeft, CircleDollarSign, Package, ReceiptText } from 'lucide-react'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { usePurchaseBillCreateDraftAction, usePurchaseBillPostAction } from '../hooks/usePurchaseBillFormActions'
import { useBillSubmitShortcut, usePostDialogState } from '../hooks/useBillKeyboardFlow'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { formatCurrency } from '@/lib/utils'
import { PurchaseBillDraftMenu } from './PurchaseBillDraftMenu'
import { PurchaseBillDifferenceTile, PurchaseBillPostDialog } from './PurchaseBillPostControls'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { openAssignmentCount } from '../e-invoice/line-assignment'
import type { PurchaseBillFormModel } from '../form-model'

/** Posting locks the document, so photos still waiting on the card would be lost (AUT-3268). */
function documentReason(form: PurchaseBillFormModel, t: TFunction<'finance'>) {
  if (form.documentBusy) return t('purchaseBills.form.documentBusy')
  return form.isEdit && form.documentFiles.length ? t('purchaseBills.form.documentWaiting') : null
}

/** Lines of an e-invoice without an order decision (AUT-4302). */
function openLinesReason(form: PurchaseBillFormModel, t: TFunction<'finance'>) {
  const count = openAssignmentCount(form.lines)
  return count ? t('purchaseBills.eInvoice.post.openLines', { count }) : null
}

/** Why posting or creating is not possible right now; an invalid date blocks both (AUT-3256). */
function blockedReasons(form: PurchaseBillFormModel, t: TFunction<'finance'>) {
  const dateReason = form.invalidDates.hasInvalid ? t('purchaseBills.form.dateBlocked') : null
  const createDraft = dateReason ?? (form.documentBusy ? t('purchaseBills.form.documentBusy') : null)
  const emptyTotal = form.totals && form.totals.grandTotal <= 0 ? t('purchaseBills.form.postDisabledTotal') : null
  return { createDraft, post: dateReason ?? documentReason(form, t) ?? openLinesReason(form, t) ?? emptyTotal }
}

export function PurchaseBillPageHeader({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const { isEdit, initialData, totals, totalDifference, saveStatus, isPostLocked, isCreating, isPosting } = form

  const blocked = blockedReasons(form, t)
  const postBlockedReason = blocked.post

  const postReasonRef = disabledReasonDescribedBy('post-bill-disabled-reason', postBlockedReason)
  const canPost = !isPostLocked && !postBlockedReason && !form.conflict
  const [postOpen, setPostOpen] = usePostDialogState(canPost)
  const createDraft = usePurchaseBillCreateDraftAction(form)
  const post = usePurchaseBillPostAction(form, () => setPostOpen(true), canPost)
  useBillSubmitShortcut({ isEdit, canPost, createDraft, post })

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
      <div className="flex items-center gap-4">
        <Button variant="outline" size="icon" asChild>
          <Link to={APP_ROUTE_PATHS.purchaseBills} aria-label={t('actions.back')}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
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
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:min-w-[560px]">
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

              <PurchaseBillPostDialog form={form} open={postOpen && !form.conflict} onOpenChange={setPostOpen} />
              <RegistryActionButton
                action={post.postDraft}
                record={post.record}
                runContext={post.context}
                access={post.access}
                variant="default"
                showIcon={false}
                loading={isPosting}
                whenUnavailable="disable"
                className="bg-info hover:bg-info/90 max-md:min-h-11"
                disabled={!canPost}
                aria-busy={isPosting}
                aria-describedby={postReasonRef}
              />
              <PurchaseBillDraftMenu form={form} />
              <DisabledReason id="post-bill-disabled-reason" reason={postBlockedReason} className="w-full" />
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={isCreating} asChild>
                <Link
                  to={APP_ROUTE_PATHS.purchaseBills}
                  aria-disabled={isCreating}
                  tabIndex={isCreating ? -1 : undefined}
                  className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                >
                  {t('actions.cancel')}
                </Link>
              </Button>
              <RegistryActionButton
                action={createDraft.createDraft}
                record={createDraft.record}
                runContext={createDraft.context}
                access={createDraft.access}
                variant="secondary"
                showIcon={false}
                loading={isCreating}
                className="max-md:min-h-11"
                aria-busy={isCreating}
                disabled={Boolean(blocked.createDraft)}
                aria-describedby={disabledReasonDescribedBy('create-bill-disabled-reason', blocked.createDraft)}
              />
              <DisabledReason id="create-bill-disabled-reason" reason={blocked.createDraft} className="w-full" />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
