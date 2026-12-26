import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { withOemDraft, type EanConflict, type ItemNumbersValue } from './item-numbers'
import { preventEnterSubmit } from './prevent-enter-submit'
import { SuccessorPicker } from './SuccessorPicker'

type Change = (patch: Partial<ItemNumbersValue>) => void

function EanField({ id, value, conflict, onChange, onOpenConflict }: { id: string; value: string; conflict: EanConflict | null; onChange: Change; onOpenConflict: () => void }) {
  const { t } = useTranslation('inventory')
  // The hint belongs to the refused number; a new entry clears it.
  const shown = conflict && conflict.ean === value.trim() ? conflict : null
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('itemNumbers.ean')}</Label>
      <Input
        id={id}
        value={value}
        maxLength={64}
        autoComplete="off"
        onChange={(event) => onChange({ ean: event.target.value })}
        onKeyDown={preventEnterSubmit}
        {...(shown ? { 'aria-invalid': true, 'aria-describedby': `${id}-exists` } : {})}
      />
      {shown ? (
        <p id={`${id}-exists`} role="alert" className="break-words text-sm text-destructive">
          {t('itemNumbers.eanExists', { sku: shown.sku })}{' '}
          <Link
            className="inline-flex min-h-11 items-center font-medium underline"
            to={`/inventory/${encodeURIComponent(shown.itemId)}/ledger?sku=${encodeURIComponent(shown.sku)}`}
            onClick={onOpenConflict}
          >
            {t('itemNumbers.openItem')}
          </Link>
        </p>
      ) : null}
    </div>
  )
}

function OemNumbersField({ id, value, onChange }: { id: string; value: ItemNumbersValue; onChange: Change }) {
  const { t } = useTranslation('inventory')
  const add = () => onChange({ oemNumbers: withOemDraft(value), oemDraft: '' })
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('itemNumbers.oem')}</Label>
      <div className="flex min-w-0 gap-2">
        <Input
          id={id}
          value={value.oemDraft}
          maxLength={64}
          autoComplete="off"
          onChange={(event) => onChange({ oemDraft: event.target.value })}
          onKeyDown={(event) => {
            preventEnterSubmit(event)
            if (event.key === 'Enter') add()
          }}
        />
        <Button type="button" variant="outline" className="min-h-11 min-w-11" aria-label={t('itemNumbers.addOem')} data-action-exempt="ui-state" onClick={add}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      {value.oemNumbers.length ? (
        <ul className="flex min-w-0 flex-wrap gap-2">
          {value.oemNumbers.map((number) => (
            <li key={number} className="flex min-w-0 items-center rounded-md border pl-3">
              <span className="min-w-0 break-all text-sm">{number}</span>
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 min-w-11"
                aria-label={t('itemNumbers.removeOem', { number })}
                data-action-exempt="ui-state"
                onClick={() => onChange({ oemNumbers: value.oemNumbers.filter((entry) => entry !== number) })}
              >
                <X className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** "Weitere Nummern" of the create and edit dialog: EAN, OE numbers and the successor article. */
export function ItemNumbersFields({
  idPrefix,
  value,
  onChange,
  eanConflict,
  onOpenConflict,
  itemId,
}: {
  idPrefix: string
  value: ItemNumbersValue
  onChange: Change
  eanConflict: EanConflict | null
  /** Closes the dialog before the link leads to the article holding the EAN. */
  onOpenConflict: () => void
  /** The edited article, which cannot be its own successor. */
  itemId?: string
}) {
  const { t } = useTranslation('inventory')
  return (
    <fieldset className="grid min-w-0 gap-4">
      <legend className="mb-2 text-sm font-medium">{t('itemNumbers.heading')}</legend>
      <EanField id={`${idPrefix}-ean`} value={value.ean} conflict={eanConflict} onChange={onChange} onOpenConflict={onOpenConflict} />
      <OemNumbersField id={`${idPrefix}-oem`} value={value} onChange={onChange} />
      <SuccessorPicker id={`${idPrefix}-successor`} value={value.successor} onChange={(successor) => onChange({ successor })} excludeItemId={itemId} />
    </fieldset>
  )
}
