import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  useCreateCustomFieldDefinition,
  useUpdateCustomFieldDefinition,
  type CustomFieldDefinition,
  type CustomFieldEntity,
  type CustomFieldType,
} from '@/api/custom-fields'
import { getErrorBody, getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { OptionRemovalQuestion } from './OptionRemovalQuestion'
import { useOptionRemoval } from './use-option-removal'

const FIELD_TYPES: readonly CustomFieldType[] = ['TEXT', 'NUMBER', 'DATE', 'SELECT', 'BOOLEAN']

const canSearchType = (type: CustomFieldType) => type === 'TEXT' || type === 'SELECT'

/** AUT-2191: only TEXT and SELECT values can be searched. */
const displayFlags = (type: CustomFieldType, searchable: boolean, showAsColumn: boolean) => ({
  searchable: canSearchType(type) && searchable,
  show_as_column: showAsColumn,
})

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
  const updateMutation = useUpdateCustomFieldDefinition()

  const [label, setLabel] = React.useState('')
  const [key, setKey] = React.useState('')
  const [type, setType] = React.useState<CustomFieldType>('TEXT')
  const [optionsText, setOptionsText] = React.useState('')
  const [purpose, setPurpose] = React.useState('')
  const [personalData, setPersonalData] = React.useState(true)
  const [searchable, setSearchable] = React.useState(false)
  const [showAsColumn, setShowAsColumn] = React.useState(false)
  const [needsArt9Confirm, setNeedsArt9Confirm] = React.useState(false)
  const [confirmNoArt9, setConfirmNoArt9] = React.useState(false)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  const removal = useOptionRemoval()
  const resetRemoval = removal.reset

  React.useEffect(() => {
    if (!open) return
    if (editing) {
      setLabel(editing.label)
      setKey(editing.key)
      setType(editing.type)
      setOptionsText((editing.options ?? []).join('\n'))
      setPurpose(editing.purpose)
      setPersonalData(editing.personal_data)
      setSearchable(editing.searchable)
      setShowAsColumn(editing.show_as_column)
    } else {
      setLabel('')
      setKey('')
      setType('TEXT')
      setOptionsText('')
      setPurpose('')
      setPersonalData(true)
      setSearchable(false)
      setShowAsColumn(false)
    }
    setNeedsArt9Confirm(false)
    setConfirmNoArt9(false)
    setErrorMessage(null)
    resetRemoval()
  }, [open, editing, resetRemoval])

  const effectiveType = editing ? editing.type : type
  const searchableAllowed = canSearchType(effectiveType)
  const isPending = createMutation.isPending || updateMutation.isPending || removal.checking

  const parseOptions = () =>
    optionsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)

  const removalQuestion = removal.questionFor(parseOptions())

  /** `null`: the admin still has to answer what happens to removed options that are in use. */
  const selectOptionsData = async (definition: CustomFieldDefinition) => {
    if (definition.type !== 'SELECT') return {}
    const options = parseOptions()
    const replacements = await removal.confirm(definition, options)
    if (replacements === null) return null
    return { options, ...(replacements.length > 0 ? { option_replacements: replacements } : {}) }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setErrorMessage(null)

    try {
      if (editing) {
        const selectData = await selectOptionsData(editing)
        if (selectData === null) return
        await updateMutation.mutateAsync({
          id: editing.id,
          data: {
            label: label.trim(),
            purpose: purpose.trim(),
            personal_data: personalData,
            ...displayFlags(effectiveType, searchable, showAsColumn),
            ...selectData,
            ...(confirmNoArt9 ? { confirmNoArt9: true } : {}),
          },
        })
        toast.success(t('settings:customFields.dialog.updated'))
      } else {
        await createMutation.mutateAsync({
          entity,
          label: label.trim(),
          ...(key.trim() ? { key: key.trim() } : {}),
          type,
          ...(type === 'SELECT' ? { options: parseOptions() } : {}),
          purpose: purpose.trim(),
          personal_data: personalData,
          ...displayFlags(effectiveType, searchable, showAsColumn),
          retention_class: 'PARENT_OBJECT',
          ...(confirmNoArt9 ? { confirmNoArt9: true } : {}),
        })
        toast.success(t('settings:customFields.dialog.created'))
      }
      onOpenChange(false)
    } catch (error: unknown) {
      const body = getErrorBody(error)
      if (body?.code === 'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED') {
        setNeedsArt9Confirm(true)
      }
      setErrorMessage(getErrorMessage(error, t('settings:customFields.saveFailed')))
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
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={60}
              placeholder={t('settings:customFields.dialog.labelPlaceholder')}
            />
          </div>

          {!editing && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="cf-key">{t('settings:customFields.dialog.key')}</Label>
                <Input
                  id="cf-key"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  maxLength={64}
                  placeholder={t('settings:customFields.dialog.keyPlaceholder')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cf-type">{t('settings:customFields.dialog.type')}</Label>
                <Select value={type} onValueChange={(v) => setType(v as CustomFieldType)}>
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
            </div>
          )}

          {type === 'SELECT' && (
            <div className="space-y-1.5">
              <Label htmlFor="cf-options">{t('settings:customFields.dialog.options')}</Label>
              <Textarea
                id="cf-options"
                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                rows={4}
                placeholder={t('settings:customFields.dialog.optionsPlaceholder')}
              />
              {removalQuestion && (
                <OptionRemovalQuestion
                  entity={entity}
                  used={removalQuestion}
                  options={parseOptions()}
                  targets={removal.targets}
                  onTarget={removal.setTarget}
                />
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cf-purpose">{t('settings:customFields.dialog.purpose')}</Label>
            <Textarea
              id="cf-purpose"
              className="flex min-h-[60px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder={t('settings:customFields.dialog.purposePlaceholder')}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="cf-personal-data"
                checked={personalData}
                onCheckedChange={(checked) => setPersonalData(checked === true)}
              />
              <Label htmlFor="cf-personal-data" className="font-normal">
                {t('settings:customFields.dialog.personalData')}
              </Label>
            </div>
            {!personalData && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-2.5 text-xs text-foreground">
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning mt-0.5" />
                <span>
                  {entity === 'VEHICLE'
                    ? t('settings:customFields.dialog.vehiclePersonalReviewHint')
                    : t('settings:customFields.dialog.customerPersonalReviewHint')}
                </span>
              </div>
            )}
          </div>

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
                  checked={searchable}
                  onCheckedChange={(checked) => setSearchable(checked === true)}
                />
                <Label htmlFor="cf-searchable" className="font-normal">
                  {t('settings:customFields.dialog.searchable')}
                </Label>
              </div>
            )}
            <div className="flex items-center gap-2 max-sm:min-h-11">
              <Checkbox
                id="cf-show-as-column"
                checked={showAsColumn}
                onCheckedChange={(checked) => setShowAsColumn(checked === true)}
              />
              <Label htmlFor="cf-show-as-column" className="font-normal">
                {t('settings:customFields.dialog.showAsColumn')}
              </Label>
            </div>
          </div>

          {needsArt9Confirm && (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-3">
              <Checkbox
                id="cf-art9-confirm"
                checked={confirmNoArt9}
                onCheckedChange={(checked) => setConfirmNoArt9(checked === true)}
              />
              <Label htmlFor="cf-art9-confirm" className="text-xs font-normal leading-snug">
                {t('settings:customFields.dialog.art9Confirm')}
              </Label>
            </div>
          )}

          {errorMessage && (
            <p className="text-sm text-destructive" role="alert">
              {errorMessage}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isPending ? t('common:documentSave.saving') : t('common:actions.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
