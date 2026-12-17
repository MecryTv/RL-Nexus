-- J-0044: Tryouts im Modul RL Team-Übersicht. Eine Zeile je Tryout: wer, bei
-- welchem Team, in welchem privaten Thread und wer es eingetragen hat. ended_at
-- ist NULL, solange es läuft; beendete Zeilen bleiben als Verlauf stehen.
-- Ein laufendes Tryout je Person und Team prüft der Bot (MariaDB kennt keinen
-- Teil-Index). Der Tryout-Kanal je Team steht im JSON teams.channels (tryoutChannelId,
-- tryoutMessageId) und teams.created (tryoutChannelId): ältere Zeilen ohne das Feld lesen sich als
-- „noch kein Kanal“, der Bot legt es nach. Siehe docs/Teams.md.
CREATE TABLE IF NOT EXISTS team_tryouts (
    id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    guild_id   VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    team_id    INT UNSIGNED NOT NULL,
    user_id    VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    channel_id   VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    thread_id  VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    staff_id   VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    ended_at   BIGINT UNSIGNED NULL,
    PRIMARY KEY (id),
    KEY idx_tryout_guild (guild_id, ended_at),
    KEY idx_tryout_team (team_id, user_id, ended_at),
    KEY idx_tryout_thread (thread_id),
    CONSTRAINT fk_tryout_team FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
