import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { PurchaseOrder } from "@/api/types";
import { can } from "@/access/access";
import { useAccess } from "@/access/use-access";

type Site = NonNullable<PurchaseOrder["site"]>;

function isAddressComplete(site: Site) {
  return [site.address_street, site.address_zip, site.address_city].every((part) => part?.trim());
}

function MissingAddress() {
  const { t } = useTranslation("finance");
  const access = useAccess();
  return (
    <p role="status" data-testid="po-missing-address" className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-warning">
      <span>{t("purchaseOrders.detail.send.missingAddress")}</span>
      {can(access, "site.update") ? (
        <Link to="/settings/sites" className="inline-flex min-h-11 items-center font-medium underline">
          {t("purchaseOrders.detail.send.addAddress")}
        </Link>
      ) : (
        <span>{t("purchaseOrders.detail.send.askAdmin")}</span>
      )}
    </p>
  );
}

/** AUT-3299: warns when the ordering site has no full address to deliver to. */
export function DeliveryAddressNotice({ site }: { site: PurchaseOrder["site"] }) {
  if (!site || isAddressComplete(site)) return null;
  return <MissingAddress />;
}
