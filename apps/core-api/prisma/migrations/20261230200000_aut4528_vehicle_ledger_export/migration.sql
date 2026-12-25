-- AUT-4528: a preparation cost or sale row of the vehicle ledger is written to one accounting export only.
ALTER TABLE "vehicle_ledger_entries" ADD COLUMN "export_booked_at" TIMESTAMP(3);
