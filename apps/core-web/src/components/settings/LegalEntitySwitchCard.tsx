import { toast } from 'sonner'

import { useUpdateLegalEntity, type LegalEntityRecord } from '@/api/site-admin'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

type Change = Omit<Parameters<ReturnType<typeof useUpdateLegalEntity>['mutateAsync']>[0], 'id'>

/** One switch of a legal entity, saved as soon as it is switched. */
export function LegalEntitySwitchCard({
  entityId,
  inputId,
  checked,
  change,
  texts,
  onSaved,
}: {
  entityId: string
  inputId: string
  checked: boolean
  change: (checked: boolean) => Change
  texts: { label: string; infoLabel: string; info: string; saved: string; saveFailed: string }
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const update = useUpdateLegalEntity()

  const save = async (next: boolean) => {
    try {
      onSaved(await update.mutateAsync({ id: entityId, ...change(next) }))
      toast.success(texts.saved)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, texts.saveFailed))
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card p-4 shadow-sm">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={inputId}
          checked={checked}
          disabled={update.isPending}
          onCheckedChange={(value) => void save(value === true)}
        />
        <Label htmlFor={inputId} className="flex min-h-11 items-center">
          {texts.label}
        </Label>
      </div>
      <InfoHint label={texts.infoLabel}>{texts.info}</InfoHint>
    </div>
  )
}
