-- AUT-1078 (ADR-0040 amendment): open status of the invoice before a bank allocation,
-- restored by undo. NULL on allocations confirmed before this migration; those were ISSUED-only.

ALTER TABLE "payments" ADD COLUMN "bank_reopen_status" "InvoiceStatus";
