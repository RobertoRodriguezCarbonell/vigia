CREATE TABLE "ticks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"ran_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ticks_ran_at_idx" ON "ticks" USING btree ("ran_at");