CREATE TABLE "events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "events_name_key" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "event_id" bigint;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "event_review_status" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_event_review_status_check" CHECK ("transactions"."event_review_status" in ('auto', 'confirmed', 'needs_review'));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_event_check" CHECK (("transactions"."event_id" is null) = ("transactions"."event_review_status" is null));