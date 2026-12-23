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
	CONSTRAINT "ingestions_status_check" CHECK ("ingestions"."status" in ('accepted', 'held', 'rejected')),
	CONSTRAINT "ingestions_metadata_check" CHECK ("ingestions"."status" = 'rejected' or ("ingestions"."export_id" is not null and "ingestions"."exported_at" is not null and "ingestions"."range_from" is not null and "ingestions"."range_to" is not null)),
	CONSTRAINT "ingestions_range_check" CHECK ("ingestions"."range_from" <= "ingestions"."range_to"),
	CONSTRAINT "ingestions_range_to_check" CHECK ("ingestions"."range_to" <= ("ingestions"."exported_at" at time zone 'Asia/Tokyo')::date)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ingestions_export_id_key" ON "ingestions" USING btree ("export_id") WHERE "ingestions"."status" <> 'rejected';