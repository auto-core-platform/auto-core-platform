import { useTranslation } from 'react-i18next'
import { useWorkshopSettings } from '@/api/workshop'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { answerBringQuestion, useOpenBringQuestion, type BringQuestion } from '@/features/workshop/bring-time/bring-questions'
import { formatDateTime } from '@/lib/format/display'

const ACTION_CLASS = 'min-h-11'

function QuestionContent({ question }: { question: BringQuestion }) {
  const { t } = useTranslation('workshop')
  const timeZone = useWorkshopSettings().data?.timezone
  const label = (iso: string) => formatDateTime(iso, { timeZone })
  const time = label(question.bringAt)
  return (
    <AlertDialogContent data-testid="bring-question-dialog">
      <AlertDialogHeader>
        <AlertDialogTitle>{t(`bringTime.question.${question.kind}Title`)}</AlertDialogTitle>
        <AlertDialogDescription>{t(`bringTime.question.${question.kind}Body`, { time })}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter className="gap-2 max-sm:flex-col">
        <AlertDialogCancel className={ACTION_CLASS}>{t('bringTime.question.cancel')}</AlertDialogCancel>
        {question.kind === 'full' ? (
          <>
            <AlertDialogAction className={ACTION_CLASS} onClick={() => answerBringQuestion({ allowBringOverLimit: true })}>
              {t('bringTime.question.overbook')}
            </AlertDialogAction>
            {question.nextBringAt && (
              <AlertDialogAction className={ACTION_CLASS} onClick={() => answerBringQuestion({ bringAt: question.nextBringAt })}>
                {t('bringTime.question.useTime', { time: label(question.nextBringAt) })}
              </AlertDialogAction>
            )}
          </>
        ) : (
          <>
            <AlertDialogAction className={ACTION_CLASS} onClick={() => answerBringQuestion({ bringAt: null })}>
              {t('bringTime.question.useTime', { time: label(question.defaultBringAt) })}
            </AlertDialogAction>
            {question.canKeep && (
              <AlertDialogAction className={ACTION_CLASS} onClick={() => answerBringQuestion({ keepBringAt: true })}>
                {t('bringTime.question.keepTime', { time })}
              </AlertDialogAction>
            )}
          </>
        )}
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

/** Mounted once in the shell; answers the questions of `withBringQuestions`. */
export function BringQuestionDialog() {
  const question = useOpenBringQuestion()
  return (
    <AlertDialog open={question !== null} onOpenChange={(open) => !open && answerBringQuestion(null)}>
      {question && <QuestionContent question={question} />}
    </AlertDialog>
  )
}
