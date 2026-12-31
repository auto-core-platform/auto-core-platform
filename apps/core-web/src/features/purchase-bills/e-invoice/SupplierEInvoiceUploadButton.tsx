import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSupplierEInvoiceActions } from '@/features/actions/supplier-e-invoice-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { SupplierEInvoiceUploadDialog } from './SupplierEInvoiceUploadDialog'

const NO_RECORD = {}

/** "Upload e-invoice" of the bill list, also in Cmd+K. */
export function SupplierEInvoiceUploadButton() {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const { upload } = useMemo(() => createSupplierEInvoiceActions(t), [t])
  const definitions = useMemo(() => [upload], [upload])
  const runContext = useMemo(() => ({ run: () => setOpen(true) }), [])
  usePublishPageActions(definitions, NO_RECORD, runContext, access)
  return (
    <>
      <RegistryActionButton action={upload} record={NO_RECORD} runContext={runContext} access={access} variant="outline" />
      <SupplierEInvoiceUploadDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
