import { format, isValid, parseISO } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { invoiceDateNote, type InvoiceDateField, type InvoiceDateNote } from '@/lib/invoice-date-plausibility'
import { dueBeforeInvoiceDate } from '@/lib/invoice-due-date'
import type { InvoiceDraftState } from './invoice-draft-context'
import { supplyDateRangeError } from './invoice-draft-supply-dates'

type Draft = Pick<InvoiceDraftState, 'editor' | 'autosave'>

/** What is said about one date. `refused`: the draft cannot be issued with it. */
export interface DraftDateMessage {
  text: string
  refused: boolean
}

const toIso = (date: Date | null) => (date ? format(date, 'yyyy-MM-dd') : '')
const fromIso = (iso: string) => {
  const parsed = iso ? parseISO(iso) : null
  return parsed && isValid(parsed) ? parsed : null
}

/** AUT-3328: what is refused or unusual about each typed date. */
export function useDraftDateMessages({ editor }: Pick<Draft, 'editor'>): Record<InvoiceDateField, DraftDateMessage | null> {
  const { t } = useTranslation('sales')
  const { dueDate, supplyDate, supplyDateTo } = editor
  const message = (note: InvoiceDateNote | null, error?: string | false): DraftDateMessage | null => {
    if (note === 'outOfRange' || (!error && note)) return { text: t(`invoices.draft.dateNotes.${note}`), refused: note === 'outOfRange' }
    return error ? { text: error, refused: true } : null
  }
  return {
    dueDate: message(invoiceDateNote('dueDate', dueDate), dueBeforeInvoiceDate(new Date(), dueDate) && t('invoices.draft.dueBeforeInvoiceDate')),
    supplyDate: message(invoiceDateNote('supplyDate', supplyDate)),
    supplyDateTo: message(invoiceDateNote('supplyDateTo', supplyDateTo), supplyDateRangeError(supplyDate, supplyDateTo) !== null && t('invoices.draft.supplyRangeInvalid')),
  }
}

/** One optional date of the draft with its message. A text that is no date shows its own reason. */
function DraftDateField({ id, label, value, onChange, hint, message, invalid, onInvalidChange }: {
  id: string
  label: string
  value: Date | null
  onChange: (date: Date | null) => void
  /** Explains what an empty field means. */
  hint?: { label: string; text: string }
  message: DraftDateMessage | null
  invalid?: boolean
  onInvalidChange: (invalid: boolean) => void
}) {
  const refused = Boolean(message?.refused)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex h-5 items-center gap-1">
        <Label htmlFor={id}>{label}</Label>
        {hint ? <InfoHint label={hint.label}>{hint.text}</InfoHint> : null}
      </div>
      <DateField
        id={id}
        // AUT-3328: a year like 2126 or 0026 reaches the draft, which names it as implausible.
        anyYear
        aria-invalid={refused || undefined}
        aria-describedby={message ? `${id}-message` : undefined}
        value={toIso(value)}
        onChange={(iso) => onChange(fromIso(iso))}
        onInvalidChange={onInvalidChange}
      />
      {message && !invalid ? (
        <p id={`${id}-message`} role={refused ? 'alert' : 'status'} className={refused ? 'text-xs text-destructive' : 'text-xs font-medium text-warning'}>
          {message.text}
        </p>
      ) : null}
    </div>
  )
}

/** Due date and supply period; the invoice date is set on issue. */
export function InvoiceDraftDateFields({ editor, autosave }: Draft) {
  const { t } = useTranslation('sales')
  const { invalid, report } = autosave.invalidDates
  const messages = useDraftDateMessages({ editor })
  const field = (name: InvoiceDateField) => ({ message: messages[name], invalid: invalid[name], onInvalidChange: report[name] })
  return (
    <>
      <DraftDateField
        id="invoice-draft-due-date"
        label={t('invoices.draft.dueDate')}
        hint={{ label: t('invoices.draft.dueDateHintLabel'), text: t('invoices.draft.dueDateHint') }}
        value={editor.dueDate}
        onChange={editor.setDueDate}
        {...field('dueDate')}
      />
      <DraftDateField id="invoice-draft-supply-date" label={t('invoices.draft.supplyDate')} value={editor.supplyDate} onChange={editor.setSupplyDate} {...field('supplyDate')} />
      <DraftDateField id="invoice-draft-supply-date-to" label={t('invoices.draft.supplyDateTo')} value={editor.supplyDateTo} onChange={editor.setSupplyDateTo} {...field('supplyDateTo')} />
    </>
  )
}
