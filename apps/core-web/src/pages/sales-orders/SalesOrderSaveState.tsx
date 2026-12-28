import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import type { DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { SalesOrderRetrySaveButton } from './SalesOrderRetrySaveButton'

/** Autosave status of the order, with a button to save again after a failure. */
export function SalesOrderSaveState({
  status,
  canRetry,
  onRetry,
}: {
  status: DocumentSaveStatus
  /** False while saving again would send nothing, or needs another decision first. */
  canRetry: boolean
  onRetry: () => void
}) {
  return (
    <div className="flex items-center justify-end gap-2 empty:hidden">
      <DocumentSaveIndicator status={status} />
      {status === 'error' && canRetry && <SalesOrderRetrySaveButton onRetry={onRetry} />}
    </div>
  )
}
