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
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_ingestion_id_ingestions_id_fk" FOREIGN KEY ("ingestion_id") REFERENCES "public"."ingestions"("id") ON DELETE no action ON UPDATE no action;