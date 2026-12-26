import type { TFunction } from 'i18next'
import { Download, FileCheck2, Send } from 'lucide-react'

import type { EInvoiceArtifact, EInvoiceParentPath } from '@/api/e-invoice'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type EInvoiceActivationContext = { openActivation: () => void }

/** Switching structured invoices on or off: button in the finance settings and Cmd+K. OWNER and ADMIN, like the API. */
export function createEInvoiceActivationAction(
  t: TFunction<'common'>,
): EntityActionDefinition<object, EInvoiceActivationContext> {
  return {
    id: ids.financeEInvoiceActivation,
    kind: 'dialog',
    label: t('eInvoice.activation.action'),
    searchKeywords: 'XRechnung ZUGFeRD e-invoice',
    icon: FileCheck2,
    isAllowed: (access) => can(access, 'legal_entity.update'),
    isEnabled: () => true,
    run: (_record, { openActivation }) => openActivation(),
  }
}

export type EInvoiceDocumentRecord = {
  id: string
  /** Archived and verified kinds, `XML` and `HYBRID`. */
  kinds: readonly string[]
  /** True when a delivery may be requested now: verified, approved and with a recipient address. */
  sendable: boolean
  recipientEmail: string | null
}

export type EInvoiceDocumentContext = {
  download: (kind: EInvoiceArtifact) => void | Promise<void>
  send: () => void | Promise<void>
}

const DOCUMENT_RIGHTS = {
  invoices: {
    read: 'invoice.read',
    send: 'invoice.einvoice.send',
    xmlId: ids.invoiceEInvoiceXml,
    pdfId: ids.invoiceEInvoicePdf,
    sendId: ids.invoiceEInvoiceSend,
  },
  'credit-notes': {
    read: 'credit_note.read',
    send: 'credit_note.einvoice.send',
    xmlId: ids.creditNoteEInvoiceXml,
    pdfId: ids.creditNoteEInvoicePdf,
    sendId: ids.creditNoteEInvoiceSend,
  },
} as const

/** Download and e-mail of the archived e-invoice; the same permissions as the API routes. */
export function createEInvoiceDocumentActions(t: TFunction<'common'>, parent: EInvoiceParentPath) {
  const rights = DOCUMENT_RIGHTS[parent]
  const download = (
    id: string,
    kind: EInvoiceArtifact,
    label: string,
  ): EntityActionDefinition<EInvoiceDocumentRecord, EInvoiceDocumentContext> => ({
    id,
    kind: 'run',
    label,
    searchKeywords: 'XRechnung ZUGFeRD e-invoice',
    icon: Download,
    isAllowed: (access) => can(access, rights.read),
    isEnabled: (record) => record.kinds.includes(kind.toUpperCase()),
    run: (_record, context) => context.download(kind),
  })
  const send: EntityActionDefinition<EInvoiceDocumentRecord, EInvoiceDocumentContext> = {
    id: rights.sendId,
    kind: 'run',
    label: t('eInvoice.document.send'),
    searchKeywords: 'XRechnung ZUGFeRD e-invoice',
    icon: Send,
    confirm: (record) => ({
      title: t('eInvoice.document.sendTitle'),
      description: t('eInvoice.document.sendText', { email: record.recipientEmail ?? '' }),
      confirmLabel: t('eInvoice.document.send'),
      cancelLabel: t('actions.cancel'),
    }),
    isAllowed: (access) => can(access, rights.send),
    isEnabled: (record) => record.sendable,
    run: (_record, context) => context.send(),
  }
  return {
    xml: download(rights.xmlId, 'xml', t('eInvoice.document.downloadXml')),
    pdf: download(rights.pdfId, 'hybrid', t('eInvoice.document.downloadPdf')),
    send,
  }
}
