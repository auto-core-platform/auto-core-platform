import type { FileStore } from '@/api/workshop/order-files'
import type { FilePermissions } from '@/features/actions/order-document-actions'

/** One place files are shown: a workshop order or a vehicle. */
export type FileArea = {
  store: FileStore
  entity: 'workshop_order' | 'vehicle'
  id: string
  label: string
  permissions: FilePermissions
}
