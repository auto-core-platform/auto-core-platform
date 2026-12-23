import * as React from "react"
import { useTranslation } from "react-i18next"
import { useQueryClient } from "@tanstack/react-query"

import { useInvoiceDraftConflict } from "@/api/invoice-draft-version"
import { invoiceKeys } from "@/api/sales"
import { Button } from "@/components/ui/button"

function ConflictNotice({ invoiceId, onReload }: { invoiceId: string; onReload: () => void }) {
  const { t } = useTranslation("sales")
  const conflict = useInvoiceDraftConflict(invoiceId)
  if (!conflict) return null
  return (
    <div
      role="alert"
      data-testid="invoice-draft-conflict"
      className="sticky top-2 z-20 mx-auto mb-4 flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive bg-card p-4 shadow-sm"
    >
      <div className="min-w-0 text-sm">
        <p className="font-semibold text-destructive">
          {conflict.changedBy
            ? t("invoices.draft.conflict.changedBy", { name: conflict.changedBy })
            : t("invoices.draft.conflict.changed")}
        </p>
        <p className="text-muted-foreground">{t("invoices.draft.conflict.unsaved")}</p>
      </div>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onReload}>
        {t("invoices.draft.conflict.reload")}
      </Button>
    </div>
  )
}

/**
 * Shows that someone else saved the draft (AUT-3323). "Reload" drops the cached draft and mounts the editor
 * again, so it starts from the stored state.
 */
export function InvoiceDraftConflictGuard({ invoiceId, children }: { invoiceId: string; children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const [generation, setGeneration] = React.useState(0)
  const reload = () => {
    queryClient.removeQueries({ queryKey: invoiceKeys.detail(invoiceId), exact: true })
    setGeneration((current) => current + 1)
  }
  return (
    <>
      <ConflictNotice invoiceId={invoiceId} onReload={reload} />
      <React.Fragment key={generation}>{children}</React.Fragment>
    </>
  )
}
