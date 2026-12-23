-- AUT-3543: the transfer history shows who announced a return, when, and with which lines.
ALTER TABLE "stock_transfer_commands"
    ADD COLUMN "actor_user_id" TEXT,
    ADD COLUMN "history_lines" JSONB;
