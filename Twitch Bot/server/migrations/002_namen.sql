-- „schon“ und „schön“ sind zwei Befehle. Namen stehen schon klein geschrieben da, also Zeichen für Zeichen vergleichen.
ALTER TABLE commands MODIFY name VARCHAR(25) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
ALTER TABLE placeholders MODIFY name VARCHAR(25) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
