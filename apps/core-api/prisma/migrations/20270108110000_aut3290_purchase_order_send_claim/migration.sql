-- AUT-3290: reservation of a running purchase order e-mail, so two requests send it once.
ALTER TABLE "purchase_orders" ADD COLUMN "send_started_at" TIMESTAMP(3);
