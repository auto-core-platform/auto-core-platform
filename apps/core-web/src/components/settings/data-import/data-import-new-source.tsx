import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateImportSource } from '@/api/imports'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { finalizeBookingSlug } from '@/lib/booking-slug'
import { getErrorMessage } from '@/lib/error-utils'

type NewSourceProps = {
  /** Prefills the name until the user types their own. */
  suggestedName?: string
  onCreated: (sourceKey: string) => void
}

function NewSourceForm({ suggestedName, onCreated, onClose }: NewSourceProps & { onClose: () => void }) {
  const { t } = useTranslation(['settings', 'common'])
  const createSource = useCreateImportSource()
  const [typedName, setTypedName] = React.useState<string>()
  const name = typedName ?? suggestedName ?? ''
  const key = finalizeBookingSlug(name)
  const reason = key ? null : t('dataImport.source.newSourceNameRequired')

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!key || createSource.isPending) return
    try {
      const created = await createSource.mutateAsync({ key, label: name.trim() })
      onCreated(created.key)
      onClose()
      toast.success(t('dataImport.sources.toastCreated'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('dataImport.sources.toastCreateFailed')))
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-2">
      <Label htmlFor="import-new-source">{t('dataImport.source.newSourceName')}</Label>
      <Input
        id="import-new-source"
        className="max-sm:h-11"
        aria-required
        maxLength={120}
        value={name}
        onChange={(event) => setTypedName(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          className="max-sm:min-h-11"
          disabled={!key || createSource.isPending}
          aria-describedby={disabledReasonDescribedBy('import-new-source-reason', reason)}
        >
          {createSource.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {t('dataImport.source.newSourceCreate')}
        </Button>
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
      </div>
      <DisabledReason id="import-new-source-reason" reason={reason} />
    </form>
  )
}

/** Creates a source system inside wizard step 1, so the import does not have to be restarted. */
export function DataImportNewSource(props: NewSourceProps) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)

  if (open) return <NewSourceForm {...props} onClose={() => setOpen(false)} />
  return (
    <Button
      type="button"
      variant="link"
      className="flex h-auto min-h-11 justify-start p-0 sm:min-h-0"
      onClick={() => setOpen(true)}
    >
      {t('dataImport.source.newSource')}
    </Button>
  )
}
