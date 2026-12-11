import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUpdateCustomer } from "@/api/customers";
import { getErrorMessage } from "@/lib/error-utils";

/** Confirms the customer's email for order communication and sends the ready notice in one step (AUT-2028). */
export function ReadyEmailConfirmDialog({
  open,
  customer,
  onOpenChange,
  onConfirmed,
}: {
  open: boolean;
  customer: { id: string; email?: string | null } | null;
  onOpenChange: (open: boolean) => void;
  /** Runs after the confirmation was saved; rejects with the API error, which the dialog shows. */
  onConfirmed: () => Promise<unknown>;
}) {
  const { t } = useTranslation("workshop");
  const updateCustomer = useUpdateCustomer();
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const handleConfirm = async () => {
    if (!customer) return;
    setError(null);
    setWorking(true);
    try {
      await updateCustomer.mutateAsync({
        id: customer.id,
        data: { contact_email_ok: true },
      });
      await onConfirmed();
      onOpenChange(false);
    } catch (confirmError: unknown) {
      setError(getErrorMessage(confirmError, t("readyEmail.resendError")));
    } finally {
      setWorking(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t("readyEmail.confirmDialog.title")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("readyEmail.confirmDialog.body")}
        </p>
        <p className="min-w-0 break-words text-sm font-medium">
          {customer?.email?.trim() || "—"}
        </p>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter className="sm:flex-wrap sm:space-x-0 sm:gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            disabled={working}
            onClick={() => onOpenChange(false)}
          >
            {t("readyEmail.confirmDialog.cancel")}
          </Button>
          <Button
            className="min-h-11"
            disabled={working || !customer}
            onClick={() => void handleConfirm()}
          >
            {working
              ? t("readyEmail.resending")
              : t("readyEmail.confirmDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
