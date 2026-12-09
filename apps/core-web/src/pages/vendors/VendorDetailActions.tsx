import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FileUp, Package, ReceiptText } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import {
  canCreateBillFromPurchaseOrder,
  canCreatePurchaseOrder,
  canUpdateVendor,
} from '@/features/actions/action-role-predicates'
import { Button } from '@/components/ui/button'

/** Header actions of the vendor detail; each entry follows its own permission (AUT-1827). */
export function VendorDetailActions({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  return (
    <>
          {canUpdateVendor(access) && (
          <Button variant='outline' className='max-sm:min-h-11' asChild>
            <Link
              to={`/settings/data-import?entity=SUPPLIER_PRICE_LIST&vendorId=${vendorId}`}
              data-action-id='vendor.importPriceList'
            >
              <FileUp className='mr-2 h-4 w-4' /> {t('vendors.detail.importPriceList')}
            </Link>
          </Button>
          )}
          {canCreatePurchaseOrder(access) && (
            <Button className='max-sm:min-h-11' asChild>
              <Link
                to={`/purchase-orders/new?vendorId=${vendorId}`}
                data-action-id='vendor.newPurchaseOrder'
              >
                <Package className='mr-2 h-4 w-4' /> {t('vendors.detail.purchaseOrder')}
              </Link>
            </Button>
          )}
          {canCreateBillFromPurchaseOrder(access) && (
          <Button variant='outline' className='max-sm:min-h-11' asChild>
            <Link
              to={`/purchase-bills/new?vendorId=${vendorId}`}
              data-action-id='vendor.newPurchaseBill'
            >
              <ReceiptText className='mr-2 h-4 w-4' /> {t('vendors.detail.purchaseBill')}
            </Link>
          </Button>
          )}
    </>
  )
}
