import { useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { TradeInActualValueField } from './TradeInActualValueField'
import {
  useRemoveVehicleSaleTradeIn,
  useUpsertVehicleSaleTradeIn,
  type VehicleSaleTradeInInput,
  type VehicleSaleTradeInPurchase,
} from '@/api/vehicle-stock'
import type { Customer } from '@/api/types'
import { tradeInCredit } from '@/lib/vehicle-sale-trade-in'
import { TradeInVehicleLookup } from '@/components/vehicle-stock/TradeInVehicleLookup'
import { useTradeInTakeover } from '@/components/vehicle-stock/use-trade-in-takeover'
import { StockDataDiffDialog } from '@/pages/vehicle-stock/StockDataDiffDialog'
import { formatCurrency } from '@/lib/utils'
import { getErrorMessage } from '@/lib/error-utils'
import { readStockDataWarning } from '@/pages/vehicle-stock/stock-data-warning'
import {
  EMPTY_TRADE_IN_DRAFT,
  buildTradeInInput,
  tradeInDraftFromPurchase,
  type TradeInDraft,
  type TradeInField,
} from '@/lib/vehicle-sale-trade-in'
import { scheduleWhenDatesValid } from '@/components/ui/date-guard'
import { tradeInUnsaved, type TradeInUnsaved } from './trade-in-unsaved'

const AUTO_SAVE_DEBOUNCE_MS = 750
const VALIDATION_MESSAGE_ID = 'trade-in-validation-message'
export type VehicleSaleTradeInHandle = {
  /**
   * Saves a trade-in that has changes still inside the autosave window. Rejects when the trade-in on the form
   * is incomplete or the save fails, so the sale is not invoiced without a trade-in the user has entered.
   */
  flush: () => Promise<void>
  /** What is on the form but not stored: the page asks or saves before it is left. */
  unsaved: () => TradeInUnsaved
  /** AUT-3585: jumps to the field that keeps the trade-in incomplete and says what to do. */
  revealProblem: () => void
}

/** Runs tasks one after another. A failed task does not block the tasks queued after it. */
function runInOrder<T>(queue: { current: Promise<void> }, task: () => Promise<T>): Promise<T> {
  const run = queue.current.then(task)
  queue.current = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

type TradeInSnapshot = { saleId: string; input: VehicleSaleTradeInInput; serialized: string; draft: string }

export type TradeInSummary = { make: string; model: string; vin: string; purchase_price: number }

type VehicleSaleTradeInSectionProps = {
  /** Empty until the sale has been saved once; the trade-in can only be entered after that. */
  saleId: string
  /** Current sale price, used to keep the allowance within the price. NaN when not entered. */
  salePrice: number
  purchase: VehicleSaleTradeInPurchase | null
  editable: boolean
  /** AUT-4601: the loan on the trade-in car, which goes to the bank and not off the price. */
  bankAmount?: string | null
  /** AUT-4240: AT margin draft, ask for the actual value of the trade-in. */
  actualValueApplies?: boolean
  /** The buyer: their vehicles in the Fahrzeugakte are offered for the trade-in. */
  customer: Customer | null
  /** Reports the trade-in the form currently holds (null when empty or incomplete), saved or not. */
  onCurrentChange?: (current: TradeInSummary | null) => void
  /** AUT-3585: true while the form holds a trade-in that cannot be invoiced. */
  onIncompleteChange?: (incomplete: boolean) => void
  ref?: Ref<VehicleSaleTradeInHandle>
}

/** Reports the trade-in on the form whenever one of the reported values changes. */
function useReportCurrentTradeIn(
  result: ReturnType<typeof buildTradeInInput>,
  onCurrentChange: VehicleSaleTradeInSectionProps['onCurrentChange'],
) {
  const input = result.status === 'valid' ? result.input : null
  const make = input?.make
  const model = input?.model
  const vin = input?.vin
  const allowance = input?.allowance
  useEffect(() => {
    const complete = make !== undefined && model !== undefined && vin !== undefined && allowance !== undefined
    onCurrentChange?.(complete ? { make, model, vin, purchase_price: allowance } : null)
  }, [make, model, vin, allowance, onCurrentChange])
}

/**
 * AUT-3585: a trade-in that is half typed, or blanked while one is stored, keeps the sale from being invoiced.
 * The page asks before its confirmation; `revealProblem` then focuses the field and names it.
 */
function useTradeInProblem(
  result: ReturnType<typeof buildTradeInInput>,
  stored: boolean,
  onIncompleteChange: VehicleSaleTradeInSectionProps['onIncompleteChange'],
) {
  const { t } = useTranslation('vehicleStock')
  const sectionRef = useRef<HTMLElement>(null)
  const incomplete = result.status === 'invalid' || (result.status === 'empty' && stored)
  useEffect(() => {
    onIncompleteChange?.(incomplete)
  }, [incomplete, onIncompleteChange])
  const revealProblem = () => {
    const section = sectionRef.current
    const field = section?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? section?.querySelector('input')
    field?.scrollIntoView?.({ block: 'center' })
    field?.focus({ preventScroll: true })
    toast.error(t('sale.tradeIn.incompleteTitle'), {
      description: result.status === 'invalid' ? result.message : t('sale.tradeIn.storedIncomplete'),
    })
  }
  return { sectionRef, revealProblem }
}

/** What the buyer still pays after the trade-in; null until the form and the price are complete. */
function formatAmountDue(result: ReturnType<typeof buildTradeInInput>, salePrice: number, bankAmount: string | null | undefined) {
  if (result.status !== 'valid' || !Number.isFinite(salePrice) || salePrice <= 0) return null
  return formatCurrency(salePrice - tradeInCredit(result.input.allowance, bankAmount))
}

export function VehicleSaleTradeInSection({
  saleId,
  salePrice,
  purchase,
  editable,
  customer,
  bankAmount,
  actualValueApplies = false,
  onCurrentChange,
  onIncompleteChange,
  ref,
}: VehicleSaleTradeInSectionProps) {
  const { t } = useTranslation('vehicleStock')
  const { mutateAsync: upsertTradeIn } = useUpsertVehicleSaleTradeIn()
  const { mutateAsync: removeTradeIn } = useRemoveVehicleSaleTradeIn()
  const [draft, setDraft] = useState<TradeInDraft>(() => tradeInDraftFromPurchase(purchase))
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // Hydrate from the server once per trade-in, so autosave responses never overwrite typing.
  const hydratedPurchaseId = useRef<string | null | undefined>(undefined)
  const lastSavedSerialized = useRef<string | null>(null)
  // The form as last loaded or saved, and the last refused save: they tell an open edit from a stored one.
  const savedDraft = useRef(JSON.stringify(draft))
  const lastFailedSerialized = useRef<string | null>(null)
  const savingCount = useRef(0)
  const saveTimer = useRef<number | null>(null)
  // Saves and removals share this queue, so an autosave, a finalize flush and a removal never interleave.
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  // The removal in flight, if any. The removal decides the trade-in, so a flush waits on it.
  const pendingRemoval = useRef<Promise<void> | null>(null)
  const [isRemoving, setIsRemoving] = useState(false)
  const takeover = useTradeInTakeover()

  useEffect(() => {
    const purchaseId = purchase?.id ?? null
    if (hydratedPurchaseId.current === purchaseId) return
    hydratedPurchaseId.current = purchaseId
    const hydrated = tradeInDraftFromPurchase(purchase)
    setDraft(hydrated)
    savedDraft.current = JSON.stringify(hydrated)
    // A stored trade-in is already saved: seeding the last-saved value stops autosave from rewriting it on open.
    const stored = buildTradeInInput(hydrated, salePrice, undefined, actualValueApplies)
    lastSavedSerialized.current = stored.status === 'valid' ? JSON.stringify(stored.input) : null
  }, [purchase, salePrice, actualValueApplies])

  const result = buildTradeInInput(draft, salePrice, undefined, actualValueApplies)
  // Read-only once invoiced: show what the sale was taxed with.
  const showActualValue = editable ? actualValueApplies : purchase?.trade_in_actual_value != null
  const canEdit = editable && saleId !== '' && !isRemoving
  useReportCurrentTradeIn(result, onCurrentChange)
  const { sectionRef, revealProblem } = useTradeInProblem(result, purchase !== null, onIncompleteChange)

  const saveTradeIn = (snapshot: TradeInSnapshot) => {
    savingCount.current += 1
    return runInOrder(saveQueue, async () => {
      if (snapshot.serialized === lastSavedSerialized.current) return
      setSaveStatus('saving')
      try {
        const sale = await upsertTradeIn({ id: snapshot.saleId, data: takeover.payload(snapshot.input) })
        hydratedPurchaseId.current = sale.trade_in_purchase?.id ?? null
        lastSavedSerialized.current = snapshot.serialized
        savedDraft.current = snapshot.draft
        setSaveStatus('saved')
      } catch (error) {
        lastFailedSerialized.current = snapshot.serialized
        setSaveStatus(takeover.capture(error, snapshot.input) ? 'idle' : 'error')
        throw error
      }
    }).finally(() => {
      savingCount.current -= 1
    })
  }

  const reportSaveError = (error: unknown) => {
    // A refusal that asks for confirmation shows the dialog instead.
    if (!readStockDataWarning(error)) toast.error(getErrorMessage(error, t('sale.tradeIn.saveFailed')))
  }

  const confirmTakeover = () => {
    const input = takeover.confirm()
    if (!input) return
    saveTradeIn({ saleId, input, serialized: JSON.stringify(input), draft: JSON.stringify(draft) }).catch(reportSaveError)
  }

  useEffect(() => {
    if (!canEdit || result.status !== 'valid') return
    const serialized = JSON.stringify(result.input)
    if (serialized === lastSavedSerialized.current) return
    const snapshot = { saleId, input: result.input, serialized, draft: JSON.stringify(draft) }
    let handle: number | null = null
    const cancel = scheduleWhenDatesValid(() => {
      saveTradeIn(snapshot).catch(reportSaveError)
    }, AUTO_SAVE_DEBOUNCE_MS, (next) => {
      handle = next
      saveTimer.current = next
    })
    return () => {
      cancel()
      if (saveTimer.current === handle) saveTimer.current = null
    }
    // `result` is derived from `draft` and `salePrice`; those are the real dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, draft, salePrice, saleId, upsertTradeIn])

  // Re-created on every render, so the page always flushes the form it is showing.
  useImperativeHandle(ref, () => ({
    revealProblem,
    flush: async () => {
      // Not gated on `editable`: the page turns editing off before it flushes, to stop further edits.
      if (saleId === '') return
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current)
        saveTimer.current = null
      }
      if (pendingRemoval.current) {
        // The form on screen is being removed; saving it here would bring the trade-in back on the invoice.
        // If the removal fails, the trade-in is still on the sale, so stop rather than invoice it unseen.
        try {
          await pendingRemoval.current
        } catch {
          throw new Error(t('sale.tradeIn.removalFailed'))
        }
        return
      }
      // Nothing to send, but a running save must finish first: the leave guard retries until none is left.
      if (result.status !== 'valid') await saveQueue.current
      if (result.status === 'invalid') throw new Error(result.message)
      if (result.status === 'empty') {
        // A blank form with a stored trade-in would still be netted on the invoice, so stop instead.
        if (purchase) throw new Error(t('sale.tradeIn.storedIncomplete'))
        return
      }
      const serialized = JSON.stringify(result.input)
      await saveTradeIn({ saleId, input: result.input, serialized, draft: JSON.stringify(draft) })
    },
    unsaved: () =>
      tradeInUnsaved({
        input: result.status === 'valid' ? JSON.stringify(result.input) : null,
        lastSaved: lastSavedSerialized.current,
        formChanged: JSON.stringify(draft) !== savedDraft.current,
        canEdit,
        editable: editable && saleId !== '',
        busy: savingCount.current > 0 || pendingRemoval.current !== null,
        lastFailed: lastFailedSerialized.current,
      }),
  }))

  const handleRemoveTradeIn = async () => {
    if (!saleId || !purchase || pendingRemoval.current) return
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const removal = runInOrder(saveQueue, () => removeTradeIn(saleId)).then(() => {
      hydratedPurchaseId.current = null
      lastSavedSerialized.current = null
      savedDraft.current = JSON.stringify(EMPTY_TRADE_IN_DRAFT)
      setDraft(EMPTY_TRADE_IN_DRAFT)
      setSaveStatus('idle')
      toast.success(t('sale.tradeIn.removed'))
    })
    pendingRemoval.current = removal
    setIsRemoving(true)
    try {
      await removal
    } catch (error) {
      toast.error(getErrorMessage(error, t('sale.tradeIn.removeFailed')))
    } finally {
      pendingRemoval.current = null
      setIsRemoving(false)
    }
  }

  const handleFieldChange = (field: keyof TradeInDraft) => (event: ChangeEvent<HTMLInputElement>) =>
    setDraft((current) => ({ ...current, [field]: event.target.value }))

  const handleNumberChange = (field: keyof TradeInDraft) => (value: string) =>
    setDraft((current) => ({ ...current, [field]: value }))

  const validationMessage = result.status === 'invalid' ? result.message : null
  const invalidField = result.status === 'invalid' ? result.field : null
  const fieldErrorProps = (field: TradeInField) => ({
    'aria-invalid': invalidField === field,
    'aria-describedby': invalidField === field ? VALIDATION_MESSAGE_ID : undefined,
  })
  const canRemoveTradeIn = purchase !== null && editable
  const amountDue = formatAmountDue(result, salePrice, bankAmount)

  return (
    <section ref={sectionRef} aria-labelledby="trade-in-form-title" className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <h2 id="trade-in-form-title" className="font-medium">{t('sale.tradeIn.title')}</h2>
          {saleId ? null : <InfoHint label={t('sale.tradeIn.hintSaveFirstAria')}>{t('sale.tradeIn.hintSaveFirst')}</InfoHint>}
        </div>
        <div role="status" aria-live="polite" className="text-sm">
          {saveStatus === 'saving' && <span className="text-muted-foreground">{t('sale.tradeIn.saveStatus.saving')}</span>}
          {saveStatus === 'saved' && <span className="text-success">{t('sale.tradeIn.saveStatus.saved')}</span>}
          {saveStatus === 'error' && <span className="text-destructive">{t('sale.tradeIn.saveStatus.error')}</span>}
        </div>
      </div>
      <TradeInVehicleLookup customer={customer} vin={draft.vin} canEdit={canEdit} autofill={purchase === null} setDraft={setDraft} />
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.allowanceLabel')}</span>
          <NumberField
            kind="amount"
            disabled={!canEdit}
            {...fieldErrorProps('allowance')}
            value={draft.allowance}
            onValueChange={handleNumberChange('allowance')}
          />
        </label>
        {showActualValue ? (
          <TradeInActualValueField
            disabled={!canEdit}
            {...fieldErrorProps('actualValue')}
            value={draft.actualValue ?? draft.allowance}
            onValueChange={handleNumberChange('actualValue')}
          />
        ) : null}
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.vin')}</span>
          <Input maxLength={17} disabled={!canEdit} {...fieldErrorProps('vin')} value={draft.vin} onChange={handleFieldChange('vin')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.make')}</span>
          <Input disabled={!canEdit} {...fieldErrorProps('make')} value={draft.make} onChange={handleFieldChange('make')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.model')}</span>
          <Input disabled={!canEdit} {...fieldErrorProps('model')} value={draft.model} onChange={handleFieldChange('model')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.year')}</span>
          <NumberField kind="year" disabled={!canEdit} {...fieldErrorProps('year')} value={draft.year} onValueChange={handleNumberChange('year')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.mileage')}</span>
          <NumberField
            kind="integer"
            disabled={!canEdit}
            {...fieldErrorProps('mileage')}
            value={draft.mileage}
            onValueChange={handleNumberChange('mileage')}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.firstRegistration')}</span>
          <DateField
            disabled={!canEdit}
            {...fieldErrorProps('firstRegistrationDate')}
            value={draft.firstRegistrationDate}
            onChange={(firstRegistrationDate) => setDraft((current) => ({ ...current, firstRegistrationDate }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.plateOptional')}</span>
          <Input disabled={!canEdit} value={draft.plate} onChange={handleFieldChange('plate')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.agreedCondition')}</span>
          <Input maxLength={500} disabled={!canEdit} value={draft.agreedCondition} onChange={handleFieldChange('agreedCondition')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('sale.tradeIn.validUntil')}</span>
          <DateField
            disabled={!canEdit}
            value={draft.validUntil}
            onChange={(validUntil) => setDraft((current) => ({ ...current, validUntil }))}
          />
        </label>
      </div>
      <p id={VALIDATION_MESSAGE_ID} aria-live="polite" className="text-xs text-destructive">
        {validationMessage}
      </p>
      {amountDue ? (
        <p className="text-sm">
          {t('sale.tradeIn.amountDueLabel')} <span className="font-medium">{amountDue}</span>
        </p>
      ) : null}
      {canRemoveTradeIn ? (
        <Button variant="outline" size="sm" onClick={() => void handleRemoveTradeIn()}>
          {t('sale.tradeIn.remove')}
        </Button>
      ) : null}
      <StockDataDiffDialog
        warning={takeover.warning}
        confirmLabel={t('purchase.diff.confirmTradeIn')}
        onConfirm={confirmTakeover}
        onCancel={takeover.dismiss}
      />
    </section>
  )
}
