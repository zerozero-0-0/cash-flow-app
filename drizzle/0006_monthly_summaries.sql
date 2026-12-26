CREATE TABLE "fact_monthly_summaries" (
	"month" text NOT NULL,
	"type" text NOT NULL,
	"category" text NOT NULL,
	"amount" bigint NOT NULL,
	"ingestion_id" bigint NOT NULL,
	CONSTRAINT "fact_monthly_summaries_month_type_category_pk" PRIMARY KEY("month","type","category"),
	CONSTRAINT "fact_monthly_summaries_month_check" CHECK ("fact_monthly_summaries"."month" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "fact_monthly_summaries_type_check" CHECK ("fact_monthly_summaries"."type" in ('expense', 'income'))
);
--> statement-breakpoint
ALTER TABLE "fact_monthly_summaries" ADD CONSTRAINT "fact_monthly_summaries_ingestion_id_ingestions_id_fk" FOREIGN KEY ("ingestion_id") REFERENCES "public"."ingestions"("id") ON DELETE no action ON UPDATE no action;