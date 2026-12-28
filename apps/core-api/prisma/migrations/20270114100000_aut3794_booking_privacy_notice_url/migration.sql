-- AUT-3794: privacy notice link of a site's public booking page (ADR-0041 §9.1). Expand-only: nullable column.
ALTER TABLE "workshop_online_booking_settings" ADD COLUMN "privacy_notice_url" VARCHAR(500);
