-- AUT-2191: per-field options "searchable" (list search + global search) and "show as column".
ALTER TABLE "custom_field_definitions"
  ADD COLUMN "searchable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "show_as_column" BOOLEAN NOT NULL DEFAULT false;
