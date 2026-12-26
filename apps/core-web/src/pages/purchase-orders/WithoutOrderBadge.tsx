import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";

/** AUT-4595: the order was created by booking goods that were bought without one. */
export function WithoutOrderBadge({ withoutOrder }: { withoutOrder: boolean | undefined }) {
  const { t } = useTranslation("finance");
  if (!withoutOrder) return null;
  return <Badge variant="outline">{t("purchaseOrders.withoutOrder.badge")}</Badge>;
}
