import { useTranslation } from "react-i18next";
import { FieldError } from "@/components/ui/field-error";
import type { QuantityError } from "./quantity-input";

/** Why a typed quantity is not accepted, shown at the field. */
export function QuantityErrorMessage({ id, error, className }: { id: string; error: QuantityError | null; className?: string }) {
  const { t } = useTranslation("finance");
  return (
    <div className={className}>
      <FieldError id={id} message={error ? t(`purchaseOrders.detail.${error}`) : null} />
    </div>
  );
}
