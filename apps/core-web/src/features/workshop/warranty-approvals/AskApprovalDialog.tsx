import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { CreateWarrantyApprovalPayload, WarrantyApproval, WarrantyClaimType } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { readAmount } from '@/lib/amount-input'
import { formatEur, TEXTAREA_CLASS_NAME } from '../warranty-claims/warranty-claim-form'
import { WarrantyClaimTypeField } from '../warranty-claims/WarrantyClaimTypeField'
import type { ApprovalLineOption } from './approval-form'

type AskApprovalDialogProps = {
  lines: ApprovalLineOption[]
  /** The request this one asks a higher amount for; its type, reason and lines are taken over. */
  previous: WarrantyApproval | null
  isSubmitting: boolean
  onClose: () => void
  onCreate: (payload: CreateWarrantyApprovalPayload) => void
}

const REASON_ID = 'approval-ask-reason'

/** Mounted per opening, so every opening starts fresh. */
export function AskApprovalDialog({ lines, previous, isSubmitting, onClose, onCreate }: AskApprovalDialogProps) {
  const { t } = useTranslation('workshop')
  const [type, setType] = useState<WarrantyClaimType>(previous?.type ?? 'KULANZ')
  const [reason, setReason] = useState(previous?.reason ?? '')
  const [selected, setSelected] = useState<string[]>(
    () => previous?.plannedLines.map((line) => line.lineItemId) ?? [],
  )
  const [amount, setAmount] = useState('')
  const [askedOn, setAskedOn] = useState('')

  const chosen = lines.filter((line) => selected.includes(line.id))
  const planned = readAmount(amount)
  const blocked =
    reason.trim() === ''
      ? t('warranty.approval.ask.needReason')
      : chosen.length === 0
        ? t('warranty.approval.ask.needLines')
        : planned === undefined
          ? t('warranty.approval.ask.badAmount')
          : undefined

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked || isSubmitting) return
    onCreate({
      type,
      reason: reason.trim(),
      lineItemIds: chosen.map((line) => line.id),
      ...(planned === null || planned === undefined ? {} : { plannedAmountNet: planned }),
      ...(askedOn ? { askedOn } : {}),
      ...(previous ? { previousRequestId: previous.id } : {}),
    })
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !isSubmitting && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form onSubmit={guardDateSubmit(submit)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>
              {previous ? t('warranty.approval.ask.moreTitle') : t('warranty.approval.ask.title')}
            </DialogTitle>
          </DialogHeader>
          <WarrantyClaimTypeField
            id="approval-type"
            label={t('warrantyClaimsPage.dialog.type')}
            ariaLabel={t('warrantyClaimsPage.dialog.typeAria')}
            value={type}
            onChange={setType}
            required
          />
          <div className="space-y-1.5">
            <Label htmlFor="approval-reason" className={REQUIRED_LABEL_CLASS}>
              {t('warranty.approval.ask.reason')}
            </Label>
            <Textarea
              id="approval-reason"
              className={TEXTAREA_CLASS_NAME}
              value={reason}
              maxLength={4000}
              aria-required="true"
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <fieldset className="space-y-1">
            <legend className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>
              {t('warranty.approval.ask.lines')}
            </legend>
            {lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('warranty.approval.ask.noLines')}</p>
            ) : null}
            {lines.map((line) => (
              <label key={line.id} className="flex min-h-11 items-center gap-3 text-sm">
                <Checkbox
                  checked={selected.includes(line.id)}
                  onCheckedChange={(value) =>
                    setSelected((current) =>
                      value === true ? [...current, line.id] : current.filter((id) => id !== line.id),
                    )
                  }
                />
                <span className="flex-1">{line.label}</span>
                <span className="tabular-nums">{formatEur(line.netAmount)}</span>
              </label>
            ))}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="approval-amount">{t('warranty.approval.ask.amount')}</Label>
            <MoneyInput
              id="approval-amount"
              value={amount}
              onValueChange={(text) => setAmount(text)}
              placeholder={t('warranty.approval.ask.amountPlaceholder')}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approval-asked-on">{t('warranty.approval.ask.askedOn')}</Label>
            <DateField id="approval-asked-on" value={askedOn} onChange={setAskedOn} />
          </div>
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
                {t('warranty.approval.ask.save')}
              </Button>
              <DisabledReason id={REASON_ID} reason={blocked} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
