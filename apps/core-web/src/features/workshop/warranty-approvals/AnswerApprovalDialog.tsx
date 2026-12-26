import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { AnswerWarrantyApprovalPayload, WarrantyApproval } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { answerDraftOf, answerGap, answerPayload, type AnswerDraft, type AnswerStatus } from './approval-form'

type AnswerApprovalDialogProps = {
  approval: WarrantyApproval
  isSubmitting: boolean
  onClose: () => void
  onSave: (payload: AnswerWarrantyApprovalPayload) => void
}

const REASON_ID = 'approval-answer-reason'
const STATUSES: AnswerStatus[] = ['APPROVED', 'APPROVED_IN_PART', 'REFUSED']

export function AnswerApprovalDialog({ approval, isSubmitting, onClose, onSave }: AnswerApprovalDialogProps) {
  const { t } = useTranslation('workshop')
  const [draft, setDraft] = useState<AnswerDraft>(() => answerDraftOf(approval))
  const set = (patch: Partial<AnswerDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const gap = answerGap(draft)
  const blocked = gap ? t(`warranty.approval.answer.${gap}`) : undefined
  const approved = draft.status !== 'REFUSED'

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked || isSubmitting) return
    onSave(answerPayload(draft))
  }

  const share = (key: 'partsSharePct' | 'laborSharePct', label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`approval-${key}`} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <Input
        id={`approval-${key}`}
        inputMode="decimal"
        aria-required="true"
        value={draft[key]}
        onChange={(event) => set({ [key]: event.target.value })}
      />
    </div>
  )

  return (
    <Dialog open onOpenChange={(next) => !next && !isSubmitting && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={guardDateSubmit(submit)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t('warranty.approval.answer.title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="approval-status" className={REQUIRED_LABEL_CLASS}>
              {t('warranty.approval.answer.outcome')}
            </Label>
            <Select value={draft.status} onValueChange={(value) => set({ status: value as AnswerStatus })}>
              <SelectTrigger id="approval-status" aria-required="true">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {t(`warranty.approval.status.${status}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approval-number" className={approved ? REQUIRED_LABEL_CLASS : undefined}>
              {t('warranty.approval.answer.number')}
            </Label>
            <Input
              id="approval-number"
              value={draft.approvalNumber}
              maxLength={120}
              aria-required={approved ? 'true' : undefined}
              onChange={(event) => set({ approvalNumber: event.target.value })}
            />
          </div>
          {approved ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="approval-valid-until" className={REQUIRED_LABEL_CLASS}>
                  {t('warranty.approval.answer.validUntil')}
                </Label>
                <DateField
                  id="approval-valid-until"
                  required
                  value={draft.validUntil}
                  onChange={(validUntil) => set({ validUntil })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                {share('partsSharePct', t('warranty.approval.answer.partsShare'))}
                {share('laborSharePct', t('warranty.approval.answer.laborShare'))}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="approval-max">{t('warranty.approval.answer.maximum')}</Label>
                <MoneyInput id="approval-max" value={draft.maxAmount} onValueChange={(maxAmount) => set({ maxAmount })} />
              </div>
            </>
          ) : null}
          <DialogFooter className="max-sm:gap-2">
            <Button
              type="button"
              variant="outline"
              data-action-exempt="ui-state"
              onClick={onClose}
              disabled={isSubmitting}
              className="max-sm:min-h-11"
            >
              {t('warrantyClaimsPage.dialog.cancel')}
            </Button>
            <div className="flex flex-col gap-1 sm:items-end">
              <Button
                type="submit"
                disabled={isSubmitting || blocked !== undefined}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, blocked)}
                className="max-sm:min-h-11"
              >
                {t('warranty.approval.answer.save')}
              </Button>
              <DisabledReason id={REASON_ID} reason={blocked} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
