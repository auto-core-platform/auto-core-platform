import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppointmentMailPreview, type AppointmentMailRequest } from '@/api/workshop-appointment-mail'
import { Button } from '@/components/ui/button'

function PreviewBody({ request }: { request: AppointmentMailRequest }) {
  const { t } = useTranslation('workshop')
  const preview = useAppointmentMailPreview(request)
  if (preview.isPending) return <p className="text-xs text-muted-foreground">{t('planner.mailPreview.loading')}</p>
  if (preview.isError) {
    return (
      <p className="text-xs text-destructive" role="alert">
        {t('planner.mailPreview.error')}
      </p>
    )
  }
  const { subject, text } = preview.data
  if (!text) return <p className="text-xs text-muted-foreground">{t('planner.mailPreview.empty')}</p>
  return (
    <div className="rounded-md border bg-muted/40 p-3 text-xs" data-testid="appointment-mail-preview">
      <p className="font-medium break-words">{subject}</p>
      <p className="mt-2 whitespace-pre-wrap break-words">{text}</p>
    </div>
  )
}

/** "Mail anzeigen": the text the customer gets, loaded only once it is opened (AUT-4132). */
export function AppointmentMailPreview({ request }: { request: AppointmentMailRequest }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const Icon = open ? ChevronUp : ChevronDown
  return (
    <div className="min-w-0 space-y-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 px-2"
        aria-expanded={open}
        data-action-exempt="ui-state"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon className="size-4" aria-hidden />
        {t(open ? 'planner.mailPreview.hide' : 'planner.mailPreview.show')}
      </Button>
      {open ? <PreviewBody request={request} /> : null}
    </div>
  )
}
