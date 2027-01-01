import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'

import { invoiceDetailQueryOptions, useUpdateInvoice, type CreateInvoicePayload } from '@/api/sales'
import type { Invoice } from '@/api/types'
import { InteractionErrorMarker } from '@/components/data-table/data-table-states'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { PageCard } from '@/components/page/PageCard'
import { FieldSaveFailures, useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { isInvoiceUpdateOptimisticEligible } from '@/features/interaction/invoice-update-eligibility'
import { getErrorStatus } from '@/lib/error-utils'

/** Customer-visible remark limit, mirrors the API (AUT-2541). */
export const INVOICE_CUSTOMER_NOTE_MAX_LENGTH = 500

function noteCopy(t: TFunction<'sales'>, isCustomer: boolean) {
  return isCustomer
    ? {
        label: t('invoices.draft.customerNote'),
        empty: t('invoices.draft.customerNoteEmpty'),
        aria: t('invoices.draft.customerNoteAria'),
        saved: t('invoices.draft.customerNoteSaved'),
        failed: t('invoices.draft.customerNoteFailed'),
      }
    : {
        label: t('invoices.draft.internalNotes'),
        empty: t('invoices.draft.internalNotesEmpty'),
        aria: t('invoices.draft.internalNotesAria'),
        saved: t('invoices.draft.internalNotesSaved'),
        failed: t('invoices.draft.internalNotesFailed'),
      }
}

type Props = {
  invoiceId: string
  note: string
  buildPayload: () => CreateInvoicePayload | null
  /** 'customer' edits `notes` (printed on the PDF); default edits the internal note. */
  kind?: 'internal' | 'customer'
  /** Customer kind: keeps later autosave payloads on the saved remark. */
  draftNotesRef?: { current: string | undefined }
  /** A note save sends the whole draft, so an unsaved autosave change is stored with it. */
  coverUnsaved?: () => (saved?: Invoice) => void
  /** Without edit permission the note is only shown, and an empty one says so. */
  readOnly?: boolean
}

/** Note of a draft. Eligible on its own; a 409 shows the server note and does not replay the write. */
export function InvoiceInternalNote({ invoiceId, note, buildPayload, kind = 'internal', draftNotesRef, coverUnsaved, readOnly = false }: Props) {
  const isCustomer = kind === 'customer'
  const { t } = useTranslation('sales')
  const copy = noteCopy(t, isCustomer)
  const changedField = isCustomer ? 'notes' : 'internalNotes'
  const queryClient = useQueryClient()
  const updateInvoice = useUpdateInvoice()
  const [conflictNote, setConflictNote] = useState<string | null>(null)

  const fieldSave = useOptimisticFieldSave<string, string>({
    save: async (_field, value) => {
      const payload = buildPayload()
      if (!payload) throw new Error('incomplete invoice draft')
      const variables = {
        id: invoiceId,
        payload: { ...payload, [changedField]: value },
        changedFields: [changedField] as const,
      }
      const markCovered = coverUnsaved?.()
      try {
        const saved = await updateInvoice.mutateAsync(variables)
        markCovered?.(saved)
        return saved
      } catch (error) {
        if (getErrorStatus(error) !== 409) throw error
        const current = await queryClient.fetchQuery({ ...invoiceDetailQueryOptions(invoiceId), staleTime: 0 })
        setConflictNote((isCustomer ? current.notes : current.internal_notes) ?? '')
        return 'conflict'
      }
    },
    isOptimistic: () => isInvoiceUpdateOptimisticEligible({ changedFields: [changedField] }),
    successMessage: copy.saved,
    onSaved: (result) => {
      if (result === 'conflict') return
      setConflictNote(null)
      toast.success(copy.saved)
    },
    failureMessage: copy.failed,
  })

  return (
    <PageCard title={copy.label}>
      <InlineEdit
        value={note}
        onSave={(value) => {
          if (isCustomer && draftNotesRef) draftNotesRef.current = value
          return fieldSave.saveField(changedField, value)
        }}
        emptyText={readOnly ? t('shared.emDash') : copy.empty}
        readOnly={readOnly}
        ariaLabel={copy.aria}
        className="flex min-h-9 items-center max-sm:min-h-11 pointer-coarse:min-h-11"
        maxLength={isCustomer ? INVOICE_CUSTOMER_NOTE_MAX_LENGTH : undefined}
      />
      {conflictNote !== null ? (
        <InteractionErrorMarker
          message={t('invoices.draft.noteConflict', { note: conflictNote || t('shared.emDash') })}
          onDismiss={() => setConflictNote(null)}
        />
      ) : null}
      <FieldSaveFailures
        failures={fieldSave.failures}
        message={() => copy.failed}
        onRetry={fieldSave.retry}
        onDismiss={fieldSave.dismiss}
      />
    </PageCard>
  )
}

export function invoiceInternalNote(invoice: Invoice | undefined): string {
  return invoice?.internal_notes ?? ''
}

export function invoiceCustomerNote(invoice: Invoice | undefined): string {
  return invoice?.notes ?? ''
}
