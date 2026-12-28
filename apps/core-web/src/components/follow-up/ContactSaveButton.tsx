import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** Submit button of the contact dialogs; spinner and "saving" label while pending. */
export function ContactSaveButton({ pending, disabled }: { pending: boolean; disabled: boolean }) {
  const { t } = useTranslation('common')
  return (
    <Button type="submit" className="max-sm:min-h-11" disabled={disabled}>
      {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
      {pending ? t('documentSave.saving') : t('actions.save')}
    </Button>
  )
}
