CREATE TABLE "daily_aggregates" (
	"monitor_id" uuid NOT NULL,
	"day" date NOT NULL,
	"checks" integer NOT NULL,
	"failures" integer NOT NULL,
	"latency_avg_ms" integer,
	"latency_p95_ms" integer,
	CONSTRAINT "daily_aggregates_monitor_id_day_pk" PRIMARY KEY("monitor_id","day")
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "retention_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "maintenance_ran_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "daily_aggregates" ADD CONSTRAINT "daily_aggregates_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_results_checked_at_idx" ON "check_results" USING btree ("checked_at");