CREATE TABLE "analyses" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "analyses_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"raw_export_id" bigint NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"markdown" text NOT NULL,
	CONSTRAINT "analyses_period_key" UNIQUE("raw_export_id","period_from","period_to"),
	CONSTRAINT "analyses_period_check" CHECK ("analyses"."period_from" <= "analyses"."period_to")
);
--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_raw_export_id_raw_exports_id_fk" FOREIGN KEY ("raw_export_id") REFERENCES "public"."raw_exports"("id") ON DELETE no action ON UPDATE no action;