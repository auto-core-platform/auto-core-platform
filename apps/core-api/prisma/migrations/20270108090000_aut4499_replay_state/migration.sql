-- AUT-4499: an Austrian movement that waits for its signature. Own migration: a new enum value
-- cannot be used in the transaction that adds it.
ALTER TYPE "CashMovementState" ADD VALUE 'UNSIGNED_REPLAY_PENDING';
