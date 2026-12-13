import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useDeleteVendor } from '@/api/vendors'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { vendorDeleteErrorMessage } from './vendor-delete-error'

/** Delete from the vendor detail; on success back to the list, on failure stay and show why (AUT-1850). */
export function useVendorDeleteFromDetail() {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const deleteVendor = useDeleteVendor()
  return async (vendorId: string) => {
    try {
      await deleteVendor.mutateAsync(vendorId)
      toast.success(t('vendors.list.deleted'))
      navigate(APP_ROUTE_PATHS.vendors)
    } catch (error: unknown) {
      toast.error(vendorDeleteErrorMessage(error, t))
    }
  }
}
