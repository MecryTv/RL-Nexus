-- J-0067: Beim Löschen einer Person nimmt das Admin Dashboard auch die gesicherten Anhänge ihrer Bewerbungen
-- (transcripts/<Server>/apply-<Nr>/ beim Bot). Die Liste steht hier, bis der Bot die Ordner gelöscht hat:
-- die Bewerbungen selbst sind dann schon weg, danach ließe sich nicht mehr feststellen, welche Ordner gemeint sind.
ALTER TABLE userdata_deletions ADD COLUMN IF NOT EXISTS apply_files TEXT NULL AFTER backup_pending;
