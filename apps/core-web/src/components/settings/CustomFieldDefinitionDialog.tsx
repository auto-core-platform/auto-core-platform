import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  useCreateCustomFieldDefinition,
  useCustomFieldDefinitions,
  type CustomFieldDefinition,
  type CustomFieldEntity,
  type CustomFieldType,
} from '@/api/custom-fields'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  englishOptionLabels,
  parseOptions,
  rebaseDefinitionForm,
  toDefinitionForm,
  type DefinitionForm,
} from './custom-field-form'
import { CustomFieldKeyField } from './CustomFieldKeyField'
import { CustomFieldPrintFields } from './CustomFieldPrintFields'
import { PrintChoiceQuestion, UnprintableRecords, type PrintChoice } from './CustomFieldPrintQuestions'
import { OptionRemovalQuestion } from './OptionRemovalQuestion'
import { useCustomFieldSaveErrors } from './use-custom-field-save-errors'
import { useDefinitionUpdate } from './use-option-removal'

const FIELD_TYPES: readonly CustomFieldType[] = ['TEXT', 'NUMBER', 'DATE', 'SELECT', 'BOOLEAN']

const canSearchType = (type: CustomFieldType) => type === 'TEXT' || type === 'SELECT'

/** Lists and search for order fields are not part of the product yet. */
const hasListDisplay = (entity: CustomFieldEntity) => entity !== 'WORKSHOP_ORDER'

/** AUT-2191: only TEXT and SELECT values can be searched. */
const displayFlags = (entity: CustomFieldEntity, type: CustomFieldType, form: DefinitionForm) => ({
  searchable: hasListDisplay(entity) && canSearchType(type) && form.searchable,
  show_as_column: hasListDisplay(entity) && form.showAsColumn,
})

const PERSONAL_REVIEW_HINTS = {
  CUSTOMER: 'settings:customFields.dialog.customerPersonalReviewHint',
  VEHICLE: 'settings:customFields.dialog.vehiclePersonalReviewHint',
  WORKSHOP_ORDER: 'settings:customFields.dialog.workshopOrderPersonalReviewHint',
} as const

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
  const searchableAllowed = canSearchType(effectiveType)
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
    const saved = await update.save(
      definition,
      {
        label: form.label.trim(),
        label_en: form.labelEn.trim() || null,
        print_on_invoice: form.print,
        ...(effectiveType === 'SELECT' ? { option_labels_en: englishOptionLabels(form) } : {}),
        ...(askedCount !== null && printChoice ? { print_existing_values: printChoice } : {}),
        purpose: form.purpose.trim(),
        personal_data: form.personalData,
        ...displayFlags(entity, effectiveType, form),
        ...(form.confirmNoArt9 ? { confirmNoArt9: true } : {}),
      },
      options,
    )
    if (saved) toast.success(t('settings:customFields.dialog.updated'))
    return saved
  }

  const create = async () => {
    const englishOptions = form.type === 'SELECT' ? englishOptionLabels(form) : {}
    await createMutation.mutateAsync({
      entity,
      label: form.label.trim(),
      ...(form.labelEn.trim() ? { label_en: form.labelEn.trim() } : {}),
      ...(form.print ? { print_on_invoice: true } : {}),
      ...(form.key.trim() ? { key: form.key.trim() } : {}),
      type: form.type,
      ...(form.type === 'SELECT' ? { options } : {}),
      ...(Object.keys(englishOptions).length > 0 ? { option_labels_en: englishOptions } : {}),
      purpose: form.purpose.trim(),
      personal_data: form.personalData,
      ...displayFlags(entity, effectiveType, form),
      retention_class: 'PARENT_OBJECT',
      ...(form.confirmNoArt9 ? { confirmNoArt9: true } : {}),
    })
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
            <>
              <div className="space-y-1.5">
                <Label htmlFor="cf-type">{t('settings:customFields.dialog.type')}</Label>
                <Select value={form.type} onValueChange={(v) => change({ type: v as CustomFieldType })}>
                  <SelectTrigger id="cf-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FIELD_TYPES.map((ft) => (
                      <SelectItem key={ft} value={ft}>
                        {t(`settings:customFields.types.${ft}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <CustomFieldKeyField
                value={form.key}
                onChange={(value) => {
                  change({ key: value })
                  errors.clearKeyError()
                }}
                error={errors.key}
              />
            </>
          )}

          {effectiveType === 'SELECT' && (
            <div className="space-y-1.5">
              <Label htmlFor="cf-options">{t('settings:customFields.dialog.options')}</Label>
              <Textarea
                id="cf-options"
                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={form.optionsText}
                onChange={(e) => change({ optionsText: e.target.value })}
                rows={4}
                placeholder={t('settings:customFields.dialog.optionsPlaceholder')}
              />
              <OptionRemovalQuestion
                entity={entity}
                used={removalQuestion}
                options={options}
                targets={update.targets}
                onTarget={update.setTarget}
              />
            </div>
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

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="cf-personal-data"
                checked={form.personalData}
                onCheckedChange={(checked) => change({ personalData: checked === true })}
              />
              <Label htmlFor="cf-personal-data" className="font-normal">
                {t('settings:customFields.dialog.personalData')}
              </Label>
            </div>
            {!form.personalData && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-2.5 text-xs text-foreground">
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning mt-0.5" />
                <span>{t(PERSONAL_REVIEW_HINTS[entity])}</span>
              </div>
            )}
          </div>

          {hasListDisplay(entity) && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium">{t('settings:customFields.dialog.display')}</span>
                <InfoHint label={t('settings:customFields.dialog.displayInfoAria')}>
                  {t('settings:customFields.dialog.displayHint')}
                </InfoHint>
              </div>
              {searchableAllowed && (
                <div className="flex items-center gap-2 max-sm:min-h-11">
                  <Checkbox
                    id="cf-searchable"
                    checked={form.searchable}
                    onCheckedChange={(checked) => change({ searchable: checked === true })}
                  />
                  <Label htmlFor="cf-searchable" className="font-normal">
                    {t('settings:customFields.dialog.searchable')}
                  </Label>
                </div>
              )}
              <div className="flex items-center gap-2 max-sm:min-h-11">
                <Checkbox
                  id="cf-show-as-column"
                  checked={form.showAsColumn}
                  onCheckedChange={(checked) => change({ showAsColumn: checked === true })}
                />
                <Label htmlFor="cf-show-as-column" className="font-normal">
                  {t('settings:customFields.dialog.showAsColumn')}
                </Label>
              </div>
            </div>
          )}

          {errors.needsArt9Confirm && (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-3">
              <Checkbox
                id="cf-art9-confirm"
                checked={form.confirmNoArt9}
                onCheckedChange={(checked) => change({ confirmNoArt9: checked === true })}
              />
              <Label htmlFor="cf-art9-confirm" className="text-xs font-normal leading-snug">
                {t('settings:customFields.dialog.art9Confirm')}
              </Label>
            </div>
          )}

          {errors.form && (
            <p className="text-sm text-destructive" role="alert">
              {errors.form}
            </p>
          )}
          {errors.unprintable && <UnprintableRecords content={errors.unprintable} />}
          {askedCount !== null && (
            <PrintChoiceQuestion count={askedCount} choice={printChoice} onChoice={setPrintChoice} />
          )}
          {errors.versionConflict && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              data-action-exempt="ui-state"
              onClick={() => void reload()}
            >
              {t('settings:customFields.dialog.reload')}
            </Button>
          )}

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
                {isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t('common:documentSave.saving')}
                  </>
                ) : (
                  t('common:actions.save')
                )}
              </Button>
              <DisabledReason id={CHOICE_REASON_ID} reason={choiceReason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
