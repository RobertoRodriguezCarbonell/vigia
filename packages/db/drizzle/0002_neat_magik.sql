CREATE TABLE "settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"default_locale" text,
	CONSTRAINT "settings_single_row" CHECK ("settings"."id" = 1)
);
