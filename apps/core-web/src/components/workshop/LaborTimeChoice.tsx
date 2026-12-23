import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Badge } from '@/components/ui/badge'
import { formatNumber } from '@/lib/format'
import type { LaborStandardTimeSource, LaborTimeCandidate, StagedLaborTime } from './labor-resolution'

function yearRange(t: TFunction<'workshop'>, from: number | null, to: number | null): string | null {
  if (from !== null && to !== null) return `${from}–${to}`
  if (from !== null) return t('taskLineEditor.timeChoice.fromYear', { year: from })
  return to !== null ? t('taskLineEditor.timeChoice.toYear', { year: to }) : null
}

/** Model, years and engine of a time, or "general time". */
function candidateScope(t: TFunction<'workshop'>, candidate: LaborTimeCandidate): string {
  if (candidate.fitmentId === null) return t('taskLineEditor.timeChoice.general')
  return [candidate.model, yearRange(t, candidate.yearFrom, candidate.yearTo), candidate.engineCode]
    .filter(Boolean)
    .join(' · ')
}

interface LaborTimeChoiceProps {
  draft: (StagedLaborTime & { isResolving?: boolean }) | null
  onChoose: (candidate: LaborTimeCandidate) => void
}

/** The possible times of an ambiguous operation; ACP never preselects one. */
export function LaborTimeChoice({ draft, onChoose }: LaborTimeChoiceProps) {
  const { t } = useTranslation('workshop')
  const groupName = useId()
  if (!draft?.timeCandidates || draft.isResolving) return null
  return (
    <fieldset className='mt-2 space-y-1' data-testid='labor-time-choice'>
      <legend className='text-xs font-medium'>
        {t(`taskLineEditor.timeChoice.title.${draft.timeReason ?? 'SEVERAL_TIMES'}`)}
      </legend>
      {draft.timeCandidates.map((candidate) => (
        <label
          key={candidate.fitmentId ?? 'general'}
          className='flex min-h-11 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-xs has-[:checked]:border-primary'
        >
          <input
            type='radio'
            name={groupName}
            className='h-4 w-4 shrink-0'
            checked={
              draft.standardTimeSource === 'CHOSEN' &&
              (draft.standardTimeFitmentId ?? null) === candidate.fitmentId
            }
            onChange={() => onChoose(candidate)}
          />
          <span className='shrink-0 font-medium'>
            {t('taskLineEditor.laborHours', {
              hours: formatNumber(candidate.standardHours, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }),
            })}
          </span>
          <span className='min-w-0 break-words text-muted-foreground'>{candidateScope(t, candidate)}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Where the time of a saved labor line comes from; nothing when it was not recorded. */
export function LaborTimeSourceBadge({ source }: { source?: LaborStandardTimeSource | null }) {
  const { t } = useTranslation('workshop')
  if (!source) return null
  return (
    <Badge variant='outline' className='text-xs'>
      {t(`taskLineEditor.timeSource.${source}`)}
    </Badge>
  )
}
