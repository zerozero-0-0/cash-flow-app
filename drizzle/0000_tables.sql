CREATE TABLE "analyses" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "analyses_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"ingestion_id" bigint NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"markdown" text NOT NULL,
	CONSTRAINT "analyses_ingestion_id_key" UNIQUE("ingestion_id"),
	CONSTRAINT "analyses_period_check" CHECK ("analyses"."period_from" <= "analyses"."period_to")
);
--> statement-breakpoint
CREATE TABLE "bridge_transaction_labels" (
	"transaction_id" bigint NOT NULL,
	"label_id" bigint NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "bridge_transaction_labels_transaction_id_label_id_pk" PRIMARY KEY("transaction_id","label_id"),
	CONSTRAINT "bridge_transaction_labels_status_check" CHECK ("bridge_transaction_labels"."status" in ('auto', 'confirmed', 'needs_review'))
);
--> statement-breakpoint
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
CREATE TABLE "dim_labels" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dim_labels_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"parent_id" bigint,
	"is_defined" boolean NOT NULL,
	CONSTRAINT "dim_labels_name_key" UNIQUE("name"),
	CONSTRAINT "dim_labels_parent_check" CHECK ("dim_labels"."parent_id" <> "dim_labels"."id")
);
--> statement-breakpoint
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
CREATE TABLE "fact_transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "fact_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"ingestion_id" bigint NOT NULL,
	"content_hash" text NOT NULL,
	"seq" integer NOT NULL,
	"date" date NOT NULL,
	"account_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"type" text NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	CONSTRAINT "fact_transactions_key" UNIQUE("content_hash","seq"),
	CONSTRAINT "fact_transactions_type_check" CHECK ("fact_transactions"."type" in ('expense', 'income')),
	CONSTRAINT "fact_transactions_seq_check" CHECK ("fact_transactions"."seq" >= 1)
);
--> statement-breakpoint
CREATE TABLE "ingestions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ingestions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"body" text NOT NULL,
	"body_sha256" text NOT NULL,
	"result" jsonb NOT NULL,
	"export_id" text,
	"exported_at" timestamp with time zone,
	"range_from" date,
	"range_to" date,
	"script_sha256" text,
	CONSTRAINT "ingestions_status_check" CHECK ("ingestions"."status" in ('accepted', 'held', 'rejected')),
	CONSTRAINT "ingestions_metadata_check" CHECK ("ingestions"."status" = 'rejected' or ("ingestions"."export_id" is not null and "ingestions"."exported_at" is not null and "ingestions"."range_from" is not null and "ingestions"."range_to" is not null)),
	CONSTRAINT "ingestions_range_check" CHECK ("ingestions"."range_from" <= "ingestions"."range_to"),
	CONSTRAINT "ingestions_range_to_check" CHECK ("ingestions"."range_to" <= ("ingestions"."exported_at" at time zone 'Asia/Tokyo')::date)
);
--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_ingestion_id_ingestions_id_fk" FOREIGN KEY ("ingestion_id") REFERENCES "public"."ingestions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bridge_transaction_labels" ADD CONSTRAINT "bridge_transaction_labels_transaction_id_fact_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."fact_transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bridge_transaction_labels" ADD CONSTRAINT "bridge_transaction_labels_label_id_dim_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."dim_labels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dim_labels" ADD CONSTRAINT "dim_labels_parent_id_dim_labels_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."dim_labels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_monthly_summaries" ADD CONSTRAINT "fact_monthly_summaries_ingestion_id_ingestions_id_fk" FOREIGN KEY ("ingestion_id") REFERENCES "public"."ingestions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_transactions" ADD CONSTRAINT "fact_transactions_ingestion_id_ingestions_id_fk" FOREIGN KEY ("ingestion_id") REFERENCES "public"."ingestions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_transactions" ADD CONSTRAINT "fact_transactions_account_id_dim_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."dim_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_transactions" ADD CONSTRAINT "fact_transactions_category_id_dim_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."dim_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bridge_transaction_labels_label_id_idx" ON "bridge_transaction_labels" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "dim_labels_parent_id_idx" ON "dim_labels" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "fact_transactions_date_idx" ON "fact_transactions" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "ingestions_export_id_key" ON "ingestions" USING btree ("export_id") WHERE "ingestions"."status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "ingestions_status_exported_at_idx" ON "ingestions" USING btree ("status","exported_at");