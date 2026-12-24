-- AUT-3542: "not arrived" opens a clarification instead of booking the goods back into the source bin.
ALTER TYPE "StockTransferCommandAction" ADD VALUE 'FOUND';
ALTER TYPE "StockTransferCommandAction" ADD VALUE 'WRITE_OFF';

ALTER TABLE "stock_transfer_lines"
  ADD COLUMN "missing_qty" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "lost_qty" DECIMAL(10,3) NOT NULL DEFAULT 0;
