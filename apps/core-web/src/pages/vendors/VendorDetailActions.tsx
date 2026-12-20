import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FileUp, Package, ReceiptText } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import {
  canCreateBillFromPurchaseOrder,
  canCreatePurchaseOrder,
  canOpenDataImport,
  canUpdateVendor,
} from '@/features/actions/action-role-predicates'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { VendorStatusToggle } from './VendorStatusControls'

/** Header actions of the vendor detail; each entry follows its own permission (AUT-1827). */
interface VendorDetailActionsProps {
  vendorId: string
  isInactive: boolean
  isUpdating: boolean
  onSetActive: (isActive: boolean) => void
}

export function VendorDetailActions({ vendorId, isInactive, isUpdating, onSetActive }: VendorDetailActionsProps) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  return (
    <>
      {canOpenDataImport(access) && (
        <Button variant='outline' className='max-sm:min-h-11' asChild>
          <Link
            to={`/settings/data-import?entity=SUPPLIER_PRICE_LIST&vendorId=${vendorId}`}
            data-action-id='vendor.importPriceList'
          >
            <FileUp className='mr-2 h-4 w-4' /> {t('vendors.detail.importPriceList')}
          </Link>
        </Button>
      )}
      {canUpdateVendor(access) && (
        <VendorStatusToggle vendorId={vendorId} isInactive={isInactive} disabled={isUpdating} onChange={onSetActive} />
      )}
      {canCreatePurchaseOrder(access) && (
        <VendorOrderingAction
          isInactive={isInactive}
          to={`/purchase-orders/new?vendorId=${vendorId}`}
          actionId='vendor.newPurchaseOrder'
          label={t('vendors.detail.purchaseOrder')}
          icon={<Package className='mr-2 h-4 w-4' />}
          reasonId='vendor-new-order-reason'
          variant='default'
        />
      )}
      {canCreateBillFromPurchaseOrder(access) && !isInactive && (
        <Button variant='outline' className='max-sm:min-h-11' asChild>
          <Link to={`/purchase-bills/new?vendorId=${vendorId}`} data-action-id='vendor.newPurchaseBill'>
            <ReceiptText className='mr-2 h-4 w-4' /> {t('vendors.detail.purchaseBill')}
          </Link>
        </Button>
      )}
    </>
  )
}

/** New order for the vendor: a link while active, a disabled button with the reason underneath while inactive (AUT-2574). */
function VendorOrderingAction(props: {
  isInactive: boolean
  to: string
  actionId: string
  label: string
  icon: ReactNode
  reasonId: string
  variant: 'default' | 'outline'
}) {
  const { t } = useTranslation('finance')
  if (!props.isInactive) {
    return (
      <Button variant={props.variant} className='max-sm:min-h-11' asChild>
        <Link to={props.to} data-action-id={props.actionId}>
          {props.icon} {props.label}
        </Link>
      </Button>
    )
  }
  const reason = t('vendors.detail.inactiveReason')
  return (
    <div className='flex flex-col gap-1'>
      <Button
        variant={props.variant}
        className='max-sm:min-h-11'
        disabled
        aria-describedby={disabledReasonDescribedBy(props.reasonId, reason)}
        data-action-id={props.actionId}
      >
        {props.icon} {props.label}
      </Button>
      <DisabledReason id={props.reasonId} reason={reason} />
    </div>
  )
}
