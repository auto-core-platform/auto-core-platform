import { useTranslation } from 'react-i18next'
import type { FollowUpOutcome } from '@/api/follow-up'
import type { GewaehrleistungFollowUpStand } from '@/api/vehicle-stock'

/**
 * Labels of outcome, stand and stand filter. The keys are literal on purpose: the i18n check finds keys by reading
 * `t('...')` calls, so a template key would report these labels as unused.
 */
export function useFollowUpLabels() {
  const { t } = useTranslation('vehicles')
  const outcome = (value: FollowUpOutcome): string => {
    switch (value) {
      case 'REACHED':
        return t('followUp.outcomes.REACHED')
      case 'NO_ANSWER':
        return t('followUp.outcomes.NO_ANSWER')
      case 'APPOINTMENT_BOOKED':
        return t('followUp.outcomes.APPOINTMENT_BOOKED')
      case 'DECLINED':
        return t('followUp.outcomes.DECLINED')
    }
  }
  const stand = (value: 'OPEN' | 'IN_PROGRESS' | 'DONE'): string => {
    switch (value) {
      case 'OPEN':
        return t('followUp.stand.OPEN')
      case 'IN_PROGRESS':
        return t('followUp.stand.IN_PROGRESS')
      case 'DONE':
        return t('followUp.stand.DONE')
    }
  }
  /** A finished case without a decline is closed by its appointment (AUT-3663). */
  const caseStand = (value: 'OPEN' | 'IN_PROGRESS' | 'DONE', last: FollowUpOutcome | undefined): string =>
    value === 'DONE' && last !== 'DECLINED' ? t('followUp.stand.BOOKED') : stand(value)
  const filter = (value: GewaehrleistungFollowUpStand): string => {
    switch (value) {
      case 'ACTIVE':
        return t('followUp.filter.ACTIVE')
      case 'FOLLOW_UP_DUE':
        return t('followUp.filter.FOLLOW_UP_DUE')
      case 'OPEN':
        return t('followUp.filter.OPEN')
      case 'IN_PROGRESS':
        return t('followUp.filter.IN_PROGRESS')
      case 'DONE':
        return t('followUp.filter.DONE')
      case 'ALL':
        return t('followUp.filter.ALL')
    }
  }
  return { outcome, stand, caseStand, filter }
}
