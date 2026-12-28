import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PublicEstimateApprovalError, askPublicEstimateQuestion } from '@/api/public-estimate-approvals'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const MAX_QUESTION_LENGTH = 400

interface QuestionFormProps {
  token: string
  describeError: (error: unknown) => string
  /** Lets the page replace itself when the link can no longer be used. */
  onTerminalError: (error: PublicEstimateApprovalError) => void
}

/** "Frage stellen": sends a short question; the estimate stays open. */
export function QuestionForm({ token, describeError, onTerminalError }: QuestionFormProps) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const empty = question.trim() === ''

  const send = async () => {
    setError(null)
    setSending(true)
    try {
      await askPublicEstimateQuestion(token, question.trim())
      setSent(true)
      setOpen(false)
      setQuestion('')
    } catch (sendError: unknown) {
      if (sendError instanceof PublicEstimateApprovalError) onTerminalError(sendError)
      setError(describeError(sendError))
    } finally {
      setSending(false)
    }
  }

  if (!open) {
    return (
      <div className='space-y-2'>
        {sent && (
          <p className='text-sm' role='status'>
            {t('publicEstimateApproval.question.sent')}
          </p>
        )}
        <Button
          variant='outline'
          className='min-h-11 w-full'
          onClick={() => {
            setSent(false)
            setOpen(true)
          }}
        >
          {t('publicEstimateApproval.question.open')}
        </Button>
      </div>
    )
  }
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <Label htmlFor='approval-question'>{t('publicEstimateApproval.question.label')}</Label>
      <Textarea
        id='approval-question'
        value={question}
        maxLength={MAX_QUESTION_LENGTH}
        required
        aria-required
        disabled={sending}
        onChange={(event) => setQuestion(event.target.value)}
      />
      {error && (
        <Alert variant='destructive'>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button
        className='min-h-11 w-full'
        disabled={empty || sending}
        aria-describedby={empty ? 'approval-question-reason' : undefined}
        onClick={() => void send()}
      >
        {t('publicEstimateApproval.question.send')}
      </Button>
      <DisabledReason id='approval-question-reason' reason={empty ? t('publicEstimateApproval.question.missing') : null} />
      <Button variant='ghost' className='min-h-11 w-full' disabled={sending} onClick={() => setOpen(false)}>
        {t('publicEstimateApproval.back')}
      </Button>
    </div>
  )
}
