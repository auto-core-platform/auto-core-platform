-- AUT-3911: who pays new tasks of a workshop order ("Wer zahlt?" at intake).
ALTER TABLE "workshop_orders" ADD COLUMN "default_cost_bearer" "CostBearer" NOT NULL DEFAULT 'CUSTOMER';
