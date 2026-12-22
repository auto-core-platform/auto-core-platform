-- AUT-3547: a transfer line can ship from several source bins.
ALTER TABLE "stock_transfer_lines" ADD COLUMN "source_bins" JSONB;
