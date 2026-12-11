-- Eigene Karten und Bilder aus dem Studio. Läuft auch ein zweites Mal durch.
CREATE TABLE IF NOT EXISTS cards (
    id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id    VARCHAR(32)  NOT NULL,
    name       VARCHAR(40)  NOT NULL,
    doc        MEDIUMTEXT   CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    -- Steigt mit jedem Speichern, daran merkt ein zweiter Tab, dass er veraltet ist.
    rev        INT UNSIGNED NOT NULL DEFAULT 1,
    created_at BIGINT       NOT NULL,
    updated_at BIGINT       NOT NULL,
    PRIMARY KEY (id),
    KEY idx_cards_user (user_id),
    CONSTRAINT fk_cards FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS card_images (
    image_key  CHAR(32)          CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id    VARCHAR(32)       NOT NULL,
    name       VARCHAR(60)       NOT NULL,
    type       VARCHAR(10)       NOT NULL,
    width      SMALLINT UNSIGNED NOT NULL,
    height     SMALLINT UNSIGNED NOT NULL,
    bytes      MEDIUMBLOB        NOT NULL,
    created_at BIGINT            NOT NULL,
    PRIMARY KEY (image_key),
    KEY idx_images_user (user_id),
    CONSTRAINT fk_images FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Wird die eigene Karte gelöscht, gilt wieder die fertige.
ALTER TABLE overlays
    ADD COLUMN IF NOT EXISTS card_id INT UNSIGNED NULL AFTER card,
    ADD CONSTRAINT fk_overlays_card FOREIGN KEY IF NOT EXISTS (card_id) REFERENCES cards (id) ON DELETE SET NULL;
