import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

const REASON_ID = 'complete-task-reason'
const TEXT_ID = 'complete-task-file-note'

export type CompletionAction = {
  label: string
  onClick: () => void
  variant?: 'outline'
  disabled?: boolean
}

export type CompletionView = {
  lines: string[]
  actions: CompletionAction[]
  reason?: string
  /** The line a file needs before it can be sent (AUT-4463). */
  textField?: { value: string; onChange: (value: string) => void }
}

type CompletionDialogContentProps = {
  view: CompletionView
  savingNotes: boolean
  onCloseAutoFocus?: ComponentProps<typeof AlertDialogContent>['onCloseAutoFocus']
}

/** Body of the finish dialog: what is open, and only the next steps that work. */
export function CompletionDialogContent({ view, savingNotes, onCloseAutoFocus }: CompletionDialogContentProps) {
  const { t } = useTranslation('workshop')

  return (
    <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('mechanic.taskDetail.complete.title')}</AlertDialogTitle>
        <AlertDialogDescription className="sr-only">{t('mechanic.taskDetail.complete.message')}</AlertDialogDescription>
      </AlertDialogHeader>
      {view.lines.length > 0 && (
        <div className="space-y-1 text-sm">
          {view.lines.map((line) => (
            <p key={line} className="break-words">{line}</p>
          ))}
        </div>
      )}
      {view.textField && (
        <div className="space-y-1">
          <Label htmlFor={TEXT_ID} className={REQUIRED_LABEL_CLASS}>
            {t('mechanic.taskDetail.complete.unsent.textLabel')}
          </Label>
          <Input
            id={TEXT_ID}
            aria-required
            className="min-h-11"
            value={view.textField.value}
            onChange={(event) => view.textField?.onChange(event.target.value)}
          />
        </div>
      )}
      {/* Up to three long buttons: they wrap instead of running past the dialog. */}
      <AlertDialogFooter className="gap-2 sm:flex-wrap sm:space-x-0">
        <AlertDialogCancel className="min-h-11" disabled={savingNotes}>{t('actions.cancel')}</AlertDialogCancel>
        {view.actions.map((action) => (
          <Button
            key={action.label}
            variant={action.variant}
            className="min-h-11"
            disabled={action.disabled}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, action.disabled ? view.reason : undefined)}
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        ))}
      </AlertDialogFooter>
      <DisabledReason id={REASON_ID} reason={view.reason} className="text-right" />
    </AlertDialogContent>
  )
}
