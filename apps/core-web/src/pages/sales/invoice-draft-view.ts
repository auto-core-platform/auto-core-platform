import type { Invoice } from "@/api/types"

/** What the draft page shows: the editor, or where this draft is edited instead. */
export function invoiceDraftView(invoice: Pick<Invoice, "status" | "sales_order_id">): "editable" | "unsupported" | "notEditable" {
  if (!invoice.sales_order_id) return "unsupported"
  return invoice.status === "DRAFT" ? "editable" : "notEditable"
}
