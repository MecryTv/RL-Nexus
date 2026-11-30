# Ballcam: Twitch Bot für Rocket-League-Streamer (W-0158)

Stand 30.11.2026, zweite Fassung, Entwurf zur Freigabe. „Ballcam“ ist der Arbeitsname.

Kennzeichnung: **(Nutzer)** hat der Nutzer so gesagt oder gewählt, **(Vorschlag)** ist von Claude und kann geändert werden.

## Worum es geht

Ein Bot für Rocket-League-Streamer auf Twitch **(Nutzer)**: Er zeigt den Rang live im Stream (OBS-Overlay) und antwortet im Chat. Er soll wirklich professionell wirken und besser sein als das Overlay vom Rocket League Tracker **(Nutzer)**. Die Lücke am Markt: Seit dem 28.04.2026 ist Easy Anti-Cheat online Pflicht, die BakkesMod-Overlays laufen dort nicht mehr. Boostcast nutzt die Stats API des Spiels, läuft nur am PC und braucht eine Änderung in einer Spieldatei; von Rängen steht auf den gelesenen Seiten nichts.

Zuerst läuft alles lokal mit dem Konto des Nutzers, danach als Closed Beta mit wenigen Streamern **(Nutzer)**, später unter `twitch.nexus-emb.de` **(Nutzer)**.

## Ziele dieser Fassung

1. Wer auf der Beta-Liste steht, meldet sich mit Twitch im Dashboard an, verbindet sein Epic-Konto per Epic-Anmeldung und bekommt ohne Programm und ohne Mod ein Overlay und einen Chatbot. Auch auf der Konsole. Abgenommen wird mit dem Konto des Nutzers.
2. Das Overlay zeigt Rang, Division, MMR, Siege, Niederlagen, Serie und MMR des laufenden Streams und spielt beim Aufstieg und Abstieg die gewählten Animationen.
3. Die Session zählt von allein ab Streamstart.
4. Im Chat antworten `!rank`, `!mmr`, `!session`, `!peak` und eigene Textbefehle.
5. Startseite und Dashboard sehen aus wie Webseite und Bot-Dashboard von RL Nexus **(Nutzer)**.

## Reihenfolge (Nutzer: erst die Seite, dann der Builder)

1. Messlauf `prime:measure`, bevor der Tracker gebaut wird.
2. Grundgerüst: Server, Datenbank, Startseite, Anmeldung, Beta-Liste, Dashboard in den Farben von RL Nexus.
3. Epic-Konto, Tracker, Übersicht, Streams.
4. Overlay-Seite mit Karten und Animationen, Overlays im Dashboard anlegen und Karte wählen.
5. Chat.
6. **Später mit eigenem Entwurf:** Studio zum Einstellen der Karten (Position, Größe, Farbe, Anzeigen; erster Entwurf liegt als Dash1 vor) und der Karten-Editor (W-0159). Bis dahin gelten je Karte feste Werte.

## Nicht in dieser Fassung

- Einstellungen im Admin Dashboard (W-0160, später **(Nutzer)**)
- Studio und eigene Karten (siehe Reihenfolge, W-0159)
- Zuschauer tracken, `!rank <name>` für Fremde: nur der Streamer wird getrackt **(Nutzer)**
- andere Playlists als 1v1, 2v2 und 3v3 **(Vorschlag)**
- Vorhersagen, Clips, Stream-Markierungen, Umfragen, Kanalpunkte, Timer, Töne, Verbindung zum Discord Bot
- Stats API, BakkesMod **(Nutzer: kein BakkesMod)**
- Docker, VPS, öffentliche Adresse
- andere Sprachen als Deutsch (Antworttexte kann jeder Streamer selbst ändern)

## Was es zum Fehlschlag machen würde

- Falsche Zahlen im Stream: lieber ein alter Stand oder eine fehlende Zahl als eine erfundene.
- Fehlermeldungen oder weiße Flächen im Overlay während eines Streams.
- „Rocket League“ oder „Twitch“ im Produktnamen, Anschein von Epic- oder Twitch-Unterstützung.
- Ein Ausfall des Twitch Bots, der den Discord Bot stört, oder umgekehrt.

## Randbedingungen

- **Technik (Nutzer):** Vite, React, TypeScript, SASS. Server: Node 24 mit Fastify, Node führt TypeScript direkt aus, wie im Admin Dashboard.
- **Prime (Nutzer: Ränge über Prime wie im Discord Bot).** Am 30.11.2026 gemessen: `Matches/GetMatchHistory` antwortet für fremde Konten mit `AccessDenied`. `Skills/GetPlayersSkills` nimmt 100 PlayerIDs in einer Abfrage (437 ms). Ein Skill hat `Playlist, Mu, Sigma, Tier, Division, MMR, WinStreak, MatchesPlayed, PlacementMatchesPlayed`; `MMR` und `Mu` waren gleich. Prime spricht `QUERY` über HTTP/2, Fachfehler kommen mit HTTP 200, abgelehnter Zugang mit 401 oder 403. Keine veröffentlichten Grenzen, Zugang etwa monatlich von einer Person verlängert. Die angezeigte MMR rechnet wie der Discord Bot: `ToMMR(skill.MMR)`, also Wert × 20 + 100, gerundet. So stimmen Overlay und `/rank` überein.
- **Nicht gemessen:** wie schnell Prime nach Spielende den neuen Wert zeigt. Bis 5 Minuten bleibt der Plan, wie er ist. Dauert es länger, entscheidet der Nutzer, bevor der Tracker gebaut wird.
- **Twitch:** Chat lesen und schreiben geht mit dem Nutzertoken des Bot-Kontos über EventSub-WebSocket und Send Chat Message (`user:read:chat`, `user:write:chat`), ohne Freigabe des Kanals. Grenze je Bot-Konto: 20 Nachrichten je 30 s, als Moderator 100 je 30 s, ohne Mod 1 je Sekunde und Kanal. WebSocket: 3 Verbindungen, 300 Abos je Verbindung, Kosten höchstens 10. Höchstens 100 gleichzeitig betretene Kanäle ohne Mod. Das reicht für die Closed Beta, nicht für Hunderte Kanäle. Das Bot-Abzeichen gibt es damit nicht.
- **Namen:** Twitch lässt laut Forum seine Marke nicht in Domain- oder Produktnamen zu; die aktuellen Bedingungen waren nicht lesbar. `twitch.nexus-emb.de` ist so entschieden **(Nutzer)**. Die Adresse steht nur in `PUBLIC_URL`, ein Wechsel ist eine Zeile plus die beiden Rückadressen; verteilte OBS-Links würden dabei ungültig.
- **Epic:** Fan-Content-Regeln verbieten kommerzielle Zwecke und Epic-Marken zur Werbung. Der Test ist kostenlos. Auf der Startseite steht „Kein Produkt von Psyonix, Epic Games oder Twitch“.
- Repo-Regeln: Commits nur unter dem Konto des Nutzers, `.env` wird nie gelesen oder eingecheckt, Code im Stil 4 Leerzeichen, doppelte Anführungszeichen, lange Zeilen, kein Prettier auf bestehenden Dateien. Admin Dashboard, Webseite und Discord Bot bleiben in dieser Fassung unverändert.

## Ansätze

| Frage | Möglichkeiten | Gewählt |
|---|---|---|
| Woher kommen die Ränge | eigene Prime-Anbindung im Twitch Bot; oder über den Discord Bot (kein doppelter Code, aber jeder Neustart des Discord Bots unterbricht die Overlays) | eigene Anbindung **(Nutzer: „ja mach mal“ auf den Vorschlag)** |
| Live erkennen | eine Minutenabfrage `Get Streams` für alle; oder EventSub `stream.online`, `stream.offline`, `channel.update` | Minutenabfrage **(Vorschlag)**: liefert Live-Stand, Kategorie und Startzeit in einem Aufruf und verpasst nichts, wenn der Bot neu startet |
| Chat | EventSub-WebSocket mit Nutzertoken; oder Webhook/Conduit mit App-Token (Bot-Abzeichen, braucht öffentliche HTTPS-Adresse) | WebSocket **(Nutzer: „ja mach mal“)**, läuft auf localhost. Wechsel später an einer Stelle (`server/twitch/chat.ts`) |
| Daten zum Overlay | Server-Sent Events; oder WebSocket | Server-Sent Events **(Vorschlag)**: nur eine Richtung, der Browser verbindet von selbst neu |
| Datenbank | eigene Datenbank auf derselben MariaDB; oder Tabellen neben denen des Discord Bots | eigene Datenbank `rlnexus_twitch` auf derselben MariaDB, wie `rlnexus_backups` **(Vorschlag, geändert)**: Tabellen in `rlnexus` würden die Nutzerdaten-Prüfung des Admin Dashboards (`check-db.ts`) rot machen, und das Admin Dashboard ist jetzt nicht dran |
| Abfragetakt | 60 s solange live; alle 10 Minuten (**Nutzer:** „alle 10 min oder so“) | 60 s solange live **(Vorschlag)**, sonst höchstens alle 10 Minuten und nur auf Anfrage. Bei 10 Minuten fielen oft zwei Spiele in einen Abruf |

## Aufbau

```
Twitch Bot/
  server/            Fastify, Node führt TypeScript aus
    index.ts app.ts config.ts db.ts seal.ts limits.ts
    migrations/      001_start.sql
    auth/            Twitch-Anmeldung, Sitzung, Beta-Liste
    epic/            Epic-Anmeldung (nach Discord Bot/src/utils/epicLogin.ts)
    prime/           HTTP/2-Client, Skills lesen
    tracker/         Minutentakt, Sitzungen, Vergleich vorher/nachher
    twitch/          Helix, Bot-Token, EventSub-Chat
    commands/        eingebaute und eigene Befehle, Platzhalter
    overlay/         SSE je Overlay
    routes/
    checks/
  shared/            Typen, Ränge, Playlists, Karten
  src/               React
    site/            Startseite
    dashboard/       Dashboard
    overlay/         Einstieg overlay.html (eigener, kleiner Build-Einstieg)
    cards/           die acht Karten, in Dashboard und Overlay dieselben Bausteine
    styles/          _tokens.scss, _mixins.scss nach der Webseite
  docs/
```

Zwei Vite-Einstiege, damit OBS nicht das ganze Dashboard lädt. Die öffentliche Adresse ist lokal immer `http://localhost:5178` (5173, 5174, 5176, 5177 und 5180 sind belegt):

- `npm run dev`: Vite auf 5178, Server auf 3002, Vite reicht `/api` und `/o` weiter.
- `npm run build` und `npm start`: der Server selbst auf 5178 mit dem gebauten Stand. So wird in OBS getestet und abgenommen, ohne Fehlerbild von Vite im Stream.

### Aussehen

Nach Entwurf 2 (`Web2`, works W-0158). Farben, Schriften, abgeschnittene Ecken, Kanten, Knöpfe und Hintergrund wie `Webseite/src/styles` und das Bot-Dashboard: Rot `#ff1e2d` als Hausfarbe, Blau `#00afff` als zweiter Ton, Grund `#050608`. Nur Rangname, Abzeichen und die Karten selbst tragen die Farbe des Rangs. Dashboard mit schmaler Leiste links wie im Bot-Dashboard. Marke: N-Logo mit „Ball**cam**“ und „by RL Nexus“. Handybreite ohne Querscrollen.

### Anmeldung und Closed Beta

1. „Mit Twitch anmelden“: Authorization Code Flow **ohne Scopes**. Der Server holt Nutzer-ID, Login, Anzeigename und Bild, dann widerruft er den Token. Es werden keine Twitch-Tokens von Streamern gespeichert.
2. Steht der Login in `beta`? Nein: Seite „Du stehst noch nicht auf der Liste“, nichts wird gespeichert. Beim ersten Login wird die Nutzer-ID an den Eintrag geheftet, ab dann zählt die ID (Umbenennen schadet nicht).
3. Sitzung als versiegeltes Cookie (AES-256-GCM wie `Admin Dashboard/server/session.ts`, eigener Schlüssel-Präfix), 12 Stunden, HttpOnly, SameSite=Lax, im Betrieb Secure. Jede Anfrage prüft die Beta-Liste neu.
4. Verwalten ohne Admin Dashboard: `npm run beta -- add <login>`, `list`, `remove <login>`. `remove` fragt nach und löscht dann auch alle Daten dieses Streamers **(Vorschlag)**; so blockiert kein entfernter Streamer sein Epic-Konto.

### Epic-Konto

Wie `/rank link` im Discord Bot: Anmeldung bei Epic, Scope `basic_profile`, der Zugang wird verworfen, gespeichert werden Konto-ID und Name. Ein Epic-Konto gehört genau einem Twitch-Konto. Wechseln geht jederzeit, mit `prompt=login` **(Vorschlag: keine Sperre von 3 Tagen, hier hängen keine Rollen daran)**. Beim Wechsel werden Ränge und Höchststände gelöscht und eine laufende Session beginnt mit dem neuen Konto neu; beendete Streams bleiben. Unabhängig von den Discord-Verknüpfungen in `player_accounts` **(Vorschlag)**.

### Was die Zahlen bedeuten (Vorschlag)

Alles bezieht sich auf **eine Playlist und den laufenden Stream**: Siege, Niederlagen, Serie und „MMR heute“ einer Karte gelten für die Playlist, die sie zeigt.

- **Angezeigte Playlist:** „Automatisch“ ist die zuletzt in der Session gespielte von 1v1, 2v2, 3v3; vorher die mit den meisten Spielen. Ist eine Playlist fest gewählt, spielt die Karte nur deren Ereignisse ab.
- **MMR heute** = MMR jetzt minus MMR beim Start der Session in dieser Playlist (gespeichert je Session und Playlist). Eine Summe der Spiele wird nicht gebildet.
- **Serie** = Siege oder Niederlagen in Folge in dieser Session und Playlist.
- **Chat:** `!rank`, `!session` und `!peak` nehmen die angezeigte Playlist, `!mmr` alle drei. Ohne laufenden Stream geben die Session-Platzhalter „–“.
- **Höchststand:** der höchste von Ballcam gesehene Wert je Playlist, im Text „seit du Ballcam benutzt“.

### Minutentakt (tracker)

Alle 60 Sekunden, nie zwei gleichzeitig:

1. `Get Streams` für alle Streamer mit Beta-Eintrag und Epic-Konto (100 je Aufruf).
2. Sitzungen öffnen und schließen. Offline länger als 15 Minuten schließt die Sitzung, ein Abbruch davor zählt als derselbe Stream, auch mit neuer Stream-ID. `ended_at` ist der letzte Zeitpunkt, an dem live gesehen.
3. Für alle, die live sind **und** deren Kategorie Rocket League ist (Helix-ID beim Start über den Namen „Rocket League“ ermittelt, ersatzweise 30921): ein `GetPlayersSkills` je 100 Spieler.
4. Vergleich je Playlist (10, 11, 13), Spiele eintragen, Ränge speichern, Overlays benachrichtigen.

**Grundlinie:** Der erste erfolgreiche Abruf einer Session ist die Grundlinie und erzeugt kein Spiel. Danach wird in derselben Session immer verglichen, auch nach einer Pause in einer anderen Kategorie, einem Prime-Ausfall oder einem Neustart des Servers, denn `MatchesPlayed` zählt genau. Jeder Abruf während einer Session, auch der durch einen Chat-Befehl, läuft durch denselben Vergleich. Außerhalb einer Session werden nur die Ränge gespeichert.

**Vergleich.** Δn = neue minus alte `MatchesPlayed`.

| Fall | Folge |
|---|---|
| Δn = 0 | kein Spiel, MMR und Rang trotzdem übernehmen |
| Δn < 0 | neue Saison: neue Grundlinie für diese Playlist, auch für „MMR heute“ |
| Δn = 1 | ein Spiel: Sieg bei steigendem Wert, Niederlage bei fallendem, bei gleichem Wert Ergebnis unbekannt |
| Δn ≥ 2 | Sind laut `WinStreak` alle gewonnen (≥ Δn) oder alle verloren (≤ −Δn), zählen sie so. Sonst ein Eintrag „Δn Spiele“ mit der gesamten MMR-Änderung und unbekanntem Ergebnis: er zählt nicht zu Siegen und Niederlagen, unterbricht die Serie, löst keine Sieg- oder Niederlage-Animation aus |

Zeigt der Messlauf, dass `WinStreak` bei Niederlagen nicht negativ wird, entfällt die Regel und Δn ≥ 2 ist immer unbekannt. Vor 10 Platzierungsspielen gilt „Unranked“, wie im Discord Bot.

**Aufstieg und Abstieg:** Δn ≥ 1, alter und neuer Rang (`Tier`) größer 0, Platzierung vorher schon abgeschlossen, `Tier` hat sich geändert. Die Division allein ändert nur die Segmente.

### Prime

Transport nach `Discord Bot/src/services/PrimeService.ts`: eine HTTP/2-Verbindung, `unref` in Ruhe, 10 s Timeout, Fehlerarten. PlayerID ist `Epic|<Konto-ID>|0`; den Resolver braucht nur das Messskript. Scheitert ein Abruf, bleibt der letzte Stand, nächster Versuch im nächsten Takt; ein 429 oder 503 überspringt zwei Takte. Bei abgelehntem Zugang (401, 403) einmal je Stunde eine Zeile im Log. Die DM an die Developer schickt weiter nur der Discord Bot **(Vorschlag)**. Das Overlay zeigt keinen Fehler, das Dashboard zeigt „Ränge zuletzt um 18:42 geholt“ und ab 5 Minuten eine Warnung.

### Chat

- Das Bot-Konto wird einmal angemeldet: `npm run bot:login` (Device Code Flow, Scopes `user:read:chat user:write:chat user:read:moderated_channels`). Token und Refresh-Token liegen verschlüsselt in der Datenbank, werden bei 401 erneuert und stündlich geprüft (Vorschrift von Twitch). Ist der Refresh-Token ungültig, läuft alles außer dem Chat weiter und das Dashboard meldet „Bot gerade nicht angemeldet“.
- Je Streamer mit eingeschaltetem Bot ein Abo `channel.chat.message`. Verbindungsverlust, `session_reconnect` und Keepalive nach Twitch-Doku. Nachrichten während eines Verbindungsverlusts gehen verloren, das ist hinnehmbar.
- Antworten als Antwort auf die Nachricht. Je Befehl und Kanal eine Pause, dazu eine Sendebremse (20 je 30 s über alle Kanäle, als Mod in diesem Kanal 100). Was darüber liegt, entfällt ohne Nachholen.
- Befehle auch offline: Ist der Stand älter als 10 Minuten, holt der Server ihn einmal, höchstens ein Abruf je Streamer in 10 Minuten.
- Bot-eigene Nachrichten lösen nie Befehle aus.
- Platzhalter `{name} {playlist} {rang} {division} {mmr} {mmr.1v1} {mmr.2v2} {mmr.3v3} {heute} {siege} {niederlagen} {serie} {dauer} {peak}`. `{rang}` ist ohne Platzierung „Unranked (Platzierung 3/10)“, `{division}` ist „Div IV“ und bei Unranked und Supersonic Legend leer, `{mmr}` ohne Wert „–“, nie 0. Doppelte Leerzeichen und „ ,“ werden geglättet. Unbekannte Platzhalter bleiben stehen. Antworten höchstens 400 Zeichen, führendes `/` oder `.` wird abgelehnt, Zeilenumbrüche werden Leerzeichen.
- `!session` ohne laufende Session: „Gerade läuft kein Stream.“

### Overlay

- `/o/<token>`: durchsichtige Seite für eine Browserquelle mit 1920 × 1080. Token 32 Zufallsbytes, im Dashboard erneuerbar. Wer ihn hat, sieht das Overlay, sonst nichts. Keine Cookies, `Referrer-Policy: no-referrer`, der Token erscheint in keinem Log.
- `GET /api/overlay/<token>/events` (SSE): beim Verbinden der ganze Zustand, danach `state` bei Änderungen und `event` bei Sieg, Niederlage, Aufstieg, Abstieg. Ein Wechsel der Karte kommt sofort an, ohne OBS neu zu laden. Alle 25 Sekunden ein Kommentar gegen Abbrüche.
- **Acht Karten:** Band (Standard **(Nutzer)**), Rahmen, Kacheln, Spielerkarte, Ring, Kamerarahmen, Fahne, Schlicht. Aussehen nach Entwurf, jede ein React-Baustein mit fester Größe.
- **In dieser Fassung einstellbar je Overlay:** Name, Karte, Playlist (Automatisch, 1v1, 2v2, 3v3), Aufstieg und Abstieg an oder aus, nur bei Rocket League zeigen. Position und Größe sind je Karte fest (Band unten links, Kamerarahmen oben links, Fahne und Spielerkarte links mittig, sonst unten links). Alles Weitere kommt mit dem Studio.
- **Sichtbar** ist die Karte, wenn der Streamer nicht live ist (zum Einrichten in OBS) oder live in Rocket League. Live in einer anderen Kategorie blendet sie aus, sofern die Option an ist.
- Aufstieg und Abstieg wie in Runde 2 **(Nutzer: gefallen)**, Dauer 5 Sekunden. Kommen zwei kurz nacheinander, läuft die zweite danach. `prefers-reduced-motion` gilt im Dashboard und auf der Startseite, nicht im Overlay (OBS).
- Kein Wert vorhanden: „Unranked“ mit „Platzierung 3/10“ oder ohne Zahl, nie 0 MMR.

### Dashboard

Seiten nach Entwurf 2: Einrichtung in vier Schritten, Übersicht, Overlays, Chat, Streams, Konto. Übersicht mit Rang-Band, MMR-Verlauf des Streams in der angezeigten Playlist, letzten Spielen aller drei Playlists, drei Playlist-Kacheln und dem Zustand der Verbindungen. Änderungen speichern sofort, mit „Gespeichert“. Übersicht und Overlay-Vorschau bekommen neue Werte über SSE (`/api/me/events`). Offline zeigt die Übersicht den letzten Stream und „Gerade nicht live“. Die Streams-Seite nennt Siege, Niederlagen und MMR je Playlist.

### Daten

Datenbank `rlnexus_twitch`, Migrationen in `migrations`:

| Tabelle | Inhalt |
|---|---|
| `beta` | login (eindeutig), user_id, added_at |
| `streamers` | user_id, login, name, avatar, chat_on, epic_account_id (eindeutig), epic_name, epic_linked_at, created_at, last_login_at |
| `bot_token` | eine Zeile: user_id, login, Token und Refresh-Token verschlüsselt, scopes |
| `ranks` | user_id + playlist: mu, mmr, tier, division, matches, placement, streak, peak_mmr, updated_at |
| `sessions` | id, user_id, stream_id, started_at, last_seen_at, ended_at |
| `session_start` | session_id + playlist: mmr, matches |
| `matches` | id, session_id, user_id, playlist, count, win (leer = unbekannt), mmr_before, mmr_after, tier_before, tier_after, division_after, played_at |
| `overlays` | id, user_id, token (eindeutig), name, card, playlist, fx_up, fx_down, only_rl, created_at, updated_at |
| `commands` | id, user_id, name, builtin, answer, cooldown_s, enabled |

„Konto löschen“ entfernt alle Zeilen des Nutzers außer dem Beta-Eintrag. Streams und Spiele werden nach 180 Tagen gelöscht **(Vorschlag)**.

### Grenzen (Vorschlag, in `server/limits.ts`, später im Admin Dashboard)

Beta-Plätze 20, Overlays je Streamer 5, eigene Befehle 25, Befehlsname 2 bis 25 Zeichen (`a-z0-9_`), Antwort 400 Zeichen, Pause 5 bis 600 s (Standard 10), SSE-Verbindungen je Overlay 5, API 120 Anfragen je Minute und IP.

### Sicherheit

Eigene Geheimnisse in der eigenen `.env` (`SESSION_SECRET` nicht aus dem Discord Bot). Ändernde Routen nur mit gleicher Herkunft (`Origin` geprüft) und Sitzung; jede Route prüft, dass Overlay, Befehl oder Session dem Angemeldeten gehört. Eingaben aus Formularen, Chat, Twitch und Prime werden geprüft. OAuth mit `state` im Cookie, einmalig, 10 Minuten. CSP ohne fremde Skripte, Bilder nur eigene und `static-cdn.jtvnw.net`. Im Log keine Tokens, Codes, Overlay-Adressen.

### Wenn etwas ausfällt

| Ausfall | Verhalten |
|---|---|
| Prime | letzter Stand bleibt, Dashboard warnt, keine Ergebnisse erfunden |
| Twitch Helix | Takt überspringt, Sessions bleiben offen (15-Minuten-Frist zählt nur bei erfolgreicher Antwort) |
| EventSub | Chat schweigt, verbindet neu, Overlay läuft weiter |
| Datenbank | Server startet nicht ohne sie; fällt sie im Betrieb weg, behält das Overlay seinen Zustand, Anfragen antworten mit 503 |
| Server-Neustart | Overlays verbinden von selbst neu, Session läuft weiter |

## Prüfungen

- `npm run check`: Vergleich (alle Fälle der Tabelle, Saisonwechsel), Aufstieg/Abstieg, Session-Grenzen, MMR heute, Serie, Befehle und Platzhalter, Versiegeln, Eingaben, Antworten von Prime und Twitch mit Attrappen
- `npm run check:db`: Migration, Epic-Eindeutigkeit, Konto löschen, Beta-Liste, gegen die lokale Datenbank
- `npm run typecheck`, `npm run lint` (oxlint), `npm run build`
- `npm run prime:measure -- <Epic-Name>`: fragt alle 5 Sekunden ab, bis sich nach einem echten Spiel ein Wert ändert, und schreibt Zeiten sowie `WinStreak` vorher und nachher auf. Der Nutzer spielt dafür ein Ranked-Spiel.
- `npm run demo`: spielt einen erfundenen Stream ab (Spiele, Aufstieg, Abstieg, Kategoriewechsel), damit Dashboard und Overlay ohne Twitch, Epic und Prime zu sehen sind
- Sichtprüfung mit Playwright in 1440, 1024 und 390, Overlay in 1920 × 1080

Fertig ist die Fassung, wenn die Prüfungen grün sind, der Demo-Stream in OBS richtig läuft und der Nutzer sich mit seinem Konto angemeldet, Epic verbunden, ein echtes Spiel im Overlay und eine Antwort auf `!rank` in seinem Chat gesehen hat.

## Was der Nutzer selbst einrichtet

1. Twitch-Konto für den Bot (Name etwa `ballcam`) mit Zwei-Faktor, dazu eine Twitch-App unter dev.twitch.tv mit Rückadresse `http://localhost:5178/api/auth/twitch/callback`. Client-ID und Secret in `Twitch Bot/.env`.
2. Im Epic Developer Portal die Rückadresse `http://localhost:5178/api/link/epic/callback` am bestehenden Client ergänzen, Client-ID und Secret in `Twitch Bot/.env`.
3. `PRIME_API_TOKEN`, Datenbank-Zugang und `SESSION_SECRET` in `Twitch Bot/.env` (Vorlage `.env.example`). Datenbank `rlnexus_twitch` anlegen und dem Datenbanknutzer Rechte darauf geben; die zwei SQL-Zeilen stehen in der README.
4. Vor dem Ausrollen: dieselben Rückadressen mit `https://twitch.nexus-emb.de`.
5. Bevor andere Streamer dazukommen: beim Prime-Betreiber nachfragen, ob ein öffentlicher Bot in Ordnung ist, die Twitch-Bedingungen zur Adresse prüfen und die Datenschutzerklärung ergänzen (Text vom Nutzer, nicht von Claude).

## Dem Ausführenden überlassen

Dateischnitt im Einzelnen, Namen von Routen, genaue SQL-Typen, Bau der Karten in SCSS-Modulen, Bilder der Ränge (aus `Discord Bot/src/images/default/rocketleague/rlranks`, verkleinert als WebP), Schriften (Oxanium, Rajdhani, Orbitron über `@fontsource` wie im Admin Dashboard), Aufbau der Attrappen.
