import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  useCreateCustomFieldDefinition,
  useCustomFieldDefinitions,
  type CustomFieldDefinition,
  type CustomFieldEntity,
} from '@/api/custom-fields'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  canSearchType,
  hasListDisplay,
  parseOptions,
  rebaseDefinitionForm,
  toCreatePayload,
  toDefinitionForm,
  toUpdatePayload,
  type DefinitionForm,
} from './custom-field-form'
import {
  CustomFieldArt9Confirm,
  CustomFieldListDisplay,
  CustomFieldOptions,
  CustomFieldPersonalData,
  CustomFieldTypeAndKey,
} from './CustomFieldDefinitionSections'
import { CustomFieldSaveRefusals } from './CustomFieldSaveRefusals'
import { CustomFieldPrintFields } from './CustomFieldPrintFields'
import type { PrintChoice } from './CustomFieldPrintQuestions'
import { OptionRemovalQuestion } from './OptionRemovalQuestion'
import { useCustomFieldSaveErrors } from './use-custom-field-save-errors'
import { useDefinitionUpdate } from './use-option-removal'

const CHOICE_REASON_ID = 'cf-print-choice-reason'

type CustomFieldDefinitionDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  entity: CustomFieldEntity
  editing: CustomFieldDefinition | null
}

export function CustomFieldDefinitionDialog({
  open,
  onOpenChange,
  entity,
  editing,
}: CustomFieldDefinitionDialogProps) {
  const { t } = useTranslation(['settings', 'common'])
  const createMutation = useCreateCustomFieldDefinition()

  const [form, setForm] = React.useState<DefinitionForm>(() => toDefinitionForm(editing))
  /** The stored definition the form is based on; a reload after a conflict moves it forward. */
  const [base, setBase] = React.useState(editing)
  const [printChoice, setPrintChoice] = React.useState<PrintChoice | null>(null)
  const errors = useCustomFieldSaveErrors()
  const resetErrors = errors.reset
  const update = useDefinitionUpdate()
  const resetUpdate = update.reset
  const definitions = useCustomFieldDefinitions(entity, { includeArchived: true, enabled: false })

  React.useEffect(() => {
    if (!open) return
    setForm(toDefinitionForm(editing))
    setBase(editing)
    setPrintChoice(null)
    resetErrors()
    resetUpdate()
  }, [open, editing, resetErrors, resetUpdate])

  const change = (next: Partial<DefinitionForm>) => setForm((current) => ({ ...current, ...next }))
  const effectiveType = editing ? editing.type : form.type
  const isPending = createMutation.isPending || update.isPending
  const options = parseOptions(form.optionsText)
  const removalQuestion = update.questionFor(options)
  const askedCount = form.print ? errors.printChoiceCount : null
  const choiceReason =
    askedCount !== null && printChoice === null ? t('settings:customFields.print.choose') : null

  /** Reads the stored definition again and lays the user's changes on top of it. */
  const reload = async () => {
    const result = await definitions.refetch()
    const latest = result.data?.find((definition) => definition.id === base?.id)
    if (!latest) {
      toast.error(t('settings:customFields.loadFailed'))
      return
    }
    setForm((current) => rebaseDefinitionForm(current, toDefinitionForm(base), toDefinitionForm(latest)))
    setBase(latest)
    setPrintChoice(null)
    update.rebase(latest.version)
    resetErrors()
  }

  const saveExisting = async (definition: CustomFieldDefinition) => {
    const choice = askedCount !== null ? printChoice : null
    const saved = await update.save(definition, toUpdatePayload(entity, effectiveType, form, choice), options)
    if (saved) toast.success(t('settings:customFields.dialog.updated'))
    return saved
  }

  const create = async () => {
    await createMutation.mutateAsync(toCreatePayload(entity, form))
    toast.success(t('settings:customFields.dialog.created'))
    return true
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    errors.clearMessages()
    try {
      const saved = base ? await saveExisting(base) : await create()
      if (saved) onOpenChange(false)
    } catch (error: unknown) {
      errors.report(error, form.key)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t('settings:customFields.dialog.editTitle')
              : t('settings:customFields.dialog.createTitle')}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cf-label">{t('settings:customFields.dialog.label')}</Label>
            <Input
              id="cf-label"
              value={form.label}
              onChange={(e) => change({ label: e.target.value })}
              maxLength={60}
              placeholder={t('settings:customFields.dialog.labelPlaceholder')}
            />
          </div>

          {!editing && (
            <CustomFieldTypeAndKey
              form={form}
              keyError={errors.key}
              onChange={change}
              onKeyChange={errors.clearKeyError}
            />
          )}

          {effectiveType === 'SELECT' && (
            <CustomFieldOptions value={form.optionsText} onChange={change}>
              <OptionRemovalQuestion
                entity={entity}
                used={removalQuestion}
                options={options}
                targets={update.targets}
                onTarget={update.setTarget}
              />
            </CustomFieldOptions>
          )}

          <CustomFieldPrintFields form={form} isSelect={effectiveType === 'SELECT'} onChange={change} />

          <div className="space-y-1.5">
            <Label htmlFor="cf-purpose">{t('settings:customFields.dialog.purpose')}</Label>
            <Textarea
              id="cf-purpose"
              className="flex min-h-[60px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={form.purpose}
              onChange={(e) => change({ purpose: e.target.value })}
              maxLength={500}
              rows={2}
              placeholder={t('settings:customFields.dialog.purposePlaceholder')}
            />
          </div>

          <CustomFieldPersonalData entity={entity} checked={form.personalData} onChange={change} />

          {hasListDisplay(entity) && (
            <CustomFieldListDisplay form={form} searchableAllowed={canSearchType(effectiveType)} onChange={change} />
          )}

          {errors.needsArt9Confirm && <CustomFieldArt9Confirm checked={form.confirmNoArt9} onChange={change} />}

          <CustomFieldSaveRefusals
            errors={errors}
            askedCount={askedCount}
            choice={printChoice}
            onChoice={setPrintChoice}
            onReload={() => void reload()}
          />

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('common:actions.cancel')}
            </Button>
            <div className="flex flex-col gap-1">
              <Button
                type="submit"
                disabled={isPending || choiceReason !== null}
                aria-describedby={disabledReasonDescribedBy(CHOICE_REASON_ID, choiceReason)}
              >
                <Loader2 className={isPending ? 'mr-2 h-4 w-4 animate-spin' : 'hidden'} aria-hidden="true" />
                {t(isPending ? 'common:documentSave.saving' : 'common:actions.save')}
              </Button>
              <DisabledReason id={CHOICE_REASON_ID} reason={choiceReason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
