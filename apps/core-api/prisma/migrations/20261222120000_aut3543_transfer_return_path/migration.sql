-- AUT-3543: a return travels back to the source site and is accepted there; damaged goods are held.
ALTER TYPE "LocationType" ADD VALUE IF NOT EXISTS 'blocked';
ALTER TYPE "StockTransferCommandAction" ADD VALUE IF NOT EXISTS 'ACCEPT_RETURN';

ALTER TABLE "stock_transfer_lines"
    ADD COLUMN "returning_qty" DECIMAL(10,3) NOT NULL DEFAULT 0,
    ADD COLUMN "blocked_qty" DECIMAL(10,3) NOT NULL DEFAULT 0,
    ADD COLUMN "wrong_item_note" VARCHAR(200);
