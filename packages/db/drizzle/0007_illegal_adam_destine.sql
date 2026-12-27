-- Channels saved before this migration kept their settings unencrypted. They
-- cannot be read any more, so they are removed and have to be added again.
DELETE FROM "notification_channels";--> statement-breakpoint
ALTER TABLE "notification_channels" ALTER COLUMN "config" SET DATA TYPE text;
