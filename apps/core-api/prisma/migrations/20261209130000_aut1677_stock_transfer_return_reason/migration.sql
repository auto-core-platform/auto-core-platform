-- Expand-only (AUT-1677): mandatory reason when unreceived stock is returned; existing rows keep NULL.
CREATE TYPE "StockTransferReturnReason" AS ENUM ('TRANSPORT_DAMAGE', 'NOT_ARRIVED', 'WRONG_DELIVERY');
ALTER TABLE "stock_transfers" ADD COLUMN "return_reason" "StockTransferReturnReason";
