-- AUT-4530: a sales order handed over with a delivery note and not invoiced yet. The value stands alone in this file,
-- because a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "SalesOrderStatus" ADD VALUE IF NOT EXISTS 'DELIVERED' BEFORE 'INVOICED';
