-- J-0072: Team-Rolle → Kader-Eintrag und Peak-DM. Eine Frage je Person und
-- Server: Wann die DM ging, ob sie ankam, ob schon eine Erinnerung ging und
-- wo die Willkommenskarten stehen (je Team eine Nachricht, damit der Bot sie
-- nach der Eingabe bearbeiten kann). Nach einem Neustart kommt so nichts
-- doppelt. Siehe docs/Teams.md.
CREATE TABLE IF NOT EXISTS team_peak_asks (
    id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
    guild_id    VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id     VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    team_ids    JSON NOT NULL,
    welcomes    JSON NOT NULL,
    channel_id  VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
    message_id  VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at  BIGINT UNSIGNED NOT NULL,
    dm_at       BIGINT UNSIGNED NULL,
    dm_failed   TINYINT(1) NOT NULL DEFAULT 0,
    reminded_at BIGINT UNSIGNED NULL,
    done_at     BIGINT UNSIGNED NULL,
    closed_at   BIGINT UNSIGNED NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_team_peak_ask (guild_id, user_id),
    KEY idx_team_peak_open (done_at, closed_at, reminded_at)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
