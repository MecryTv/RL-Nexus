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
5. **Discord:** wie beim Discord Bot. Lokal mit `--dev` gelten `DEV_CLIENT_ID` und `DEV_CLIENT_SECRET`, im Betrieb `CLIENT_ID` und `CLIENT_SECRET`, dieselben Werte wie in seiner `.env`. Rückadresse bei der Dev-Application: `http://localhost:5178/api/auth/discord/callback`, bei der echten `https://twitch.nexus-emb.de/api/auth/discord/callback`.
6. **Epic-Client** im Developer Portal: Rückadresse `http://localhost:5178/api/link/epic/callback` beim bestehenden Client ergänzen.
7. **Bot-Konto.** Ein eigenes Twitch-Konto für den Bot anlegen, dann `npm run bot:login`. Das Programm zeigt eine Adresse und einen Code, angemeldet wird im Browser mit dem Konto des Bots. Danach erneuert sich die Anmeldung selbst. Ein laufender Server merkt sie innerhalb einer Minute.
8. **Im eigenen Kanal** den Bot im Dashboard einschalten und mit `/mod <Name des Bots>` zum Moderator machen. Ohne Moderator schweigen `!watchtime` und `!followage`, von den Vorlagen `!top`, `!so` und `!clip`.

Solange etwas fehlt, läuft der Rest: ohne `EPIC_*` lässt sich kein Epic-Konto verbinden, ohne `PRIME_API_TOKEN` gibt es keine Ränge, ohne Bot-Konto bleibt der Chat still.

## Befehle

| Befehl | Was |
|---|---|
| `npm run dev` | Entwicklung auf <http://localhost:5178> (Vite, Server auf 3002) |
| `npm run build` und `npm run start:dev` | der gebaute Stand auf 5178, lokal mit der Dev-Application |
| `npm run build` und `npm start` | dasselbe mit der echten Discord-Anwendung, so wie auf dem VPS |
| `npm run demo` | erfundener Stream, ohne Discord, Twitch, Epic und Prime |
| `npm run check` | Logik und Sicherheit, ohne Netz und Datenbank |
| `npm run check:db` | gegen die Datenbank aus der `.env` |
| `npm run bot:login` | meldet das Twitch-Konto des Bots an |
| `npm run prime:measure` | Messlauf: schreibt mit, wie sich die Werte von Prime nach einem Ranked-Spiel ändern |
| `npm run typecheck`, `npm run lint` | Typen und Lint |

`npm run check` braucht weder Netz noch Datenbank. `npm run check:db` legt eigene Streamer an (`check-db-streamer`) und räumt sie wieder weg. Das Bot-Konto prüft es nur, wenn keins angemeldet ist.

## Overlay in OBS

Im Dashboard unter Overlays eine Karte anlegen, den Link kopieren und in OBS als Browserquelle einfügen, Breite 1920 und Höhe 1080. Auf einer anderen Leinwand die Quelle auswählen und mit Strg+F anpassen. Wer den Link hat, sieht das Overlay. „Neuer Link“ macht den alten ungültig. Mit „In OBS ausprobieren“ spielen Sieg, Niederlage, Aufstieg und Abstieg einmal ab.

Eigene Karten entstehen im Studio (Overlays, „Eigene Karten“). Im Overlay wählst du sie wie eine fertige Karte aus, jedes Speichern ist in OBS sofort zu sehen.

## Closed Beta

Wer hineindarf, Plätze und Grenzen stellt das Admin Dashboard unter Ballcam → Closed Beta ein. Ballcam liest das alle 15 Sekunden aus der Datenbank. `BETA`, `BETA_ROLE_IDS` und `BETA_SEATS` aus der `.env` gelten nur, bis dort zum ersten Mal gespeichert wurde.

## Aufbau

```
server/
  index.ts         Start: Einstellungen, Datenbank, Takt, Bot
  app.ts           Fastify: Sicherheit, Routen, Auslieferung von dist/
  auth/            Discord, Twitch, Zugang zur Closed Beta, Nachprüfen
  beta.ts          Einstellungen aus dem Admin Dashboard und der Herzschlag
  epic/            Epic-Anmeldung
  prime/           Ränge
  tracker/         Minutentakt: live, Session, Vergleich zweier Stände, Demo
  overlay/         Overlays, eigene Karten und die Leitung nach OBS
  commands/        Befehle, Platzhalter, Timer, Zuschauzeit
  twitch/          Twitch-API, Bot-Anmeldung, EventSub, Chat
  routes/          die API des Dashboards
  checks/          Prüfungen, darunter db/ mit Datenbank
  migrations/      Tabellen, laufen beim Start
shared/            Typen und Listen für Server und Oberfläche
src/               Oberfläche: login/, dashboard/, studio/, overlay/, cards/
docs/              Spezifikation, Plan, Entwürfe
```

Jede Minute fragt der Takt Twitch, wer live ist, und für alle mit Rocket League Prime. Aus zwei Ständen wird ein Spiel, ein Aufstieg oder ein Abstieg (`tracker/compare.ts`). Dashboard und OBS hören über Server-Sent Events zu. Der Chat kommt über EventSub (WebSocket) mit dem Konto des Bots.

## Was gespeichert wird

Streamer mit Twitch-, Discord- und Epic-Kennung, Ränge, Streams und Spiele der letzten 180 Tage, Overlays, eigene Karten und Bilder, Befehle und ihre Kategorien, Timer, Zitate. Namen aus dem Chat stehen nur im Arbeitsspeicher. Ausnahme ist die Zuschauzeit, und die nur, wenn der Streamer `!watchtime` oder `!top` einschaltet. Nach `!vergissmich` bleibt je Kanal die Twitch-ID mit dem Vermerk, dass diese Person nicht gezählt werden will.

## Vor dem Ausrollen

- Wie schnell Prime nach einem Spiel nachzieht, ist noch offen (`npm run prime:measure`, Spielende notieren). Dass die Serie ein Vorzeichen trägt, ist gemessen (`STREAK_SIGNED`).
- Spielerkennung, Aufstieg und Abstieg in einem Stream mit Rocket League prüfen, dazu Timer und `!clip` (ob `clips:edit` des Bots reicht, zeigt erst der Versuch).
- Erlaubnis für die Clips auf der Anmeldeseite (Dateien „Apoaz“) und die Regeln von Epic zu Spielaufnahmen.
- Datenschutzerklärung: Der Entwurf liegt in `docs/datenschutz-entwurf.md`, drei Punkte darin sind offen.
- Das Admin Dashboard braucht auf der Datenbank dieselben Rechte wie Ballcam (`GRANT` auf `rlnexus_twitch` für seinen Nutzer), sonst zeigt seine Seite nur einen Hinweis.
- Rückadressen bei Twitch, Discord und Epic mit `https://twitch.nexus-emb.de`, Dockerfile, Compose-Eintrag und nginx (`client_max_body_size` mindestens 2 MB, sonst scheitert das Hochladen von Bildern).
- Mehr als 100 Kanäle ohne Moderator-Status oder mehr als 900 insgesamt schafft diese Verbindung nicht. Dann Conduits mit App-Token.
