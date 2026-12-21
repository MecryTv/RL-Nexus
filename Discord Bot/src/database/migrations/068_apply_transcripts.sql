-- J-0067: Transcripts von Bewerbungskanälen in der Datenbank. Eine Zeile je
-- Bewerbung, gepackt wie bei ticket_transcripts (zlib-JSON in data). Eine eigene
-- Tabelle, weil die Bewerbungs-IDs und die Ticket-IDs getrennt zählen: ein
-- gemeinsamer Schlüssel würde Transcripts vermischen. Die Anhänge liegen auf der
-- Platte unter transcripts/<server>/apply-<bewerbung>/ (wie bei Tickets).
-- Wird die Bewerbung entfernt, geht ihr Transcript mit (ON DELETE CASCADE).
-- Läuft mehrfach ohne Schaden (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS apply_transcripts (
    submission_id INT UNSIGNED NOT NULL,
    guild_id      VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    channel_name  VARCHAR(100) NOT NULL,
    -- Der Bewerber und sein Name beim Archivieren: so findet ihn das Admin Dashboard
    -- bei Auskunft und Löschung (Datenschutz), wie bei ticket_transcripts.
    opener_id     VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    opener_name   VARCHAR(100) NOT NULL,
    -- Kopf und Zahlen (ITranscriptMeta): wer, wie viele Nachrichten und Anhänge.
    meta          JSON NOT NULL,
    -- Der ganze Verlauf als zlib-gepacktes JSON (ITranscript).
    data          MEDIUMBLOB NOT NULL,
    -- Millisekunden seit 1970 (UTC), wie bei ticket_transcripts.
    closed_at     BIGINT UNSIGNED NOT NULL,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (submission_id),
    KEY idx_apply_transcript_guild (guild_id, submission_id),
    KEY idx_apply_transcript_opener (opener_id),
    CONSTRAINT fk_apply_transcript_sub FOREIGN KEY (submission_id) REFERENCES apply_submissions (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Für Liste, Zeitraum-Filter und Sortierung nach Eingang.
ALTER TABLE apply_submissions ADD INDEX IF NOT EXISTS idx_apply_sub_created (guild_id, created_at);
-- Für den Prüfer-Filter.
ALTER TABLE apply_submissions ADD INDEX IF NOT EXISTS idx_apply_sub_decider (guild_id, decided_by);
