import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { PurchaseOrder } from "@/api/types";
import { FactList } from "@/components/page/FactList";
import { PageCard } from "@/components/page/PageCard";
import { PickupLabels } from "@/features/counter-parts/PickupLabels";
import { PurchaseOrderHistoryCard } from "./PurchaseOrderHistoryCard";
import { PurchaseOrderReceipts } from "./PurchaseOrderReceipts";

/** How to reach the vendor; the name stands in the facts. */
function VendorCard({ vendor }: { vendor: PurchaseOrder["vendor"] }) {
  const { t } = useTranslation("finance");
  if (!vendor?.email && !vendor?.account_number) return null;
  return (
    <PageCard title={t("purchaseOrders.detail.vendorCard")} testId="po-vendor-card">
      <div className="space-y-1 text-sm text-muted-foreground">
        {vendor.email && <div className="break-words">{vendor.email}</div>}
        {vendor.account_number && <div>{t("purchaseOrders.detail.account", { number: vendor.account_number })}</div>}
      </div>
    </PageCard>
  );
}

function BillsCard({ po, unbilledCount }: { po: PurchaseOrder; unbilledCount: number }) {
  const { t } = useTranslation("finance");
  const invoices = po.invoices ?? [];
  if (invoices.length === 0 && unbilledCount === 0) return null;
  return (
    <PageCard title={t("purchaseOrders.detail.invoices")} testId="po-bills-card">
      {invoices.length > 0 && (
        <ul className="text-sm font-medium" data-testid="po-invoice-links">
          {invoices.map((invoice) => (
            <li key={invoice.id}>
              <Link
                to={`/purchase-bills/${invoice.id}`}
                className="inline-flex items-center text-primary hover:underline max-sm:min-h-11 pointer-coarse:min-h-11"
              >
                {invoice.number}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {unbilledCount > 0 && (
        <FactList
          items={[
            {
              id: "unbilled",
              label: t("purchaseOrders.detail.unbilledReceipts"),
              value: t("shared.itemsCount", { count: unbilledCount }),
              testId: "po-unbilled-count",
            },
          ]}
        />
      )}
    </PageCard>
  );
}

/** Everything beside the lines, the most used first. */
export function PurchaseOrderSide({ po, unbilledCount }: { po: PurchaseOrder; unbilledCount: number }) {
  return (
    <>
      <VendorCard vendor={po.vendor} />
      <PurchaseOrderReceipts po={po} />
      <PickupLabels order={po} />
      <BillsCard po={po} unbilledCount={unbilledCount} />
      <PurchaseOrderHistoryCard orderId={po.id} />
    </>
  );
}
