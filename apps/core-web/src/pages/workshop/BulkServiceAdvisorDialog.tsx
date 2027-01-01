import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getErrorMessage, getFieldIssueMessage } from '@/api/api-error'
import { useBulkServiceAdvisor, type BulkServiceAdvisorResult } from '@/api/workshop'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { useResponsibleEmployees } from '@/components/employees/use-responsible-employees'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ServiceAdvisorOrder } from '@/features/actions/service-advisor-actions'

const BUTTON_CLASS = 'min-h-11 md:min-h-9'
const ORDERS_SHOWN = 5

/** Refused orders, one line per reason. */
function RefusedOrders({ failed, orders }: { failed: BulkServiceAdvisorResult['failed']; orders: ServiceAdvisorOrder[] }) {
  const { t } = useTranslation('workshop')
  const numberById = new Map(orders.map((order) => [order.id, order.orderNo]))
  const numbersByCode = new Map<string, string[]>()
  for (const entry of failed) {
    const orderNo = entry.orderNumber ?? numberById.get(entry.orderId) ?? entry.orderId
    numbersByCode.set(entry.code, [...(numbersByCode.get(entry.code) ?? []), orderNo])
  }
  // The shared text of this code speaks of two versions to compare; here the list already shows the new one.
  const reasonOf = (code: string) =>
    code === 'WORKSHOP_ORDER_FIELD_STALE' ? t('serviceAdvisor.bulk.stale') : getFieldIssueMessage(code) || t('serviceAdvisor.saveFailed')
  const list = (numbers: string[]) => {
    const shown = numbers.slice(0, ORDERS_SHOWN).join(', ')
    const rest = numbers.length - ORDERS_SHOWN
    return rest > 0 ? t('serviceAdvisor.bulk.ordersMore', { orders: shown, rest }) : shown
  }
  return (
    <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-destructive">
      {[...numbersByCode].map(([code, numbers]) => (
        <li key={code} className="break-words">
          {t('serviceAdvisor.bulk.failedGroup', {
            orders: list(numbers),
            reason: reasonOf(code),
          })}
        </li>
      ))}
    </ul>
  )
}

/** Orders that have the new advisor now; after a repeated request some already had it. */
const handedOver = ({ changed, unchanged }: BulkServiceAdvisorResult) => changed + unchanged

function usePersonReason(people: ReturnType<typeof useResponsibleEmployees>, chosen: string): string | null {
  const { t } = useTranslation('workshop')
  if (chosen) return null
  if (people.isLoading) return t('serviceAdvisor.bulk.reasons.loading')
  if (people.isError) return t('serviceAdvisor.bulk.reasons.loadFailed')
  if (people.offered.length === 0) return t('serviceAdvisor.bulk.reasons.nobody')
  return t('serviceAdvisor.bulk.reasons.personMissing')
}

type BulkServiceAdvisorDialogProps = {
  /** The orders as the user saw them when the dialog opened; their current advisor is sent along. */
  orders: ServiceAdvisorOrder[]
  onClose: () => void
  /** The server answered; `failedIds` are the orders it left as they are. */
  onSaved: (failedIds: string[]) => void
}

/** AUT-4906: hands the selected orders over to one service advisor. */
export function BulkServiceAdvisorDialog({ orders, onClose, onSaved }: BulkServiceAdvisorDialogProps) {
  const { t } = useTranslation('workshop')
  const mutation = useBulkServiceAdvisor()
  const people = useResponsibleEmployees()
  const [chosen, setChosen] = useState('')
  const [result, setResult] = useState<BulkServiceAdvisorResult | null>(null)
  const reason = usePersonReason(people, chosen)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (reason || mutation.isPending) return
    const input = {
      orders: orders.map(({ id, serviceAdvisorId }) => ({ id, expectedServiceAdvisorId: serviceAdvisorId ?? null })),
      serviceAdvisorId: chosen,
    }
    mutation.mutate(input, {
      onSuccess: (answer) => {
        onSaved(answer.failed.map((entry) => entry.orderId))
        if (answer.failed.length > 0) {
          setResult(answer)
          return
        }
        toast.success(t('serviceAdvisor.bulk.success', { count: handedOver(answer) }))
        onClose()
      },
    })
  }

  return (
    // A running request must not write its result into a dialog nobody can see.
    <Dialog open onOpenChange={(next) => (next || mutation.isPending ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t('serviceAdvisor.bulk.title')}</DialogTitle>
        </DialogHeader>
        {result ? (
          <div className="space-y-4">
            <p className="text-sm font-medium">{t('serviceAdvisor.bulk.success', { count: handedOver(result) })}</p>
            <div className="space-y-2">
              <p className="text-sm">{t('serviceAdvisor.bulk.refused', { count: result.failed.length })}</p>
              <RefusedOrders failed={result.failed} orders={orders} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" className={BUTTON_CLASS} onClick={onClose}>
                {t('serviceAdvisor.bulk.close')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('serviceAdvisor.bulk.selected', { count: orders.length })}</p>
            <div className="grid gap-2">
              <Label htmlFor="bulk-service-advisor" className={REQUIRED_LABEL_CLASS}>
                {t('serviceAdvisor.bulk.person')}
              </Label>
              <Select value={chosen} onValueChange={setChosen} disabled={mutation.isPending}>
                <SelectTrigger id="bulk-service-advisor" aria-required className="max-md:min-h-11">
                  <SelectValue placeholder={t('serviceAdvisor.bulk.choose')} />
                </SelectTrigger>
                <SelectContent>
                  {people.offered.map((person) => (
                    <SelectItem key={person.id} value={person.id}>
                      {person.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {mutation.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {getErrorMessage(mutation.error, t('serviceAdvisor.saveFailed'))}
              </p>
            ) : null}
            <DialogFooter>
              <div className="flex flex-col gap-1 sm:items-end">
                <SubmitButtonPending
                  type="submit"
                  pending={mutation.isPending}
                  disabled={Boolean(reason)}
                  describedBy={disabledReasonDescribedBy('bulk-service-advisor-reason', reason)}
                  label={t('serviceAdvisor.bulk.submit')}
                  className={BUTTON_CLASS}
                />
                <DisabledReason id="bulk-service-advisor-reason" reason={reason} />
              </div>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
