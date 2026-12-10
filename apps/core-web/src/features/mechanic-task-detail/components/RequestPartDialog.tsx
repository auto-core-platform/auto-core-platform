import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Minus, Plus } from 'lucide-react'
import { useMechanicPartSuggestions, type MechanicPartSuggestion } from '@/api/mechanic'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { MAX_PART_REQUEST_QTY, stepPartQuantity, type PartRequestFieldError, type PartRequestFieldErrors } from '../part-request'
import type { PartRequestForm } from '../types'

const SUGGESTION_DEBOUNCE_MS = 250

type RequestPartDialogProps = {
  open: boolean
  taskId: string
  partForm: PartRequestForm
  partFormErrors: PartRequestFieldErrors
  pending: boolean
  onOpenChange: (open: boolean) => void
  onFormChange: (updates: Partial<PartRequestForm>) => void
  onSubmit: () => void
}

function useDebouncedText(value: string): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), SUGGESTION_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [value])
  return debounced
}

function FieldError({ id, error }: { id: string; error?: PartRequestFieldError }) {
  const { t } = useTranslation('workshop')
  if (!error) return null
  return (
    <p id={id} role="alert" className="mt-1 text-sm text-destructive">
      {t(`mechanic.taskDetail.partRequest.validation.${error}`, { max: MAX_PART_REQUEST_QTY })}
    </p>
  )
}

function isNoMatch(
  selected: boolean,
  debouncedQuery: string,
  current: string,
  loaded: boolean,
  count: number,
): boolean {
  return !selected && debouncedQuery.trim().length >= 2 && debouncedQuery === current && loaded && count === 0
}

function PartSuggestionList({
  suggestions,
  onPick,
}: {
  suggestions: MechanicPartSuggestion[]
  onPick: (updates: Partial<PartRequestForm>) => void
}) {
  const { t } = useTranslation('workshop')
  if (suggestions.length === 0) return null
  return (
    <ul id="part-suggestions" role="listbox" className="mt-2 flex flex-col gap-1">
      {suggestions.map((item) => (
        <li key={item.sku} role="option" aria-selected={false}>
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left"
            onClick={() => onPick({ itemNo: item.sku, description: item.name })}
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{item.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {[item.sku, item.ean].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className={cn('shrink-0 text-xs font-medium', item.inStock ? 'text-success' : 'text-muted-foreground')}>
              {t(item.inStock ? 'mechanic.taskDetail.requestPart.inStock' : 'mechanic.taskDetail.requestPart.outOfStock')}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function QuantityField({
  qty,
  error,
  onChange,
}: {
  qty: string
  error?: PartRequestFieldError
  onChange: (qty: string) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div>
      <Label htmlFor="part-qty">
        {t('mechanic.taskDetail.requestPart.quantity')}
        <span aria-hidden="true" className="text-destructive"> *</span>
      </Label>
      <div className="mt-1 flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t('mechanic.taskDetail.requestPart.quantityDecrease')}
          onClick={() => onChange(stepPartQuantity(qty, -1))}
        >
          <Minus className="h-4 w-4" />
        </Button>
        <Input
          id="part-qty"
          type="number"
          min="0.01"
          max={MAX_PART_REQUEST_QTY}
          step="0.01"
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'part-qty-error' : undefined}
          value={qty}
          onChange={(event) => onChange(event.target.value)}
          className={cn('min-h-[44px] text-center', error && 'border-destructive')}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t('mechanic.taskDetail.requestPart.quantityIncrease')}
          onClick={() => onChange(stepPartQuantity(qty, 1))}
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <FieldError id="part-qty-error" error={error} />
    </div>
  )
}

function PartSearchField({
  open,
  taskId,
  partForm,
  error,
  onFormChange,
}: {
  open: boolean
  taskId: string
  partForm: PartRequestForm
  error?: PartRequestFieldError
  onFormChange: (updates: Partial<PartRequestForm>) => void
}) {
  const { t } = useTranslation('workshop')
  const selected = partForm.itemNo !== ''
  const debouncedQuery = useDebouncedText(open && !selected ? partForm.description : '')
  const suggestionsQuery = useMechanicPartSuggestions(taskId, debouncedQuery)
  const suggestions = selected ? [] : (suggestionsQuery.data ?? [])
  const showEmpty = isNoMatch(selected, debouncedQuery, partForm.description, suggestionsQuery.isSuccess, suggestions.length)

  return (
    <div>
      <Label htmlFor="part-search">
        {t('mechanic.taskDetail.requestPart.search')}
        <span aria-hidden="true" className="text-destructive"> *</span>
      </Label>
      <Input
        id="part-search"
        role="combobox"
        aria-expanded={suggestions.length > 0}
        aria-controls="part-suggestions"
        aria-autocomplete="list"
        aria-required="true"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'part-search-error' : undefined}
        autoComplete="off"
        value={partForm.description}
        onChange={(event) => onFormChange({ description: event.target.value, itemNo: '' })}
        placeholder={t('mechanic.taskDetail.requestPart.searchPlaceholder')}
        className={cn('mt-1 min-h-[44px]', error && 'border-destructive')}
      />
      <FieldError id="part-search-error" error={error} />
      {selected && (
        <p className="mt-1 text-sm text-muted-foreground">
          {t('mechanic.taskDetail.requestPart.partNo', { itemNo: partForm.itemNo })}
        </p>
      )}
      <PartSuggestionList suggestions={suggestions} onPick={onFormChange} />
      {showEmpty && (
        <p className="mt-2 text-sm text-muted-foreground">{t('mechanic.taskDetail.requestPart.noMatch')}</p>
      )}
    </div>
  )
}

export function RequestPartDialog({
  open,
  taskId,
  partForm,
  partFormErrors,
  pending,
  onOpenChange,
  onFormChange,
  onSubmit,
}: RequestPartDialogProps) {
  const { t } = useTranslation('workshop')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('mechanic.taskDetail.requestPart.title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4 pt-2">
          <PartSearchField
            open={open}
            taskId={taskId}
            partForm={partForm}
            error={partFormErrors.description}
            onFormChange={onFormChange}
          />
          <QuantityField qty={partForm.qty} error={partFormErrors.qty} onChange={(qty) => onFormChange({ qty })} />
          <p className="text-xs text-muted-foreground">
            <span aria-hidden="true" className="text-destructive">* </span>
            {t('mechanic.taskDetail.requestPart.requiredLegend')}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button className="min-h-11" onClick={onSubmit} disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
              {t('mechanic.taskDetail.requestPart.submit')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
