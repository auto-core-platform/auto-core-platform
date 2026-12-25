-- AUT-3583: a vehicle trade-in is a part payment, not a lower price: the invoice keeps the full gross and the
-- trade-in value is a settled, non-money payment row. Expand-only: one enum value.
ALTER TYPE "PaymentMethod" ADD VALUE 'TRADE_IN_OFFSET';
