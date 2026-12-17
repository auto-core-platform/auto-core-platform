-- AUT-2621: replay records for `Idempotency-Key` on POST /customers. Expand-only.

-- CreateTable
CREATE TABLE "http_idempotency_keys" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "scope" VARCHAR(40) NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "resource_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "http_idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "http_idempotency_keys_tenant_id_scope_key_key" ON "http_idempotency_keys"("tenant_id", "scope", "key");

-- CreateIndex
CREATE INDEX "http_idempotency_keys_expires_at_idx" ON "http_idempotency_keys"("expires_at");

-- CreateIndex
CREATE INDEX "http_idempotency_keys_tenant_id_scope_resource_id_idx" ON "http_idempotency_keys"("tenant_id", "scope", "resource_id");

-- AddForeignKey
ALTER TABLE "http_idempotency_keys" ADD CONSTRAINT "http_idempotency_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
