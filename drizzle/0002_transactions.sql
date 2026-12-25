CREATE TABLE "dim_accounts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dim_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"institution_name" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "dim_accounts_key" UNIQUE("institution_name","name")
);
--> statement-breakpoint
CREATE TABLE "dim_categories" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dim_categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"category" text NOT NULL,
	"subcategory" text NOT NULL,
	CONSTRAINT "dim_categories_key" UNIQUE("category","subcategory")
);
--> statement-breakpoint
CREATE TABLE "fact_transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "fact_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"ingestion_id" bigint NOT NULL,
	"content_hash" text NOT NULL,
	"occurrence_no" integer NOT NULL,
	"date" date NOT NULL,
	"account_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"type" text NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	CONSTRAINT "fact_transactions_key" UNIQUE("content_hash","occurrence_no"),
	CONSTRAINT "fact_transactions_type_check" CHECK ("fact_transactions"."type" in ('expense', 'income')),
	CONSTRAINT "fact_transactions_occurrence_no_check" CHECK ("fact_transactions"."occurrence_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "fact_transactions" ADD CONSTRAINT "fact_transactions_ingestion_id_ingestions_id_fk" FOREIGN KEY ("ingestion_id") REFERENCES "public"."ingestions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_transactions" ADD CONSTRAINT "fact_transactions_account_id_dim_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."dim_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_transactions" ADD CONSTRAINT "fact_transactions_category_id_dim_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."dim_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fact_transactions_date_idx" ON "fact_transactions" USING btree ("date");