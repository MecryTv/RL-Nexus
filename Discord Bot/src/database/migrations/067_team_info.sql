-- J-0063: Team-Info. Der Info-Kanal je Team und die Info-Nachricht des Bots darin (Bild mit Kader, Abmeldungen
-- und nächsten Matchups plus Knöpfe). Wie absence_channel_id / absence_message_id (054): wo sie steht, damit sie
-- bearbeitet statt neu gepostet wird. NULL: das Team hat keinen Info-Kanal, dann bleibt das Abmelde-Panel wie bisher.
-- Die Einstellungen (Aussehen, Texte, Knöpfe, Namensvorlagen) stehen im JSON der Modul-Einstellungen unter "info".
ALTER TABLE teams ADD COLUMN IF NOT EXISTS info_channel_id VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS info_message_id VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL;
