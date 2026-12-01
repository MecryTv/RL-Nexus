-- Nur noch fünf Standard-Befehle, der Rest sind Vorlagen. Eigene Befehle bekommen Kategorien.
-- Läuft auch ein zweites Mal durch: Bricht die Verbindung mittendrin ab, beginnt der nächste Start von vorn.
CREATE TABLE IF NOT EXISTS categories (
    id      INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id VARCHAR(32)  NOT NULL,
    name    VARCHAR(30)  CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    PRIMARY KEY (id),
    KEY idx_categories_user (user_id),
    CONSTRAINT fk_categories FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- template: woraus der Befehl entstanden ist. Daran hängt, was er kann, nicht am Namen.
ALTER TABLE commands
    ADD COLUMN IF NOT EXISTS template    VARCHAR(25)  NULL AFTER builtin,
    ADD COLUMN IF NOT EXISTS category_id INT UNSIGNED NULL AFTER template,
    ADD CONSTRAINT fk_commands_category FOREIGN KEY IF NOT EXISTS (category_id) REFERENCES categories (id) ON DELETE SET NULL;

DELETE FROM commands WHERE builtin = 1 AND name NOT IN ('watchtime', 'followage', 'accountage', 'uptime', 'commands');
UPDATE commands SET template = name WHERE builtin = 1;
UPDATE commands SET enabled = 1 WHERE builtin = 1 AND name = 'accountage';
-- Früher auch Abos, VIPs und nur der Streamer.
UPDATE commands SET level = IF(level IN ('mod', 'owner'), 'mod', 'all');

INSERT INTO categories (user_id, name)
SELECT s.user_id, n.name
FROM streamers s
JOIN (SELECT 1 AS nr, 'Rocket League' AS name UNION ALL SELECT 2, 'Zuschauer' UNION ALL SELECT 3, 'Stream' UNION ALL SELECT 4, 'Moderation' UNION ALL SELECT 5, 'Chat') n
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.user_id = s.user_id)
ORDER BY s.user_id, n.nr;
