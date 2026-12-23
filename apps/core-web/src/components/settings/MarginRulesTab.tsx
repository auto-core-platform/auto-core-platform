import * as React from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { AlertCircle, Loader2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type {
  CreateMarginRulePayload,
  MarginRoundingStrategy,
  MarginRule,
  UpdateMarginRulePayload,
} from '@/api/types'
import {
  useCreateMarginRule,
  useDeleteMarginRule,
  useMarginRules,
  usePriceJumpThreshold,
  useUpdateMarginRule,
  useUpdatePriceJumpThreshold,
} from '@/api/margin-rules'
import { useBrands } from '@/api/brands'
import { useRevenueGroups } from '@/api/useFinance'
import { selectableRevenueGroups } from './selectable-revenue-groups'
import { MarginRuleList } from '@/components/settings/MarginRuleList'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { IntegerInput } from '@/components/ui/integer-input'
import { MoneyInput } from '@/components/ui/money-input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { amountToText } from '@/lib/amount-input'
import { readInteger } from '@/lib/euro-input'
import { formatCurrency } from '@/lib/format'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { MarginRulePreviewCard } from '@/components/settings/MarginRulePreviewCard'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import {
  findDuplicatePriorities,
  findShadowedRules,
  isEmptyCostRange,
  nextFreePriority,
  isPriorityTaken,
} from '@/components/settings/margin-rule-conflicts'
import { readCostRange } from '@/components/settings/margin-rule-costs'

const ROUNDING_STRATEGIES: readonly MarginRoundingStrategy[] = [
  'NONE',
  'ROUND_90',
  'ROUND_99',
  'WHOLE_EURO',
]

interface RuleFormData {
  name: string
  priority: string
  brand_id: number | null
  revenue_group_id: number | null
  cost_min: string
  cost_max: string
  markup_percent: number | null
  use_supplier_rrp: boolean
  rounding: MarginRoundingStrategy
  is_active: boolean
}

const DEFAULT_FORM_DATA: RuleFormData = {
  name: '',
  priority: '0',
  brand_id: null,
  revenue_group_id: null,
  cost_min: '',
  cost_max: '',
  markup_percent: null,
  use_supplier_rrp: false,
  rounding: 'NONE',
  is_active: true,
}

/** Loading and empty text of the rules card: a block of its own, so it is not centred inside the wide table (off screen on a phone). */
function MarginRulesPlaceholder({ loading, onCreate }: { loading: boolean; onCreate: () => void }) {
  const { t } = useTranslation('settings')
  if (loading) return <SettingsTabLoadingState className="px-4" label={t('marginRules.loading')} />
  return (
    <Empty className="p-6 md:p-6">
      <EmptyDescription>{t('marginRules.empty')}</EmptyDescription>
      <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={onCreate}>
        <Plus className="mr-2 h-4 w-4" />
        {t('marginRules.createButton')}
      </Button>
    </Empty>
  )
}

function EvaluationRuleInfo() {
  const { t } = useTranslation('settings')
  return (
    <InfoHint label={t('marginRules.activeRules.infoAria')}>
      <span className="block">{t('marginRules.activeRules.description')}</span>
      <span className="mt-2 block" data-testid="margin-rules-applies-to">
        {t('marginRules.activeRules.appliesTo')}
      </span>
    </InfoHint>
  )
}

const describedBy = (show: boolean, id: string) => (show ? id : undefined)

function PriorityFieldError({ show, priority }: { show: boolean; priority: number }) {
  const { t } = useTranslation(['settings', 'common'])
  if (!show) return null
  return (
    <p id="rule-priority-error" role="alert" className="text-sm text-destructive">
      {Number.isNaN(priority)
        ? t('common:inputErrors.integer')
        : t('marginRules.form.priorityTaken', { priority })}
    </p>
  )
}

export function MarginRulesTab() {
  const { t } = useTranslation(['settings', 'common'])
  const { data: rules = [], isLoading: isLoadingRules } = useMarginRules()
  const { data: thresholdData } = usePriceJumpThreshold()
  const { data: brands = [] } = useBrands()
  const { data: revenueGroups = [] } = useRevenueGroups()

  const createRule = useCreateMarginRule()
  const updateRule = useUpdateMarginRule()
  const deleteRule = useDeleteMarginRule()
  const updateThreshold = useUpdatePriceJumpThreshold()

  const [thresholdInput, setThresholdInput] = React.useState<number>(20)
  const [prioritySortOrder, setPrioritySortOrder] = React.useState<'asc' | 'desc'>('asc')
  const togglePrioritySort = () => setPrioritySortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editingRule, setEditingRule] = React.useState<MarginRule | null>(null)
  const [formData, setFormData] = React.useState<RuleFormData>(DEFAULT_FORM_DATA)
  const [deleteCandidate, setDeleteCandidate] = React.useState<MarginRule | null>(null)
  const [markupError, setMarkupError] = React.useState(false)
  const [priorityError, setPriorityError] = React.useState(false)
  const [submitted, setSubmitted] = React.useState(false)
  const [zeroMarkupConfirmOpen, setZeroMarkupConfirmOpen] = React.useState(false)

  const sortedRules = React.useMemo(() => {
    return [...rules].sort((a, b) =>
      prioritySortOrder === 'asc' ? a.priority - b.priority : b.priority - a.priority,
    )
  }, [rules, prioritySortOrder])

  const shadowedRules = React.useMemo(() => findShadowedRules(rules), [rules])
  const duplicatePriorities = React.useMemo(() => findDuplicatePriorities(rules), [rules])

  React.useEffect(() => {
    if (thresholdData?.price_jump_threshold_percent != null) {
      setThresholdInput(thresholdData.price_jump_threshold_percent)
    } else if (thresholdData?.threshold_percent != null) {
      setThresholdInput(thresholdData.threshold_percent)
    }
  }, [thresholdData])

  const openCreateDialog = () => {
    setEditingRule(null)
    setFormData({ ...DEFAULT_FORM_DATA, priority: String(nextFreePriority(rules)) })
    setMarkupError(false)
    setPriorityError(false)
    setSubmitted(false)
    setDialogOpen(true)
  }

  const openEditDialog = (rule: MarginRule) => {
    setEditingRule(rule)
    setFormData({
      name: rule.name,
      priority: String(rule.priority),
      brand_id: rule.brand_id ?? null,
      revenue_group_id: rule.revenue_group_id ?? null,
      cost_min: amountToText(rule.cost_min),
      cost_max: amountToText(rule.cost_max),
      markup_percent: rule.markup_percent != null ? Number(rule.markup_percent) : null,
      use_supplier_rrp: rule.use_supplier_rrp,
      rounding: rule.rounding,
      is_active: rule.is_active,
    })
    setMarkupError(false)
    setPriorityError(false)
    setSubmitted(false)
    setDialogOpen(true)
  }

  const handleSaveThreshold = async () => {
    try {
      await updateThreshold.mutateAsync({
        threshold_percent: thresholdInput,
      })
      toast.success(t('marginRules.priceJump.toastUpdated'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('marginRules.priceJump.toastSaveFailed')))
    }
  }

  const handleSubmitRule = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!formData.name.trim()) {
      toast.error(t('marginRules.toast.nameRequired'))
      return
    }

    setSubmitted(true)
    const priority = readInteger(formData.priority)
    if (Number.isNaN(priority)) {
      setPriorityError(true)
      return
    }

    const costs = readCostRange(formData.cost_min, formData.cost_max)
    if (!costs) return

    if (isEmptyCostRange(costs.cost_min, costs.cost_max)) {
      toast.error(t('marginRules.toast.costRangeInvalid'))
      return
    }

    if (isPriorityTaken(rules, priority, editingRule)) {
      setPriorityError(true)
      return
    }

    if (formData.markup_percent != null && formData.markup_percent < 0) {
      toast.error(t('marginRules.toast.markupNegative'))
      return
    }

    if (formData.markup_percent == null && !formData.use_supplier_rrp) {
      setMarkupError(true)
      return
    }
    setMarkupError(false)

    if (formData.markup_percent === 0) {
      setZeroMarkupConfirmOpen(true)
      return
    }

    await saveRule()
  }

  const saveRule = async () => {
    const costs = readCostRange(formData.cost_min, formData.cost_max)
    if (!costs) return
    try {
      if (editingRule) {
        const payload: UpdateMarginRulePayload = {
          name: formData.name.trim(),
          priority: readInteger(formData.priority),
          brand_id: formData.brand_id,
          revenue_group_id: formData.revenue_group_id,
          ...costs,
          markup_percent: formData.markup_percent,
          use_supplier_rrp: formData.use_supplier_rrp,
          rounding: formData.rounding,
          is_active: formData.is_active,
        }
        await updateRule.mutateAsync({ id: editingRule.id, data: payload })
        toast.success(t('marginRules.toast.updated'))
      } else {
        const payload: CreateMarginRulePayload = {
          name: formData.name.trim(),
          priority: readInteger(formData.priority),
          brand_id: formData.brand_id,
          revenue_group_id: formData.revenue_group_id,
          ...costs,
          markup_percent: formData.markup_percent,
          use_supplier_rrp: formData.use_supplier_rrp,
          rounding: formData.rounding,
          is_active: formData.is_active,
        }
        await createRule.mutateAsync(payload)
        toast.success(t('marginRules.toast.created'))
      }
      setDialogOpen(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('marginRules.toast.saveFailed')))
    }
  }

  const handleDeleteRule = async () => {
    if (!deleteCandidate) return
    try {
      await deleteRule.mutateAsync(deleteCandidate.id)
      toast.success(t('marginRules.toast.deleted'))
      setDeleteCandidate(null)
    } catch (error) {
      toast.error(getErrorMessage(error, t('marginRules.toast.deleteFailed')))
    }
  }

  const formatCostRange = (min: number | null | undefined, max: number | null | undefined) => {
    const numMin = min != null ? Number(min) : null
    const numMax = max != null ? Number(max) : null

    if (numMin != null && numMax != null) {
      return t('marginRules.costRange.between', {
        min: formatCurrency(numMin),
        max: formatCurrency(numMax),
      })
    }
    if (numMin != null) {
      return t('marginRules.costRange.from', { amount: formatCurrency(numMin) })
    }
    if (numMax != null) {
      return t('marginRules.costRange.to', { amount: formatCurrency(numMax) })
    }
    return t('marginRules.costRange.all')
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button onClick={openCreateDialog} className="self-start sm:self-auto">
          <Plus className="mr-2 h-4 w-4" />
          {t('marginRules.createButton')}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-1.5">
            <CardTitle className="text-base font-medium">{t('marginRules.priceJump.title')}</CardTitle>
            <InfoHint label={t('marginRules.priceJump.infoAria')}>
              <span data-testid="price-jump-description">{t('marginRules.priceJump.infoText')}</span>
            </InfoHint>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end max-w-md">
            <div className="space-y-2 flex-1">
              <Label htmlFor="price-jump-threshold">{t('marginRules.priceJump.label')}</Label>
              <Input
                id="price-jump-threshold"
                type="number"
                min={0}
                max={1000}
                value={thresholdInput}
                onChange={(e) => setThresholdInput(Number(e.target.value) || 0)}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={updateThreshold.isPending}
              onClick={handleSaveThreshold}
            >
              {updateThreshold.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {t('marginRules.priceJump.save')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-1.5">
            <CardTitle className="text-base font-medium">{t('marginRules.activeRules.title')}</CardTitle>
            <EvaluationRuleInfo />
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoadingRules || sortedRules.length === 0 ? (
            <MarginRulesPlaceholder loading={isLoadingRules} onCreate={openCreateDialog} />
          ) : (
            <MarginRuleList
              rules={sortedRules}
              shadowedRules={shadowedRules}
              duplicatePriorities={duplicatePriorities}
              costRangeLabel={formatCostRange}
              prioritySortOrder={prioritySortOrder}
              onToggleSort={togglePrioritySort}
              onEdit={openEditDialog}
              onDelete={setDeleteCandidate}
            />
          )}
        </CardContent>
      </Card>

      <MarginRulePreviewCard brands={brands} revenueGroups={revenueGroups} />

      {/* Add / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingRule ? t('marginRules.dialog.editTitle') : t('marginRules.dialog.createTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('marginRules.dialog.description')}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitRule} noValidate className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="rule-name">{t('marginRules.form.name')}</Label>
              <Input
                id="rule-name"
                value={formData.name}
                onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                placeholder={t('marginRules.form.namePlaceholder')}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rule-priority">{t('marginRules.form.priority')}</Label>
                <IntegerInput
                  id="rule-priority"
                  value={formData.priority}
                  onValueChange={(priority, edited) => {
                    if (edited) setPriorityError(false)
                    setFormData((prev) => ({ ...prev, priority }))
                  }}
                  aria-invalid={priorityError}
                  aria-describedby={describedBy(priorityError, 'rule-priority-error')}
                />
                <PriorityFieldError show={priorityError} priority={readInteger(formData.priority)} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="rule-markup">{t('marginRules.form.markup')}</Label>
                <Input
                  id="rule-markup"
                  type="number"
                  step="0.1"
                  min="0"
                  value={formData.markup_percent ?? ''}
                  onChange={(e) => {
                    setMarkupError(false)
                    setFormData((prev) => ({
                      ...prev,
                      markup_percent: e.target.value === '' ? null : Number(e.target.value),
                    }))
                  }}
                  placeholder={t('marginRules.form.markupPlaceholder')}
                  aria-invalid={markupError}
                  aria-describedby={markupError ? 'rule-markup-error' : undefined}
                />
                {markupError ? (
                  <p id="rule-markup-error" role="alert" className="text-sm text-destructive">
                    {t('marginRules.form.markupRequired')}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rule-brand">{t('marginRules.form.brand')}</Label>
                <Select
                  value={formData.brand_id ? String(formData.brand_id) : '__none__'}
                  onValueChange={(val) =>
                    setFormData((prev) => ({
                      ...prev,
                      brand_id: val === '__none__' ? null : Number(val),
                    }))
                  }
                >
                  <SelectTrigger id="rule-brand">
                    <SelectValue placeholder={t('marginRules.form.allBrands')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">{t('marginRules.form.allBrands')}</SelectItem>
                    {brands.map((b) => (
                      <SelectItem key={b.id} value={String(b.id)}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="rule-revenue-group">{t('marginRules.form.revenueGroup')}</Label>
                <Select
                  value={
                    formData.revenue_group_id ? String(formData.revenue_group_id) : '__none__'
                  }
                  onValueChange={(val) =>
                    setFormData((prev) => ({
                      ...prev,
                      revenue_group_id: val === '__none__' ? null : Number(val),
                    }))
                  }
                >
                  <SelectTrigger id="rule-revenue-group">
                    <SelectValue placeholder={t('marginRules.form.allRevenueGroups')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">{t('marginRules.form.allRevenueGroups')}</SelectItem>
                    {selectableRevenueGroups(revenueGroups, formData.revenue_group_id).map((rg) => (
                      <SelectItem key={rg.id} value={String(rg.id)}>
                        {rg.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="rule-cost-min">{t('marginRules.form.costMin')}</Label>
                <MoneyInput
                  id="rule-cost-min"
                  value={formData.cost_min}
                  onValueChange={(cost_min) => setFormData((prev) => ({ ...prev, cost_min }))}
                  showError={submitted}
                  placeholder="0,00"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="rule-cost-max">{t('marginRules.form.costMax')}</Label>
                <MoneyInput
                  id="rule-cost-max"
                  value={formData.cost_max}
                  onValueChange={(cost_max) => setFormData((prev) => ({ ...prev, cost_max }))}
                  showError={submitted}
                  placeholder="100,00"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="rule-rounding">{t('marginRules.form.rounding')}</Label>
              <Select
                value={formData.rounding}
                onValueChange={(val) =>
                  setFormData((prev) => ({
                    ...prev,
                    rounding: val as MarginRoundingStrategy,
                  }))
                }
              >
                <SelectTrigger id="rule-rounding">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROUNDING_STRATEGIES.map((strategy) => (
                    <SelectItem key={strategy} value={strategy}>
                      {t(`marginRules.rounding.${strategy}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-3 pt-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="rule-use-rrp"
                  checked={formData.use_supplier_rrp}
                  onCheckedChange={(checked) => {
                    setMarkupError(false)
                    setFormData((prev) => ({ ...prev, use_supplier_rrp: checked === true }))
                  }}
                />
                <Label htmlFor="rule-use-rrp" className="font-normal cursor-pointer">
                  {t('marginRules.form.useSupplierRrp')}
                </Label>
              </div>

              <div className="flex items-center gap-2">
                <Checkbox
                  id="rule-active"
                  checked={formData.is_active}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({ ...prev, is_active: checked === true }))
                  }
                />
                <Label htmlFor="rule-active" className="font-normal cursor-pointer">
                  {t('marginRules.form.active')}
                </Label>
              </div>
            </div>

            <DialogFooter className="pt-4">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="submit"
                disabled={createRule.isPending || updateRule.isPending}
              >
                {createRule.isPending || updateRule.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                {editingRule ? t('marginRules.form.saveChanges') : t('marginRules.form.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={zeroMarkupConfirmOpen} onOpenChange={setZeroMarkupConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('marginRules.zeroMarkup.title')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setZeroMarkupConfirmOpen(false)
                void saveRule()
              }}
            >
              {t('marginRules.zeroMarkup.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Rule Confirmation */}
      <AlertDialog
        open={Boolean(deleteCandidate)}
        onOpenChange={(open) => !open && setDeleteCandidate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-destructive" />
              {t('marginRules.delete.title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('marginRules.delete.description', { name: deleteCandidate?.name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              disabled={deleteRule.isPending}
              onClick={(e) => {
                e.preventDefault()
                void handleDeleteRule()
              }}
            >
              {deleteRule.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {t('marginRules.delete.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
