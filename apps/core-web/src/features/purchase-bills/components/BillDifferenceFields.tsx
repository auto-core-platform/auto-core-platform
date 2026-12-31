import { useEffect, useId, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { formatCurrency, formatNumber } from '@/lib/format'
import {
  decisionBlock,
  differenceKey,
  hasAnyShortage,
  isWrongBill,
  toDifferenceChoices,
  type BillDifference,
  type DifferenceAnswer,
  type DifferenceAnswers,
} from '../billed-goods'

/** Answers of one post dialog; they are forgotten whenever it closes. */
export function useDifferenceDecision(differences: BillDifference[], open: boolean) {
  const [answers, setAnswers] = useState<DifferenceAnswers>({})
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (open) return
    setAnswers({})
    setReason('')
  }, [open])

  return {
    answers,
    reason,
    setReason,
    answer: (itemId: string, next: DifferenceAnswer) =>
      setAnswers((previous) => ({ ...previous, [itemId]: { ...previous[itemId], ...next } })),
    wrongBill: isWrongBill(differences, answers),
    block: decisionBlock(differences, answers, reason),
    choices: () => toDifferenceChoices(differences, answers),
  }
}

export type DifferenceDecision = ReturnType<typeof useDifferenceDecision>

function AnswerGroup<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string
  options: { value: T; label: string }[]
  value: T | undefined
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium after:ml-1 after:text-destructive after:content-['*']">{legend}</legend>
      <div role="radiogroup" aria-required="true" aria-label={legend} className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function priceLegend(t: TFunction<'finance'>, difference: BillDifference, excess: number) {
  const amount = formatCurrency(Math.abs(excess))
  if (!difference.vehiclePurchaseId) return t('purchaseBills.differences.priceAbove', { amount })
  return excess > 0
    ? t('purchaseBills.vehicle.priceAbove', { amount })
    : t('purchaseBills.vehicle.priceBelow', { amount })
}

function DifferenceRow({ difference, decision }: { difference: BillDifference; decision: DifferenceDecision }) {
  const { t } = useTranslation('finance')
  const itemId = differenceKey(difference)
  const answer = decision.answers[itemId]
  const shortage = Number(difference.shortageQuantity)
  const excess = Number(difference.priceExcess)
  const complaint = { value: 'COMPLAINT' as const, label: t('purchaseBills.differences.complaint') }
  const wrongBill = { value: 'WRONG_BILL' as const, label: t('purchaseBills.differences.wrongBill') }
  return (
    <li className="space-y-2 rounded-md border p-3" data-testid="bill-difference">
      <p className="text-sm font-medium">{difference.description}</p>
      {shortage > 0 && (
        <AnswerGroup
          legend={t('purchaseBills.differences.notDelivered', { quantity: formatNumber(shortage) })}
          options={[
            ...(difference.goodsCanFollow
              ? [{ value: 'GOODS_FOLLOW' as const, label: t('purchaseBills.differences.goodsFollow') }]
              : []),
            complaint,
            wrongBill,
          ]}
          value={answer?.shortage}
          onChange={(value) => decision.answer(itemId, { shortage: value })}
        />
      )}
      {excess !== 0 && (
        <AnswerGroup
          legend={priceLegend(t, difference, excess)}
          options={[{ value: 'ACCEPTED' as const, label: t('purchaseBills.differences.priceOk') }, complaint, wrongBill]}
          value={answer?.price}
          onChange={(value) => decision.answer(itemId, { price: value })}
        />
      )}
    </li>
  )
}

/** The choice per difference before a bill is posted, and the reason of a bill that goes back. */
export function BillDifferenceFields({
  differences,
  decision,
}: {
  differences: BillDifference[]
  decision: DifferenceDecision
}) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  if (differences.length === 0) return null
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {differences.map((difference) => (
          <DifferenceRow key={differenceKey(difference)} difference={difference} decision={decision} />
        ))}
      </ul>
      {hasAnyShortage(differences) && !decision.wrongBill && (
        <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="input-vat-hint">
          {t('purchaseBills.differences.inputVat')}
          <InfoHint label={t('purchaseBills.differences.inputVatHintLabel')}>
            {t('purchaseBills.differences.inputVatHint')}
          </InfoHint>
        </p>
      )}
      {decision.wrongBill && (
        <div className="space-y-1">
          <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
            {t('purchaseBills.differences.returnReason')}
          </Label>
          <Textarea
            id={reasonId}
            aria-required="true"
            maxLength={500}
            rows={2}
            value={decision.reason}
            onChange={(event) => decision.setReason(event.target.value)}
          />
        </div>
      )}
    </div>
  )
}
