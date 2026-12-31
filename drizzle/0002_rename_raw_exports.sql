-- 「Museから届いた原本」だと名前からわかるように、ingestions を raw_exports に改める
ALTER TABLE ingestions RENAME TO raw_exports;--> statement-breakpoint
ALTER SEQUENCE ingestions_id_seq RENAME TO raw_exports_id_seq;--> statement-breakpoint
ALTER INDEX ingestions_pkey RENAME TO raw_exports_pkey;--> statement-breakpoint
ALTER INDEX ingestions_export_id_key RENAME TO raw_exports_export_id_key;--> statement-breakpoint
ALTER TABLE raw_exports RENAME CONSTRAINT ingestions_status_check TO raw_exports_status_check;--> statement-breakpoint
ALTER TABLE raw_exports RENAME CONSTRAINT ingestions_metadata_check TO raw_exports_metadata_check;--> statement-breakpoint
ALTER TABLE raw_exports RENAME CONSTRAINT ingestions_range_check TO raw_exports_range_check;--> statement-breakpoint
ALTER TABLE raw_exports RENAME CONSTRAINT ingestions_range_to_check TO raw_exports_range_to_check;--> statement-breakpoint
ALTER TRIGGER ingestions_protect ON raw_exports RENAME TO raw_exports_protect;--> statement-breakpoint
ALTER FUNCTION protect_ingestion() RENAME TO protect_raw_export;--> statement-breakpoint
-- エラー文の表名も改める。中身の判定は変えていない
CREATE OR REPLACE FUNCTION protect_raw_export() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'raw_exports の行は削除できません';
	END IF;
	-- 保留の承認と取り込み結果の記録で変わる列だけを許す
	OLD.status := NEW.status;
	OLD.result := NEW.result;
	IF NEW IS DISTINCT FROM OLD THEN
		RAISE EXCEPTION 'raw_exports の status と result 以外は変更できません';
	END IF;
	RETURN NEW;
END;
$$;
