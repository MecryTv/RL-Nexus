# Ballcam

Der Twitch Bot von RL Nexus für Rocket-League-Streamer: Rang live in OBS und im Chat. Spezifikation und Plan liegen unter `docs/superpowers/`.

## Einrichten

1. `npm install` mit Node ab 24.16. Ältere Fassungen von Node 24 stürzen unter Windows gelegentlich beim Verbinden ab ([nodejs/node#63620](https://github.com/nodejs/node/issues/63620)).
2. **Datenbank anlegen.** Ballcam hat eine eigene Datenbank auf derselben MariaDB, nie Tabellen in `rlnexus`. In phpMyAdmin (lokal <http://localhost:8080>) als Administrator ausführen; steht in deiner `.env` ein anderer `DATABASE_USER`, den Namen anpassen:

    ```sql
    CREATE DATABASE rlnexus_twitch CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    GRANT ALL PRIVILEGES ON rlnexus_twitch.* TO 'rlnexus'@'%';
    ```

3. `.env.example` als `.env` kopieren und ausfüllen. Für die ersten Prüfungen reichen `SESSION_SECRET` und die Datenbank.
4. **Twitch-App** unter <https://dev.twitch.tv/console/apps>: Rückadresse `http://localhost:5178/api/auth/twitch/callback`, Client-Typ „Vertraulich“. Das Konto braucht Zwei-Faktor.
5. **Discord-Anwendung** (lokal reicht die Dev-Application): Rückadresse `http://localhost:5178/api/auth/discord/callback`.
6. **Epic-Client** im Developer Portal: Rückadresse `http://localhost:5178/api/link/epic/callback` beim bestehenden Client ergänzen.

## Befehle

| Befehl | Was |
|---|---|
| `npm run dev` | Entwicklung auf <http://localhost:5178> (Vite, Server auf 3002) |
| `npm run build` und `npm start` | der gebaute Stand auf 5178, so wie für OBS |
| `npm run demo` | erfundener Stream, ohne Discord, Twitch, Epic und Prime |
| `npm run check` | Logik und Sicherheit, ohne Netz und Datenbank |
| `npm run check:db` | gegen die Datenbank aus der `.env` |
| `npm run typecheck`, `npm run lint` | Typen und Lint |
