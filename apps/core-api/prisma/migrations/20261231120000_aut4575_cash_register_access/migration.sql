-- AUT-4575: who may use a cash register, company limits and second-person confirmations. Expand-only.

CREATE TYPE "CashApprovalAction" AS ENUM ('EXPENSE', 'CLOSING');

CREATE TABLE "cash_limits" (
    "legal_entity_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "small_expense" DECIMAL(12,2) NOT NULL,
    "count_difference" DECIMAL(12,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_limits_pkey" PRIMARY KEY ("legal_entity_id")
);

CREATE UNIQUE INDEX "cash_limits_tenant_id_legal_entity_id_key" ON "cash_limits"("tenant_id", "legal_entity_id");
ALTER TABLE "cash_limits" ADD CONSTRAINT "cash_limits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_limits" ADD CONSTRAINT "cash_limits_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "cash_register_users" (
    "tenant_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_register_users_pkey" PRIMARY KEY ("register_id","user_id")
);

CREATE TABLE "cash_approvals" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "action" "CashApprovalAction" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "requested_by_user_id" TEXT NOT NULL,
    "requested_by_name" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_by_user_id" TEXT,
    "confirmed_by_name" TEXT,
    "confirmed_at" TIMESTAMP(3),

    CONSTRAINT "cash_approvals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cash_approvals_second_person_check"
      CHECK ("confirmed_by_user_id" IS DISTINCT FROM "requested_by_user_id")
);

CREATE INDEX "cash_register_users_tenant_id_register_id_idx" ON "cash_register_users"("tenant_id", "register_id");
CREATE UNIQUE INDEX "cash_approvals_tenant_id_id_key" ON "cash_approvals"("tenant_id", "id");
CREATE INDEX "cash_approvals_tenant_id_register_id_confirmed_at_idx" ON "cash_approvals"("tenant_id", "register_id", "confirmed_at");

ALTER TABLE "cash_register_users" ADD CONSTRAINT "cash_register_users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_register_users" ADD CONSTRAINT "cash_register_users_tenant_id_register_id_fkey" FOREIGN KEY ("tenant_id", "register_id") REFERENCES "cash_registers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_register_users" ADD CONSTRAINT "cash_register_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_approvals" ADD CONSTRAINT "cash_approvals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_approvals" ADD CONSTRAINT "cash_approvals_tenant_id_register_id_fkey" FOREIGN KEY ("tenant_id", "register_id") REFERENCES "cash_registers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
