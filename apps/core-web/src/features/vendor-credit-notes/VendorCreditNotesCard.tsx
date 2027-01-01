import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { downloadVendorCreditDocument, useVendorCreditNotes, type VendorCreditNote } from '@/api/vendor-credit-notes'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions, usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useCostTypeLabels } from '@/features/purchase-bills/cost-type'
import { createCreditCostTypeListAction, createVendorCreditNoteActions } from '@/features/actions/vendor-credit-note-actions'
import { parseLocalDate } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { VendorCreditCostTypeDialog } from './VendorCreditCostTypeDialog'
import { VendorCreditNoteDialog } from './VendorCreditNoteDialog'

type CreditRowProps = { note: VendorCreditNote; showVendor: boolean; onEditCostType: (note: VendorCreditNote) => void }

function CreditRow({ note, showVendor, onEditCostType }: CreditRowProps) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const costTypeLabels = useCostTypeLabels()
    const { costType } = useMemo(() => createVendorCreditNoteActions(t), [t])
    const date = parseLocalDate(note.credit_date)
    const open = () => {
        downloadVendorCreditDocument(note).catch((error: unknown) =>
            toast.error(getErrorMessage(error, t('vendorCredit.documentFailed'))),
        )
    }
    return (
        <li className="flex flex-wrap items-center justify-between gap-2 py-3" data-testid={`vendor-credit-${note.id}`}>
            <div className="min-w-0">
                <p className="break-words font-medium">
                    {note.credit_number}
                    {showVendor && ` · ${note.vendor_name}`}
                </p>
                <p className="text-sm text-muted-foreground">
                    {date ? formatDate(date) : ''} · {formatCurrency(Number(note.total_amount))}
                    {note.purchase_invoice_number && ` · ${t('vendorCredit.forBill', { number: note.purchase_invoice_number })}`}
                </p>
                {note.cost_type && <p className="text-sm text-muted-foreground">{costTypeLabels[note.cost_type]}</p>}
                <p className="text-sm font-medium" data-testid="vendor-credit-remaining">
                    {t('vendorCredit.remaining', { amount: formatCurrency(Number(note.remaining_amount)) })}
                </p>
            </div>
            <div className="flex flex-wrap gap-2">
                <RegistryActionButton action={costType} record={note} runContext={{ open: () => onEditCostType(note) }} access={access} size="sm" variant="outline" showIcon={false} className="min-h-11" />
                <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={open}>
                    {t('vendorCredit.document')}
                </Button>
            </div>
        </li>
    )
}

const NO_RECORD = {}

/** Offers "Kostenart ändern" of the listed credits in Cmd+K; it opens the same dialog as the row button. */
function useCostTypeEditor(notes: VendorCreditNote[]) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const [editing, setEditing] = useState<VendorCreditNote | null>(null)
    const definitions = useMemo(() => [createCreditCostTypeListAction(t, notes)], [t, notes])
    const context = useMemo(() => ({ edit: setEditing }), [])
    usePublishPageActions(definitions, NO_RECORD, context, access)
    return { editing, setEditing }
}

type CreditListProps = {
    notes: VendorCreditNote[]
    showVendor: boolean
    query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown }
}

function CreditList({ notes, showVendor, query }: CreditListProps) {
    const { t } = useTranslation('finance')
    const { editing, setEditing } = useCostTypeEditor(notes)
    return (
        <>
            <ul className="divide-y">
                {notes.map((note) => (
                    <CreditRow key={note.id} note={note} showVendor={showVendor} onEditCostType={setEditing} />
                ))}
            </ul>
            {query.hasNextPage && (
                <Button type="button" variant="outline" size="sm" className="mt-2 min-h-11" data-action-exempt="ui-state" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                    {t('vendorCredit.showMore')}
                </Button>
            )}
            {editing && <VendorCreditCostTypeDialog note={editing} onClose={() => setEditing(null)} />}
        </>
    )
}

/** Open supplier credit below the open bills of the payables page; nothing renders without credit. */
export function PayablesCreditNotes({ vendorId }: { vendorId: string | undefined }) {
    const { t } = useTranslation('finance')
    const query = useVendorCreditNotes({ vendorId, openOnly: true })
    const { data, error } = query
    if (error) return <p role="alert" className="text-sm text-destructive">{getErrorMessage(error)}</p>
    if (!data || data.notes.length === 0) return null
    return (
        <section className="rounded-lg border p-4" aria-labelledby="payables-credit-heading" data-testid="payables-credit">
            <h2 id="payables-credit-heading" className="text-lg font-semibold">
                {t('vendorCredit.payablesTitle', { amount: formatCurrency(data.openTotal) })}
            </h2>
            <CreditList notes={data.notes} showVendor query={query} />
        </section>
    )
}

/** All credit notes of one supplier, with "Gutschrift erfassen" (page button and Cmd+K). */
export function VendorCreditNotesCard({ vendorId, vendorName }: { vendorId: string; vendorName: string }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const [recording, setRecording] = useState(false)
    const query = useVendorCreditNotes({ vendorId })
    const { data, error } = query
    const actions = useMemo(() => createVendorCreditNoteActions(t), [t])
    const definitions = useMemo(() => [actions.record], [actions])
    const record = useMemo(() => ({ id: vendorId }), [vendorId])
    const context = useMemo(() => ({ open: () => setRecording(true) }), [])
    usePublishCurrentRecordActions('vendor', record, definitions, context, access, vendorName)

    return (
        <section className="rounded-lg border p-4" aria-labelledby="vendor-credit-heading" data-testid="vendor-credit-notes">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="vendor-credit-heading" className="text-sm font-medium text-muted-foreground">
                    {t('vendorCredit.title')}
                </h2>
                <RegistryActionButton action={actions.record} record={record} runContext={context} access={access} size="sm" showIcon={false} className="min-h-11" />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{getErrorMessage(error)}</p>}
            {data?.notes.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{t('vendorCredit.empty')}</p>}
            {data && <CreditList notes={data.notes} showVendor={false} query={query} />}
            {recording && <VendorCreditNoteDialog vendorId={vendorId} onClose={() => setRecording(false)} />}
        </section>
    )
}
