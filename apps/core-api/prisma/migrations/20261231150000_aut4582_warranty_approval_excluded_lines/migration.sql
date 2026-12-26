-- AUT-4582: lines of a requested task that the advisor left unselected
ALTER TABLE "warranty_approval_requests" ADD COLUMN "excluded_line_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
