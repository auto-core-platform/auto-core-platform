-- AUT-4041: key tag (number or hook) of a workshop order, also entered at the check-in.
ALTER TABLE "workshop_orders" ADD COLUMN "key_tag" VARCHAR(20);
ALTER TABLE "workshop_check_ins" ADD COLUMN "key_tag" VARCHAR(20) NOT NULL DEFAULT '';
