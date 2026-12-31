CREATE TABLE "raw_exports" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "raw_exports_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"body" text NOT NULL,
	"body_sha256" text NOT NULL,
	"result" jsonb NOT NULL,
	"export_id" text,
	"exported_at" timestamp with time zone,
	"range_from" date,
	"range_to" date,
	CONSTRAINT "raw_exports_status_check" CHECK ("raw_exports"."status" in ('accepted', 'held', 'rejected')),
	CONSTRAINT "raw_exports_metadata_check" CHECK ("raw_exports"."status" = 'rejected' or ("raw_exports"."export_id" is not null and "raw_exports"."exported_at" is not null and "raw_exports"."range_from" is not null and "raw_exports"."range_to" is not null)),
	CONSTRAINT "raw_exports_range_check" CHECK ("raw_exports"."range_from" <= "raw_exports"."range_to"),
	CONSTRAINT "raw_exports_range_to_check" CHECK ("raw_exports"."range_to" <= ("raw_exports"."exported_at" at time zone 'Asia/Tokyo')::date)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "raw_exports_export_id_key" ON "raw_exports" USING btree ("export_id") WHERE "raw_exports"."status" <> 'rejected';