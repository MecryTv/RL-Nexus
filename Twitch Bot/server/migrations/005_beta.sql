-- Was das Admin Dashboard zur Beta einstellt (W-0160). Es schreibt hier, Ballcam liest alle 15 Sekunden.
-- Läuft auch ein zweites Mal durch.
CREATE TABLE IF NOT EXISTS beta_settings (
    -- Es gibt nur eine Zeile. Fehlt sie, gilt, was in der .env und in limits.ts steht.
    id         TINYINT UNSIGNED  NOT NULL DEFAULT 1,
    mode       VARCHAR(6)        NOT NULL,
    seats      SMALLINT UNSIGNED NOT NULL,
    roles      TEXT              NOT NULL,
    limits     TEXT              NOT NULL,
    updated_by VARCHAR(100)      NULL,
    updated_at BIGINT            NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_beta_settings CHECK (id = 1)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Von Hand: allowed kommt ohne Rolle hinein, blocked nie.
CREATE TABLE IF NOT EXISTS beta_people (
    id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind       VARCHAR(7)   NOT NULL,
    discord_id VARCHAR(20)  CHARACTER SET ascii COLLATE ascii_bin NULL,
    twitch_id  VARCHAR(32)  CHARACTER SET ascii COLLATE ascii_bin NULL,
    name       VARCHAR(64)  NOT NULL,
    note       VARCHAR(100) NOT NULL DEFAULT '',
    by_name    VARCHAR(100) NOT NULL,
    at         BIGINT       NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_people_discord (discord_id),
    UNIQUE KEY uq_people_twitch (twitch_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Woran das Admin Dashboard sieht, dass Ballcam läuft und was gerade gilt.
CREATE TABLE IF NOT EXISTS heartbeat (
    id         TINYINT UNSIGNED NOT NULL DEFAULT 1,
    at         BIGINT           NOT NULL,
    started_at BIGINT           NOT NULL,
    version    VARCHAR(20)      NOT NULL,
    settings   TEXT             NOT NULL,
    bot_login  VARCHAR(25)      NULL,
    twitch_ok  TINYINT(1)       NOT NULL,
    -- NULL: noch nicht gefragt.
    prime_ok   TINYINT(1)       NULL,
    -- Kanäle, in denen der Bot Moderator ist.
    mods       TEXT             NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_heartbeat CHECK (id = 1)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- held_at: im Admin Dashboard angehalten. access_role: worüber der Zugang kam.
ALTER TABLE streamers
    ADD COLUMN IF NOT EXISTS access_role VARCHAR(60)  NULL AFTER access_ok,
    ADD COLUMN IF NOT EXISTS held_at     BIGINT       NULL AFTER paused_at,
    ADD COLUMN IF NOT EXISTS held_by     VARCHAR(100) NULL AFTER held_at;
