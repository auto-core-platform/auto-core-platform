-- AUT-4906: each company decides whether the service advisor is printed on the job card and the estimate. Off by default.
ALTER TABLE "legal_entities" ADD COLUMN "print_service_advisor" BOOLEAN NOT NULL DEFAULT false;
