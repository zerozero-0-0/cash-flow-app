-- 受信した本文は原本なので、アプリの不具合でも書き換わらないようにする
CREATE FUNCTION protect_ingestion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'ingestions の行は削除できません';
	END IF;
	-- 保留の承認と取り込み結果の記録で変わる列だけを許す
	OLD.status := NEW.status;
	OLD.result := NEW.result;
	IF NEW IS DISTINCT FROM OLD THEN
		RAISE EXCEPTION 'ingestions の status と result 以外は変更できません';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ingestions_protect BEFORE UPDATE OR DELETE ON ingestions
	FOR EACH ROW EXECUTE FUNCTION protect_ingestion();
