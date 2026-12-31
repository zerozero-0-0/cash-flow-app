CREATE TABLE "transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"raw_export_id" bigint NOT NULL,
	"content_hash" text NOT NULL,
	"occurrence_no" integer NOT NULL,
	"date" date NOT NULL,
	"account_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"type" text NOT NULL,
	"is_excluded" boolean DEFAULT false NOT NULL,
	"event_id" bigint,
	"event_review_status" text,
	CONSTRAINT "transactions_content_key" UNIQUE("content_hash","occurrence_no"),
	CONSTRAINT "transactions_type_check" CHECK ("transactions"."type" in ('expense', 'income')),
	CONSTRAINT "transactions_occurrence_no_check" CHECK ("transactions"."occurrence_no" >= 1),
	CONSTRAINT "transactions_event_review_status_check" CHECK ("transactions"."event_review_status" in ('auto', 'confirmed', 'needs_review')),
	CONSTRAINT "transactions_event_check" CHECK (("transactions"."event_id" is null) = ("transactions"."event_review_status" is null))
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_raw_export_id_raw_exports_id_fk" FOREIGN KEY ("raw_export_id") REFERENCES "public"."raw_exports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transactions_date_idx" ON "transactions" USING btree ("date");