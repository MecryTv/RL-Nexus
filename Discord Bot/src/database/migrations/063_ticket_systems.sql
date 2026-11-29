-- W-0156: mehrere Ticket-Systeme je Server. Siehe docs/Tickets.md.
--
-- Jedes System ist eine Zeile mit seiner Config als JSON (Name und Emoji stehen
-- mit darin). ticket_settings bleibt unverändert stehen, damit ein älterer Bot
-- weiterlaufen könnte; gelesen wird sie nicht mehr.
--
-- Die Datei darf doppelt laufen: CheckTickets führt sie zum Prüfen noch einmal aus.

CREATE TABLE IF NOT EXISTS ticket_systems (
    id         INT         NOT NULL AUTO_INCREMENT,
    guild_id   VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    -- Reihenfolge der Karten im Dashboard und in /ticket setup.
    position   INT         NOT NULL DEFAULT 0,
    config     JSON        NOT NULL,
    -- Gelöscht, aber noch mit offenen Tickets: die Zeile bleibt, bis das letzte zu ist.
    deleted_at DATETIME    NULL,
    created_at TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_ticket_systems_guild (guild_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Das bisherige System eines Servers wird sein erstes.
INSERT INTO ticket_systems (guild_id, position, config)
    SELECT s.guild_id, 0, JSON_SET(s.config, '$.name', 'Support', '$.emoji', '🎫')
    FROM ticket_settings s
    WHERE NOT EXISTS (SELECT 1 FROM ticket_systems t WHERE t.guild_id = s.guild_id);

-- Zu welchem System ein Ticket gehört und was beim Öffnen im Modal stand.
ALTER TABLE tickets
    ADD COLUMN IF NOT EXISTS system_id INT  NULL AFTER guild_id,
    ADD COLUMN IF NOT EXISTS answers   JSON NULL AFTER notes;

CREATE INDEX IF NOT EXISTS idx_tickets_system ON tickets (guild_id, system_id);

-- Bestehende Tickets gehören zum ersten System ihres Servers.
UPDATE tickets t
    JOIN (SELECT guild_id, MIN(id) AS id FROM ticket_systems WHERE deleted_at IS NULL GROUP BY guild_id) s ON s.guild_id = t.guild_id
    SET t.system_id = s.id
    WHERE t.system_id IS NULL;

-- Transcripts merken sich ihr System im JSON meta, wie schon das Thema.
UPDATE ticket_transcripts tt
    JOIN tickets t ON t.id = tt.ticket_id
    SET tt.meta = JSON_SET(tt.meta, '$.systemId', t.system_id)
    WHERE JSON_EXTRACT(tt.meta, '$.systemId') IS NULL AND t.system_id IS NOT NULL;
