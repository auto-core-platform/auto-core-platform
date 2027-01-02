import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'

export type IntakeChannel = components['schemas']['WorkshopIntakeChannel']

/** The answer to "was the customer in the shop?"; `pending` blocks sending until it is given (AUT-3885). */
export function useIntakeQuestion(required = false) {
  const { t } = useTranslation('workshop')
  const [answer, setAnswer] = useState<IntakeChannel | undefined>(undefined)
  const unanswered = required && answer === undefined ? t('estimateSend.visitRequired') : null
  return { required, answer, setAnswer, unanswered }
}

export function EstimateIntakeQuestion({
  question,
  disabled,
  remoteLinkOrderPossible = false,
}: {
  question: ReturnType<typeof useIntakeQuestion>
  disabled: boolean
  /** AUT-4239: "Nein" still allows an online order, with the right of withdrawal. */
  remoteLinkOrderPossible?: boolean
}) {
  const { t } = useTranslation('workshop')
  if (!question.required) return null
  const options = [
    { value: 'IN_PERSON', label: t('estimateSend.visitYes') },
    { value: 'REMOTE_ONLY', label: t('estimateSend.visitNo') },
  ] as const
  return (
    <fieldset className='space-y-1' disabled={disabled}>
      <legend className='font-medium'>{t('estimateSend.visitQuestion')} *</legend>
      <div role='radiogroup' aria-required='true' aria-label={t('estimateSend.visitQuestion')} className='flex gap-2'>
        {options.map((option) => (
          <label key={option.value} className='flex min-h-11 min-w-20 cursor-pointer items-center gap-2 rounded-md border px-3'>
            <input
              type='radio'
              name='estimate-send-visit'
              value={option.value}
              checked={question.answer === option.value}
              onChange={() => question.setAnswer(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
      <p className='text-muted-foreground'>{t(remoteLinkOrderPossible ? 'estimateSend.visitNoWithdrawalHint' : 'estimateSend.visitNoHint')}</p>
    </fieldset>
  )
}
