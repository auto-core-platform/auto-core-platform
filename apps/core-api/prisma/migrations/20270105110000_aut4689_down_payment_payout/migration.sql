-- AUT-4689: a cancelled order's paid down payment can wait for its payout.
ALTER TABLE "invoice_down_payments" ADD COLUMN "payout_requested_at" TIMESTAMP(3);
