import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DashboardWidgetNameField, DuplicateWidgetHint } from '@/features/dashboard-widgets/DashboardWidgetNameField'
import { DashboardWidgetSubmit } from '@/features/dashboard-widgets/DashboardWidgetSubmit'
import {
  describeWidgetFilters,
  hasIdenticalWidget,
  presentationFromForm,
  suggestedWidgetName,
} from '@/features/dashboard-widgets/widget-filter-name'
import { groupableFields } from '@/features/dashboard-widgets/widget-drilldown'
import { builtInWidgetTitle, resolveDashboardWidgetDisplayName } from '@/features/dashboard-widgets/widget-display-name'
import type {
  DashboardWidget,
  DashboardWidgetDisplayType,
  DashboardWidgetMetricCalculation,
  DashboardWidgetTableSource,
} from '@/features/dashboard-widgets/types'

export type DashboardWidgetFormValues = {
  name: string
  displayType: DashboardWidgetDisplayType
  groupByField?: string
  metricCalculation?: DashboardWidgetMetricCalculation
  metricField?: string
}

type DashboardWidgetDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: DashboardWidgetTableSource
  /** When set, the dialog edits this widget (prefilled); otherwise it creates a new one. */
  widget?: DashboardWidget
  /** Create mode: the list URL the widget will store; its filters and search go into the suggested name. */
  href?: string
  /** Create mode: widgets already on the dashboard, to warn about an identical one. */
  existingWidgets?: readonly DashboardWidget[]
  onSubmit: (values: DashboardWidgetFormValues) => void
  /** True while the server has not answered the submit yet. */
  pending?: boolean
}

type NameSuggestion = (type: DashboardWidgetDisplayType, calculation: DashboardWidgetMetricCalculation, groupField: string) => string

/** An edited widget keeps its name; a suggestion the user has typed over stays as typed. */
function renameUntouched(
  setName: React.Dispatch<React.SetStateAction<string>>,
  previous: NameSuggestion,
  next: NameSuggestion,
  selection: Parameters<NameSuggestion>,
  isEdit: boolean,
) {
  if (isEdit || previous === next) return
  setName((current) => (current === previous(...selection) ? next(...selection) : current))
}

export function DashboardWidgetDialog({ open, onOpenChange, source, widget, href, existingWidgets, onSubmit, pending = false }: DashboardWidgetDialogProps) {
  const { t } = useTranslation('common')
  const isEdit = Boolean(widget)

  const [name, setName] = React.useState('')
  const [displayType, setDisplayType] = React.useState<DashboardWidgetDisplayType>('list')
  const [groupByField, setGroupByField] = React.useState('')
  const [metricCalculation, setMetricCalculation] = React.useState<DashboardWidgetMetricCalculation>('count')
  const [metricField, setMetricField] = React.useState('')
  const [nameInvalid, setNameInvalid] = React.useState(false)
  const nameInputRef = React.useRef<HTMLInputElement>(null)

  const categoricalFields = React.useMemo(() => groupableFields(source), [source])
  const numericFields = React.useMemo(
    () => source.fields.filter((field) => field.type === 'number' || field.type === 'currency'),
    [source.fields],
  )

  const builtInNameFor = React.useCallback(
    (type: DashboardWidgetDisplayType, calculation: DashboardWidgetMetricCalculation, groupField: string) => {
      const title = builtInWidgetTitle(t, source, type, calculation, groupField)
      return suggestedWidgetName(type, t(source.labelKey), title, describeWidgetFilters(source, href, t))
    },
    [href, source, t],
  )

  const maybeAdoptBuiltInNameForSelection = React.useCallback(
    (
      previousType: DashboardWidgetDisplayType,
      previousCalculation: DashboardWidgetMetricCalculation,
      nextType: DashboardWidgetDisplayType,
      nextCalculation: DashboardWidgetMetricCalculation,
      previousGroup: string = groupByField,
      nextGroup: string = groupByField,
    ) => {
      setName((current) => {
        const previousDefault = builtInNameFor(previousType, previousCalculation, previousGroup)
        if (!current.trim() || current === previousDefault) {
          return builtInNameFor(nextType, nextCalculation, nextGroup)
        }
        return current
      })
    },
    [builtInNameFor, groupByField],
  )

  /** The name suggestion of the last pass while open; null while closed. */
  const suggestionRef = React.useRef<typeof builtInNameFor | null>(null)

  React.useEffect(() => {
    const previousSuggestion = suggestionRef.current
    suggestionRef.current = open ? builtInNameFor : null
    if (!open) return
    // The inputs are set once per opening. A later change of the list URL only renames an untouched suggestion.
    if (previousSuggestion) return renameUntouched(setName, previousSuggestion, builtInNameFor, [displayType, metricCalculation, groupByField], isEdit)
    setNameInvalid(false)
    if (widget) {
      setDisplayType(widget.displayType)
      setGroupByField(categoricalFields.find((field) => field.key === widget.groupByField)?.key ?? categoricalFields[0]?.key ?? '')
      setMetricCalculation(widget.metricCalculation ?? 'count')
      setMetricField(widget.metricField ?? numericFields[0]?.key ?? '')
      // Prefill what the card shows: built-in and legacy names are translated, so they stay recognisable as defaults.
      setName(resolveDashboardWidgetDisplayName(widget, source, t))
      return
    }
    setDisplayType('list')
    setGroupByField(categoricalFields[0]?.key ?? '')
    setMetricCalculation('count')
    setMetricField(numericFields[0]?.key ?? '')
    setName(builtInNameFor('list', 'count', ''))
  }, [open, widget, source, t, builtInNameFor, categoricalFields, numericFields, displayType, metricCalculation, groupByField, isEdit])

  const isDuplicate = hasIdenticalWidget(
    isEdit ? undefined : href,
    existingWidgets,
    source.sourceKey,
    presentationFromForm(displayType, groupByField, metricCalculation, metricField),
  )

  return (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t(isEdit ? 'dashboard.editWidgetTitle' : 'dashboard.addWidgetTitle')}</DialogTitle>
        <DialogDescription className="sr-only">{t(isEdit ? 'dashboard.editWidgetDescription' : 'dashboard.addWidgetDescription')}</DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <DashboardWidgetNameField
          value={name}
          invalid={nameInvalid}
          inputRef={nameInputRef}
          onChange={(value) => {
            setName(value)
            setNameInvalid(false)
          }}
        />

        <div className="space-y-2">
          <label htmlFor="dashboard-widget-display-type" className="text-sm font-medium">{t('dashboard.displayType')}</label>
          <Select
            value={displayType}
            onValueChange={(value) => {
              const nextType = value as DashboardWidgetDisplayType
              maybeAdoptBuiltInNameForSelection(displayType, metricCalculation, nextType, metricCalculation)
              setDisplayType(nextType)
            }}
          >
            <SelectTrigger id="dashboard-widget-display-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="list">{t('dashboard.displayList')}</SelectItem>
              <SelectItem value="donut">{t('dashboard.displayDonut')}</SelectItem>
              <SelectItem value="metric">{t('dashboard.displayMetric')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {displayType === 'donut' ? (
          <div className="space-y-2">
            <label htmlFor="dashboard-widget-group-by" className="text-sm font-medium">{t('dashboard.groupBy')}</label>
            <Select
              value={groupByField}
              onValueChange={(value) => {
                maybeAdoptBuiltInNameForSelection(displayType, metricCalculation, displayType, metricCalculation, groupByField, value)
                setGroupByField(value)
              }}
            >
              <SelectTrigger id="dashboard-widget-group-by">
                <SelectValue placeholder={t('dashboard.groupByPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {categoricalFields.map((field) => (
                  <SelectItem key={field.key} value={field.key}>
                    {t(field.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {displayType === 'metric' ? (
          <div className="space-y-3">
            <div className="space-y-2">
              <label htmlFor="dashboard-widget-calculation" className="text-sm font-medium">{t('dashboard.calculate')}</label>
              <Select
                value={metricCalculation}
                onValueChange={(value) => {
                  const nextCalculation = value as DashboardWidgetMetricCalculation
                  maybeAdoptBuiltInNameForSelection(displayType, metricCalculation, displayType, nextCalculation)
                  setMetricCalculation(nextCalculation)
                }}
              >
                <SelectTrigger id="dashboard-widget-calculation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="count">{t('dashboard.calculateCount')}</SelectItem>
                  <SelectItem value="sum">{t('dashboard.calculateSum')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {metricCalculation === 'sum' ? (
              <div className="space-y-2">
              <label htmlFor="dashboard-widget-metric-field" className="text-sm font-medium">{t('dashboard.sumColumn')}</label>
              <Select value={metricField} onValueChange={setMetricField}>
                <SelectTrigger id="dashboard-widget-metric-field">
                    <SelectValue placeholder={t('dashboard.sumColumnPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {numericFields.map((field) => (
                      <SelectItem key={field.key} value={field.key}>
                        {t(field.labelKey)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
        ) : null}

        <DuplicateWidgetHint visible={isDuplicate} />
      </div>

      <DialogFooter className="sm:items-start">
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('actions.cancel')}
        </Button>
        <DashboardWidgetSubmit widgetCount={isEdit ? 0 : (existingWidgets?.length ?? 0)} pending={pending}>
          {(blocked) => (
            <Button
              {...blocked}
              onClick={() => {
                const trimmedName = name.trim()
                if (!trimmedName) {
                  setNameInvalid(true)
                  nameInputRef.current?.focus()
                  return
                }
                if (displayType === 'donut' && !groupByField) {
                  toast.error(t('dashboard.groupByRequired'))
                  return
                }
                if (displayType === 'metric' && metricCalculation === 'sum' && !metricField) {
                  toast.error(t('dashboard.sumColumnRequired'))
                  return
                }

                onSubmit({
                  name: trimmedName,
                  displayType,
                  groupByField: displayType === 'donut' ? groupByField : undefined,
                  metricCalculation: displayType === 'metric' ? metricCalculation : undefined,
                  metricField: displayType === 'metric' && metricCalculation === 'sum' ? metricField : undefined,
                })
              }}
            >
              {t(isEdit ? 'dashboard.saveWidget' : 'dashboard.addToDashboard')}
            </Button>
          )}
        </DashboardWidgetSubmit>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  )
}
