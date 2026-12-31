CREATE TABLE "mf_monthly_totals" (
	"month" text NOT NULL,
	"type" text NOT NULL,
	"category" text NOT NULL,
	"amount" bigint NOT NULL,
	"raw_export_id" bigint NOT NULL,
	CONSTRAINT "mf_monthly_totals_month_type_category_pk" PRIMARY KEY("month","type","category"),
	CONSTRAINT "mf_monthly_totals_month_check" CHECK ("mf_monthly_totals"."month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "mf_monthly_totals_type_check" CHECK ("mf_monthly_totals"."type" in ('expense', 'income'))
);
--> statement-breakpoint
ALTER TABLE "mf_monthly_totals" ADD CONSTRAINT "mf_monthly_totals_raw_export_id_raw_exports_id_fk" FOREIGN KEY ("raw_export_id") REFERENCES "public"."raw_exports"("id") ON DELETE no action ON UPDATE no action;