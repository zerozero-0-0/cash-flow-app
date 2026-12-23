CREATE TABLE "bridge_transaction_labels" (
	"transaction_id" bigint NOT NULL,
	"label_id" bigint NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "bridge_transaction_labels_transaction_id_label_id_pk" PRIMARY KEY("transaction_id","label_id"),
	CONSTRAINT "bridge_transaction_labels_status_check" CHECK ("bridge_transaction_labels"."status" in ('auto', 'confirmed', 'needs_review'))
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
ALTER TABLE "bridge_transaction_labels" ADD CONSTRAINT "bridge_transaction_labels_transaction_id_fact_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."fact_transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bridge_transaction_labels" ADD CONSTRAINT "bridge_transaction_labels_label_id_dim_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."dim_labels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dim_labels" ADD CONSTRAINT "dim_labels_parent_id_dim_labels_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."dim_labels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bridge_transaction_labels_label_id_idx" ON "bridge_transaction_labels" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "dim_labels_parent_id_idx" ON "dim_labels" USING btree ("parent_id");