import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useRecordCallReason, type CallReason } from '@/api/follow-up'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { CustomerPhoneCell } from '@/components/customers/customer-contact-cells'
import { PhoneContactBadge } from '@/components/customers/phone-contact-badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import type { DueRow } from './gewaehrleistung-due-rows'

const CALL_REASONS: readonly CallReason[] = ['CUSTOMER_REQUESTED_CALLBACK', 'DEFECT_OR_OPEN_ORDER', 'SAFETY_RECALL']
const REQUIRED_ID = 'call-reason-required'

/** Reason per sale id; kept while the page is open, so every new visit asks again. */
export type ReleasedCalls = Record<string, CallReason>

type PhoneCellProps = {
  row: DueRow
  reason: CallReason | undefined
  canChooseReason: boolean
  onChooseReason: (row: DueRow) => void
  emDash: string
}

/**
 * Number of a warranty case. A `tel:` link only with consent or after an allowed reason was stored; otherwise plain
 * text with the consent state and, given the permission, the button that asks for the reason.
 */
export function GewaehrleistungPhoneCell({ row, reason, canChooseReason, onChooseReason, emDash }: PhoneCellProps) {
  const { t } = useTranslation('vehicles')
  // A contact ban (AUT-3681) is named next to the customer: no second badge, and a call only for a stored reason.
  const banned = Boolean(row.customerHint?.do_not_contact)
  // A consent covers the preferred number only; a stored reason covers the call itself, whatever the number.
  const others = <CustomerOtherPhones phones={row.furtherPhones} shown={[row.phone]} callable={Boolean(reason)} />
  if (!row.phone || (row.phoneContact === 'GRANTED' && !banned)) {
    return (
      <div className="flex items-center gap-1">
        <CustomerPhoneCell phone={row.phone || null} phoneConsentAllowed emDash={emDash} />
        {others}
      </div>
    )
  }
  return (
    <div className="space-y-1">
      {reason ? (
        <>
          <div className="flex items-center gap-1">
            <CustomerPhoneCell phone={row.phone} phoneConsentAllowed emDash={emDash} />
            {others}
          </div>
          <p className="whitespace-normal text-xs text-muted-foreground">{t(`callReason.reasons.${reason}`)}</p>
        </>
      ) : (
        <div className="flex items-center gap-1 text-muted-foreground">
          {row.phone}
          {others}
        </div>
      )}
      {banned || row.phoneContact === 'GRANTED' ? null : <PhoneContactBadge state={row.phoneContact} />}
      {canChooseReason && !reason ? (
        <div role="presentation" onClick={(event) => event.stopPropagation()}>
          <Button
            variant="outline"
            size="sm"
            className="max-sm:min-h-11"
            data-action-id={ENTITY_ACTION_IDS.gewaehrleistungCallReason}
            onClick={() => onChooseReason(row)}
          >
            {t('callReason.action')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

type DialogProps = {
  row: DueRow
  onClose: () => void
  onReleased: (saleId: string, reason: CallReason) => void
}

function CallReasonDialog({ row, onClose, onReleased }: DialogProps) {
  const { t } = useTranslation(['vehicles', 'common'])
  const [reason, setReason] = useState<CallReason | ''>('')
  const record = useRecordCallReason()
  const missing = reason ? '' : t('vehicles:callReason.required')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!reason || record.isPending) return
    try {
      await record.mutateAsync({ sale_id: row.id, reason })
      onReleased(row.id, reason)
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('vehicles:callReason.saveError')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[440px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t('vehicles:callReason.title')} · {row.vehicle}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="call-reason">{t('vehicles:callReason.label')}</Label>
            <Select value={reason} onValueChange={(value) => setReason(value as CallReason)}>
              <SelectTrigger id="call-reason" className="max-sm:min-h-11" aria-required>
                <SelectValue placeholder={t('vehicles:callReason.placeholder')} />
              </SelectTrigger>
              <SelectContent>
                {CALL_REASONS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`vehicles:callReason.reasons.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
              {t('common:actions.cancel')}
            </Button>
            <div className="space-y-1">
              <Button
                type="submit"
                className="w-full max-sm:min-h-11"
                disabled={!reason || record.isPending}
                aria-describedby={disabledReasonDescribedBy(REQUIRED_ID, missing)}
              >
                {record.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {t('common:actions.save')}
              </Button>
              <DisabledReason id={REQUIRED_ID} reason={missing} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Released numbers of the page and the dialog that releases one. */
export function useCallReasons() {
  const [row, setRow] = useState<DueRow | null>(null)
  const [released, setReleased] = useState<ReleasedCalls>({})
  const calls = useMemo(() => ({ released, onChooseReason: setRow }), [released])
  const release = (saleId: string, reason: CallReason) => setReleased((current) => ({ ...current, [saleId]: reason }))
  const dialog = row ? <CallReasonDialog row={row} onClose={() => setRow(null)} onReleased={release} /> : null
  return { calls, dialog }
}
