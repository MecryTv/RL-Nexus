-- Ballcam (W-0158). Zeitpunkte sind Millisekunden seit 1970, Twitch- und
-- Discord-IDs Text. Alles, was zu einem Streamer gehört, geht mit ihm.

CREATE TABLE streamers (
    user_id           VARCHAR(32)  NOT NULL,
    login             VARCHAR(32)  NOT NULL,
    name              VARCHAR(64)  NOT NULL,
    avatar            VARCHAR(300) NULL,
    chat_on           TINYINT(1)   NOT NULL DEFAULT 0,
    discord_id        VARCHAR(20)  NULL,
    discord_name      VARCHAR(64)  NULL,
    discord_refresh   VARCHAR(600) NULL,
    access_ok         TINYINT(1)   NOT NULL DEFAULT 1,
    access_checked_at BIGINT       NULL,
    paused_at         BIGINT       NULL,
    epic_account_id   CHAR(32)     NULL,
    epic_name         VARCHAR(64)  NULL,
    epic_linked_at    BIGINT       NULL,
    created_at        BIGINT       NOT NULL,
    last_login_at     BIGINT       NOT NULL,
    PRIMARY KEY (user_id),
    UNIQUE KEY uq_discord (discord_id),
    UNIQUE KEY uq_epic (epic_account_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Höchstens eine Zeile: das Bot-Konto. Tokens versiegelt.
CREATE TABLE bot_token (
    id      TINYINT      NOT NULL DEFAULT 1,
    user_id VARCHAR(32)  NOT NULL,
    login   VARCHAR(32)  NOT NULL,
    access  VARCHAR(600) NOT NULL,
    refresh VARCHAR(600) NOT NULL,
    scopes  VARCHAR(400) NOT NULL,
    PRIMARY KEY (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE ranks (
    user_id    VARCHAR(32) NOT NULL,
    playlist   VARCHAR(4)  NOT NULL,
    mu         DOUBLE      NOT NULL,
    mmr        INT         NOT NULL,
    tier       TINYINT     NOT NULL,
    division   TINYINT     NOT NULL,
    matches    INT         NOT NULL,
    placement  TINYINT     NOT NULL,
    streak     SMALLINT    NOT NULL,
    peak_mmr   INT         NOT NULL,
    updated_at BIGINT      NOT NULL,
    PRIMARY KEY (user_id, playlist),
    CONSTRAINT fk_ranks FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE sessions (
    id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id      VARCHAR(32)  NOT NULL,
    stream_id    VARCHAR(32)  NOT NULL,
    started_at   BIGINT       NOT NULL,
    last_seen_at BIGINT       NOT NULL,
    ended_at     BIGINT       NULL,
    PRIMARY KEY (id),
    KEY idx_sessions_user (user_id, started_at),
    CONSTRAINT fk_sessions FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Die Grundlinie: Werte beim ersten Abruf der Session.
CREATE TABLE session_start (
    session_id INT UNSIGNED NOT NULL,
    playlist   VARCHAR(4)   NOT NULL,
    mmr        INT          NULL,
    matches    INT          NOT NULL,
    PRIMARY KEY (session_id, playlist),
    CONSTRAINT fk_session_start FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- win: 1 Sieg, 0 Niederlage, NULL unbekannt. count: wie viele Spiele die Zeile meint.
CREATE TABLE matches (
    id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
    session_id     INT UNSIGNED NOT NULL,
    user_id        VARCHAR(32)  NOT NULL,
    playlist       VARCHAR(4)   NOT NULL,
    count          SMALLINT     NOT NULL,
    win            TINYINT(1)   NULL,
    mmr_before     INT          NOT NULL,
    mmr_after      INT          NOT NULL,
    tier_before    TINYINT      NOT NULL,
    tier_after     TINYINT      NOT NULL,
    division_after TINYINT      NOT NULL,
    played_at      BIGINT       NOT NULL,
    PRIMARY KEY (id),
    KEY idx_matches_session (session_id, playlist, id),
    KEY idx_matches_user (user_id, played_at),
    CONSTRAINT fk_matches_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE,
    CONSTRAINT fk_matches_user FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE overlays (
    id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id    VARCHAR(32)  NOT NULL,
    token      CHAR(43)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name       VARCHAR(40)  NOT NULL,
    card       VARCHAR(10)  NOT NULL,
    playlist   VARCHAR(4)   NOT NULL DEFAULT 'auto',
    fx_up      TINYINT(1)   NOT NULL DEFAULT 1,
    fx_down    TINYINT(1)   NOT NULL DEFAULT 1,
    only_rl    TINYINT(1)   NOT NULL DEFAULT 1,
    visible    TINYINT(1)   NOT NULL DEFAULT 1,
    created_at BIGINT       NOT NULL,
    updated_at BIGINT       NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_token (token),
    KEY idx_overlays_user (user_id),
    CONSTRAINT fk_overlays FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- aliases: Namen mit Komma dazwischen, ohne Leerzeichen.
CREATE TABLE commands (
    id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id         VARCHAR(32)  NOT NULL,
    name            VARCHAR(25)  NOT NULL,
    aliases         VARCHAR(140) NOT NULL DEFAULT '',
    builtin         TINYINT(1)   NOT NULL,
    answer          VARCHAR(400) NOT NULL,
    level           VARCHAR(5)   NOT NULL,
    cooldown_s      SMALLINT     NOT NULL,
    cooldown_user_s SMALLINT     NOT NULL,
    when_live       VARCHAR(7)   NOT NULL DEFAULT 'always',
    uses            INT UNSIGNED NOT NULL DEFAULT 0,
    enabled         TINYINT(1)   NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_commands_name (user_id, name),
    CONSTRAINT fk_commands FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE command_uses (
    session_id INT UNSIGNED NOT NULL,
    command_id INT UNSIGNED NOT NULL,
    count      INT UNSIGNED NOT NULL,
    PRIMARY KEY (session_id, command_id),
    CONSTRAINT fk_command_uses_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE,
    CONSTRAINT fk_command_uses_command FOREIGN KEY (command_id) REFERENCES commands (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- kind: 'text' oder 'count'.
CREATE TABLE placeholders (
    user_id VARCHAR(32)  NOT NULL,
    name    VARCHAR(25)  NOT NULL,
    kind    VARCHAR(5)   NOT NULL,
    value   VARCHAR(200) NOT NULL,
    PRIMARY KEY (user_id, name),
    CONSTRAINT fk_placeholders FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE quotes (
    id       INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id  VARCHAR(32)  NOT NULL,
    text     VARCHAR(300) NOT NULL,
    added_at BIGINT       NOT NULL,
    PRIMARY KEY (id),
    KEY idx_quotes_user (user_id),
    CONSTRAINT fk_quotes FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE timers (
    id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id      VARCHAR(32)  NOT NULL,
    name         VARCHAR(40)  NOT NULL,
    text         VARCHAR(400) NOT NULL,
    every_min    SMALLINT     NOT NULL,
    min_messages SMALLINT     NOT NULL,
    enabled      TINYINT(1)   NOT NULL,
    last_at      BIGINT       NULL,
    PRIMARY KEY (id),
    KEY idx_timers_user (user_id),
    CONSTRAINT fk_timers FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Zuschauzeit. opt_out: hat !vergissmich geschrieben, wird nicht mehr gezählt.
CREATE TABLE viewers (
    user_id    VARCHAR(32)  NOT NULL,
    viewer_id  VARCHAR(32)  NOT NULL,
    name       VARCHAR(64)  NOT NULL,
    minutes    INT UNSIGNED NOT NULL,
    first_seen BIGINT       NOT NULL,
    last_seen  BIGINT       NOT NULL,
    opt_out    TINYINT(1)   NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, viewer_id),
    KEY idx_viewers_top (user_id, minutes),
    CONSTRAINT fk_viewers FOREIGN KEY (user_id) REFERENCES streamers (user_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
