-- AUT-1326: window of the newest booking periods per account (gap hint, booked-until).
CREATE INDEX "bank_statement_imports_tenant_id_receiving_iban_booking_to_idx"
  ON "bank_statement_imports" ("tenant_id", "receiving_iban", "booking_to");
