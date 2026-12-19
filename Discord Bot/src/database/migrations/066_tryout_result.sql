-- J-0055: Ein Tryout endet mit einem Ergebnis. result: accepted (Übernommen), rejected (Abgelehnt)
-- oder cancelled (Abgebrochen); reason ist der freie Grund (höchstens 500 Zeichen), ended_by wer beendet
-- hat. Bei Zeilen von vor 066 bleiben alle drei NULL: sie zählen im Verlauf als „beendet ohne Ergebnis“.
-- Der Index gehört zum Verlauf (/tryout history: je Server, Person und Ende).
--
-- Die Datei darf doppelt laufen (ADD ... IF NOT EXISTS): beim zweiten Mal passiert nichts.
-- Siehe docs/Teams.md.

ALTER TABLE team_tryouts
    ADD COLUMN IF NOT EXISTS result   VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER ended_at,
    ADD COLUMN IF NOT EXISTS reason   VARCHAR(500) NULL AFTER result,
    ADD COLUMN IF NOT EXISTS ended_by VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER reason,
    ADD KEY IF NOT EXISTS idx_tryout_history (guild_id, user_id, ended_at);
