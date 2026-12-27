CREATE TABLE "status_page" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"logo" text,
	"logo_type" text,
	"logo_updated_at" timestamp with time zone,
	CONSTRAINT "status_page_single_row" CHECK ("status_page"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "on_status_page" boolean DEFAULT false NOT NULL;