ALTER TABLE "monitors" ADD COLUMN "heartbeat_token" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "last_heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_heartbeat_token_unique" UNIQUE("heartbeat_token");