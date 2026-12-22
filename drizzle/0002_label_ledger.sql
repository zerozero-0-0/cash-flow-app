CREATE TABLE "label_ledger" (
	"content_hash" text NOT NULL,
	"seq" integer NOT NULL,
	"date" date NOT NULL,
	"institution_name" text NOT NULL,
	"account_name" text NOT NULL,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"type" text NOT NULL,
	"excluded" boolean NOT NULL,
	"labels" jsonb NOT NULL,
	CONSTRAINT "label_ledger_content_hash_seq_pk" PRIMARY KEY("content_hash","seq")
);
