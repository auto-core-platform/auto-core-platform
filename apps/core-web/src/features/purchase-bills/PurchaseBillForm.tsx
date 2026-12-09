import { PurchaseBillDocumentPanel } from './components/PurchaseBillDocumentPanel'
import { PurchaseBillHeaderFields } from './components/PurchaseBillHeaderFields'
import { PurchaseBillLineItemEditor } from './components/PurchaseBillLineItemEditor'
import { PurchaseBillPageHeader } from './components/PurchaseBillPageHeader'
import { PurchaseBillReceiptPicker } from './components/PurchaseBillReceiptPicker'
import { usePurchaseBillForm } from './hooks/usePurchaseBillForm'
import type { PurchaseBillFormProps } from './hooks/usePurchaseBillForm'

export function PurchaseBillForm(props: PurchaseBillFormProps) {
  const form = usePurchaseBillForm(props)

  return (
    <div className="space-y-6">
      <PurchaseBillPageHeader form={form} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="bg-card rounded-lg border p-6 space-y-6">
          <PurchaseBillHeaderFields form={form} />
          <PurchaseBillReceiptPicker form={form} />
          <PurchaseBillLineItemEditor form={form} />
        </div>
        {form.initialData && (
          <aside className="xl:sticky xl:top-4 xl:self-start">
            <PurchaseBillDocumentPanel invoice={form.initialData} editable />
          </aside>
        )}
      </div>
    </div>
  )
}
