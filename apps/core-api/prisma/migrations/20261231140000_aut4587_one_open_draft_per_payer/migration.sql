-- AUT-4587: work of a payer that is still unbilled can follow an issued invoice to the same payer in the
-- same billing round, so only open drafts stay unique per order, cost bearer and payer.
DROP INDEX "invoices_order_bearer_payer_round_key";
CREATE UNIQUE INDEX "invoices_order_bearer_payer_round_draft_key"
  ON "invoices" ("tenant_id", "workshop_order_id", "cost_bearer", "customer_id", "billing_round")
  WHERE "status" = 'DRAFT';
