import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { useDeleteVendor, useUpdateVendor } from '@/api/vendors'
import type { VendorDetailActionContext, VendorStatusActionContext } from '@/features/actions/purchasing-vendor-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { vendorDeleteErrorMessage } from '@/pages/vendors/vendor-delete-error'

/** Run context of the vendor palette actions: open pages, delete, deactivate and reactivate (AUT-1835). */
export function useVendorPaletteRunContext(tFinance: TFunction<'finance'>): VendorDetailActionContext & VendorStatusActionContext {
  const navigate = useNavigate()
  const location = useLocation()
  const deleteVendor = useDeleteVendor()
  const updateVendor = useUpdateVendor()
  return {
    navigate,
    onSetActive: async (vendorId: string, isActive: boolean) => {
      try {
        await updateVendor.mutateAsync({ id: vendorId, data: { isActive } })
        toast.success(tFinance(isActive ? 'vendors.detail.toast.activated' : 'vendors.detail.toast.deactivated'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, tFinance('vendors.detail.toast.statusFailed')))
      }
    },
    onDelete: async (vendorId: string) => {
      try {
        await deleteVendor.mutateAsync(vendorId)
        toast.success(tFinance('vendors.list.deleted'))
        if (location.pathname !== APP_ROUTE_PATHS.vendors) {
          navigate(APP_ROUTE_PATHS.vendors)
        }
      } catch (error: unknown) {
        toast.error(vendorDeleteErrorMessage(error, tFinance))
      }
    },
  }
}
