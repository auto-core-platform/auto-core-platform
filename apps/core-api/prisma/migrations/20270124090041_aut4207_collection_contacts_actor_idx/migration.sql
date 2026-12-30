-- AUT-4207: index on the parent key of the actor (AUT-4820). The table is new and empty when this runs.
CREATE INDEX "customer_collection_contacts_tenant_id_actor_member_id_idx" ON "customer_collection_contacts"("tenant_id", "actor_member_id");
