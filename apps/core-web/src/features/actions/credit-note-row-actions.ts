import type { TFunction } from 'i18next'
import { Download, PackagePlus, Plus, Trash2 } from 'lucide-react'
import type { NavigateFunction } from 'react-router-dom'
import { toast } from 'sonner'

import {
  downloadCreditNotePdf,
  fetchCreditNotePdfGenerationError,
  type CreditNoteResponseDto,
} from '@/api/useCreditNotes'
import type { UsePdfDownloadConfig } from '@/hooks/usePdfDownload'
import { can, type Access } from '@/access/access'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { canPrintCreditNote } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

const CREDIT_NOTES_API = '/api/credit-notes'

export type CreditNoteActionRecord = {
  id: string
  creditNumber: string | null
  status: CreditNoteResponseDto['status']
  pdfGeneratedAt: string | null
  /** OWNER/ADMIN generate on demand (POST then GET); read roles may only fetch an existing PDF over GET. */
  canGenerate: boolean
}

export type CreditNoteRowActionContext = {
  t: TFunction<'finance'>
  generateAndDownload: (config?: Partial<UsePdfDownloadConfig>) => Promise<boolean>
}

export function creditNotePdfFilename(creditNote: {
  id: string
  creditNumber?: string | null
}): string {
  return (
    `credit-note-${creditNote.creditNumber ?? creditNote.id}`
      .replace(/[^a-z0-9]/gi, '_')
      .toLowerCase() + '.pdf'
  )
}

export function creditNoteToActionRecord(
  creditNote: Pick<
    CreditNoteResponseDto,
    'id' | 'creditNumber' | 'status' | 'pdfGeneratedAt'
  >,
  access: Access | null | undefined,
): CreditNoteActionRecord {
  return {
    id: creditNote.id,
    creditNumber: creditNote.creditNumber ?? null,
    status: creditNote.status,
    pdfGeneratedAt: creditNote.pdfGeneratedAt ?? null,
    canGenerate: can(access, 'credit_note.pdf.generate'),
  }
}

export async function runPrintCreditNote(
  record: CreditNoteActionRecord,
  context: CreditNoteRowActionContext,
): Promise<void> {
  const { t } = context
  const filename = creditNotePdfFilename(record)

  if (record.canGenerate) {
    await context.generateAndDownload({
      postUrl: `${CREDIT_NOTES_API}/${record.id}/pdf`,
      getUrl: `${CREDIT_NOTES_API}/${record.id}/pdf`,
      filename,
      checkGenerationFailed: () => fetchCreditNotePdfGenerationError(record.id),
      messages: {
        generating: t('shared.generating'),
        success: t('creditNotes.detail.toast.pdfSuccess'),
        errorFallback: t('creditNotes.detail.toast.pdfFailed'),
      },
    })
    return
  }

  const toastId = toast.loading(t('shared.loading'))
  try {
    const blob = await downloadCreditNotePdf(record.id, { poll: false })
    triggerBlobDownload(blob, filename)
    toast.success(t('creditNotes.detail.toast.pdfSuccess'), { id: toastId })
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, t('creditNotes.detail.toast.pdfFailed')), {
      id: toastId,
    })
  }
}

export function createCreditNotePrintAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<CreditNoteActionRecord, CreditNoteRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.creditNotePrint,
    kind: 'run',
    label: t('creditNotes.detail.actions.downloadPdf'),
    icon: Download,
    shortcutKey: 'p',
    isAllowed: canPrintCreditNote,
    isEnabled: (record) =>
      (record.status === 'FINALIZED' || record.status === 'REVERSED') &&
      (record.canGenerate || Boolean(record.pdfGeneratedAt)),
    run: runPrintCreditNote,
  }
}

type CreditNoteDraftActionContext = {
  openFinalize: () => void
  onVoid: () => Promise<void>
}

export function createCreditNoteDraftActions(t: TFunction<'finance'>) {
  const finalize: EntityActionDefinition<CreditNoteResponseDto, CreditNoteDraftActionContext> = {
    id: ENTITY_ACTION_IDS.creditNoteFinalize,
    kind: 'dialog',
    label: t('creditNotes.detail.actions.finalize'),
    isAllowed: (access) => can(access, 'credit_note.finalize'),
    isEnabled: (note) => note.status === 'DRAFT',
    run: (_note, { openFinalize }) => openFinalize(),
  }
  const voidDraft: EntityActionDefinition<CreditNoteResponseDto, CreditNoteDraftActionContext> = {
    id: ENTITY_ACTION_IDS.creditNoteVoid,
    kind: 'run',
    label: t('creditNotes.detail.actions.void'),
    icon: Trash2,
    destructive: true,
    confirm: {
      title: t('creditNotes.detail.voidDialog.title'),
      description: t('creditNotes.detail.voidDialog.description'),
      confirmLabel: t('creditNotes.detail.voidDialog.confirm'),
      cancelLabel: t('actions.cancel'),
    },
    isAllowed: (access) => can(access, 'credit_note.void'),
    isEnabled: (note) => note.status === 'DRAFT',
    run: (_note, { onVoid }) => onVoid(),
  }
  return { finalize, voidDraft }
}

/** Opens the receive dialog of the stock item with the open quantity filled in. */
export function createCreditNoteStockReturnAction(
  t: TFunction<'finance'>,
  path: string,
): EntityActionDefinition<{ id: string }, { navigate: NavigateFunction }> {
  return {
    id: ENTITY_ACTION_IDS.inventoryItemReceive,
    kind: 'navigate',
    label: t('creditNotes.detail.stockReturn.action'),
    icon: PackagePlus,
    isAllowed: (access) => can(access, 'stock.item.update'),
    isEnabled: () => true,
    href: () => path,
    run: (_record, { navigate }) => {
      void navigate(path)
    },
  }
}

export function createCreditNoteListActions(t: TFunction<'finance'>) {
  const create: EntityActionDefinition<Record<string, never>, { onOpenCreate: () => void }> = {
    id: ENTITY_ACTION_IDS.creditNoteCreate,
    kind: 'dialog',
    label: t('creditNotes.list.create'),
    icon: Plus,
    isAllowed: (access) => can(access, 'credit_note.create'),
    isEnabled: () => true,
    run: (_record, { onOpenCreate }) => onOpenCreate(),
  }
  return { create }
}
