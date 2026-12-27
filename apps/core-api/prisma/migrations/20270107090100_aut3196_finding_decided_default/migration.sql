-- AUT-3196: mechanics who never chose their events keep the built-in set, which now includes the finding answer.
-- A personal choice (customized) is not touched. Separate file: a new enum value is usable only after its commit.
UPDATE "push_preferences"
SET "enabled_events" = array_append("enabled_events", 'WORKSHOP_FINDING_DECIDED'::"NotificationEventType")
WHERE "customized" = false
  AND 'WORKSHOP_PARTS_READY' = ANY("enabled_events")
  AND NOT ('WORKSHOP_FINDING_DECIDED' = ANY("enabled_events"));
