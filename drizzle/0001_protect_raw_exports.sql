-- 受信した本文は原本なので、アプリの不具合でも書き換わらないようにする
CREATE FUNCTION protect_raw_export() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER raw_exports_protect BEFORE UPDATE OR DELETE ON raw_exports
	FOR EACH ROW EXECUTE FUNCTION protect_raw_export();
