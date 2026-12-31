import type { TFunction } from 'i18next'
import { Download, FilePlus2, FileUp, Link2, RefreshCw } from 'lucide-react'
import type { SupplierEInvoiceFile } from '@/api/supplier-e-invoices'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type SupplierEInvoiceRunContext = { run: () => void | Promise<void> }
/** `id` of the open bill, or of the received file while no bill is open. */
export type SupplierEInvoiceDownloadRecord = { id: string; hasXml: boolean }
export type SupplierEInvoiceDownloadContext = { download: (file: SupplierEInvoiceFile) => void | Promise<void> }

type EInvoiceAction = EntityActionDefinition<object, SupplierEInvoiceRunContext>

/** AUT-4302: receive supplier e-invoices and turn them into bill drafts; the same permissions as the API routes. */
export function createSupplierEInvoiceActions(t: TFunction<'finance'>) {
  const upload: EInvoiceAction = {
    id: ids.supplierEInvoiceUpload,
    kind: 'dialog',
    label: t('purchaseBills.eInvoice.upload.action'),
    searchKeywords: 'XRechnung ZUGFeRD Factur-X e-invoice upload',
    icon: FileUp,
    isAllowed: (access) => can(access, 'purchase.invoice.create'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const createDraft: EInvoiceAction = {
    id: ids.supplierEInvoiceCreateDraft,
    kind: 'run',
    label: t('purchaseBills.eInvoice.actions.createDraft'),
    icon: FilePlus2,
    isAllowed: (access) => can(access, 'purchase.invoice.create'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const attach: EInvoiceAction = {
    id: ids.supplierEInvoiceAttach,
    kind: 'run',
    label: t('purchaseBills.eInvoice.actions.attach'),
    icon: Link2,
    isAllowed: (access) => can(access, 'purchase.invoice.update'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const recheck: EInvoiceAction = {
    id: ids.supplierEInvoiceRecheck,
    kind: 'run',
    label: t('purchaseBills.eInvoice.actions.recheck'),
    icon: RefreshCw,
    isAllowed: (access) => can(access, 'purchase.invoice.create'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  return { upload, createDraft, attach, recheck }
}

/** Downloads of the archived original and its XML. */
export function createSupplierEInvoiceDownloadActions(t: TFunction<'finance'>) {
  const download = (
    id: string,
    file: SupplierEInvoiceFile,
    label: string,
  ): EntityActionDefinition<SupplierEInvoiceDownloadRecord, SupplierEInvoiceDownloadContext> => ({
    id,
    kind: 'run',
    label,
    icon: Download,
    isAllowed: (access) => can(access, 'purchase.invoice.read'),
    isEnabled: (record) => file === 'original' || record.hasXml,
    run: (_record, context) => context.download(file),
  })
  return {
    original: download(ids.supplierEInvoiceDownloadOriginal, 'original', t('purchaseBills.eInvoice.actions.original')),
    xml: download(ids.supplierEInvoiceDownloadXml, 'xml', t('purchaseBills.eInvoice.actions.xml')),
  }
}
