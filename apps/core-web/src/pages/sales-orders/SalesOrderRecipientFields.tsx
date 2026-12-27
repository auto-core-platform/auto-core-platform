import type { ComponentProps, RefObject } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { QuickCreateCustomer } from '@/components/sales/QuickCreateCustomer'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import type { SalesOrderForm } from './sales-order-form'
import { SalesOrderCreateCustomerBlock } from './SalesOrderCreateCustomerBlock'
import { SalesOrderCreatePayerBlock } from './SalesOrderCreatePayerBlock'
import { SalesOrderVehicleField } from './SalesOrderVehicleField'
import type { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'
import type { useWalkInSaleDraft } from './useWalkInSaleDraft'
import { WalkInSaleNotice } from './WalkInSaleNotice'
import { WalkInSaleToggle } from './WalkInSaleToggle'

/** Who the new order is for: the walk-in customer, or a searched customer with their vehicle. */
export function SalesOrderRecipientFields({
  form,
  walkIn,
  customer,
  onChoose,
  block,
  payerBlock,
  customerFieldRef,
  onCustomerSelected,
}: {
  form: UseFormReturn<SalesOrderForm>
  walkIn: ReturnType<typeof useWalkInSaleDraft>
  customer: Customer | null
  onChoose: (customer: Customer | null) => void
  block: ReturnType<typeof useSalesOrderCreateBlock>
  payerBlock: ComponentProps<typeof SalesOrderCreatePayerBlock>['block']
  customerFieldRef: RefObject<HTMLDivElement | null>
  /** After a choice in the search; true if the focus was moved on (AUT-3383). */
  onCustomerSelected: ComponentProps<typeof CustomerSearch>['onSelectedFocus']
}) {
  const { t } = useTranslation('sales')
  return (
    <>
      <WalkInSaleToggle
        checked={walkIn.sale !== null}
        pending={walkIn.pending}
        onCheckedChange={(checked) => {
          if (checked) void walkIn.start()
          else walkIn.stop()
        }}
      />
      {walkIn.sale ? (
        <WalkInSaleNotice
          sale={walkIn.sale}
          onCompanyInvoice={walkIn.stop}
        />
      ) : (
        <>
          <FormField
            control={form.control}
            name="customer_id"
            render={() => (
              <FormItem className="flex flex-col">
                <FormLabel id="order-create-customer-label">
                  {t('orders.create.selectCustomer')} <span className="text-destructive" aria-hidden="true">*</span>
                </FormLabel>
                <div ref={customerFieldRef}>
                  <FormControl>
                    <CustomerSearch
                      labelledBy="order-create-customer-label"
                      quickCreate={QuickCreateCustomer}
                      value={customer}
                      // The page starts here, also after "Rechnung mit Firmendaten".
                      initialFocus
                      onSelectedFocus={onCustomerSelected}
                      onChange={onChoose}
                    />
                  </FormControl>
                </div>
                <FormMessage />
                <SalesOrderCreateCustomerBlock customer={customer} block={block} />
              </FormItem>
            )}
          />
          <SalesOrderVehicleField form={form} />
          <SalesOrderCreatePayerBlock customer={customer} block={payerBlock} />
        </>
      )}
    </>
  )
}
