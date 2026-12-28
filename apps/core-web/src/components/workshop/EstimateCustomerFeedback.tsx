import { useTranslation } from 'react-i18next'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'

/** What the customer said on the approval link: the decline reason and their questions (AUT-3887). */
export function EstimateCustomerFeedback({ version }: { version: WorkshopEstimateVersionSummary }) {
  const { t } = useTranslation('workshop')
  const reason = version.approval?.decline_reason
  const comment = version.approval?.decline_comment
  const questions = version.customer_questions ?? []
  return (
    <>
      {(reason || comment) && (
        <p className='text-xs break-words' data-testid={`estimate-decline-reason-${version.version}`}>
          {t('estimateCard.declineReason', {
            reason: [reason ? t(`publicEstimateApproval.declineReason.${reason}`) : null, comment].filter(Boolean).join(' · '),
          })}
        </p>
      )}
      {questions.length > 0 && (
        <ul className='space-y-1 text-xs' data-testid={`estimate-questions-${version.version}`}>
          {questions.map((question) => (
            <li key={question.id} className='break-words'>
              {question.text}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
