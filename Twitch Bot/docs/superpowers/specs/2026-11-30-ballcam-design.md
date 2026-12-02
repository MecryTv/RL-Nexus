# Ballcam: Twitch Bot für Rocket-League-Streamer (W-0158)

Stand 30.11.2026, fünfte Fassung, Entwurf zur Freigabe. „Ballcam“ ist der Arbeitsname.

Kennzeichnung: **(Nutzer)** hat der Nutzer so gesagt oder gewählt, **(Vorschlag)** ist von Claude und kann geändert werden.

## Worum es geht

Ein Bot für Rocket-League-Streamer auf Twitch **(Nutzer)**: Er zeigt den Rang live im Stream (OBS-Overlay) und antwortet im Chat. Er soll wirklich professionell wirken und besser sein als das Overlay vom Rocket League Tracker **(Nutzer)**. Die Lücke am Markt: Seit dem 28.04.2026 ist Easy Anti-Cheat online Pflicht, die BakkesMod-Overlays laufen dort nicht mehr. Boostcast nutzt die Stats API des Spiels, läuft nur am PC und braucht eine Änderung in einer Spieldatei; von Rängen steht auf den gelesenen Seiten nichts.

Zuerst läuft alles lokal mit dem Konto des Nutzers, danach als Closed Beta mit wenigen Streamern **(Nutzer)**, später unter `twitch.nexus-emb.de` **(Nutzer)**.

## Ziele dieser Fassung

1. Wer Zugang zur Beta hat, meldet sich mit Discord und Twitch im Dashboard an, verbindet sein Epic-Konto per Epic-Anmeldung und bekommt ohne Programm und ohne Mod ein Overlay und einen Chatbot. Auch auf der Konsole. Abgenommen wird mit dem Konto des Nutzers.
2. Das Overlay zeigt Rang, Division, MMR, Siege, Niederlagen, Serie und MMR des laufenden Streams und spielt beim Aufstieg und Abstieg die gewählten Animationen.
3. Die Session zählt von allein ab Streamstart.
4. Im Chat antworten fünf Standard-Befehle und alles, was der Streamer selbst einrichtet: aus 19 Vorlagen (Rang, Session, Shoutout, Clip und mehr) oder leer, mit Platzhaltern. Dazu schreiben Timer **(Nutzer)**.
5. Das Dashboard orientiert sich an Moobot, Nightbot, StreamElements und Co, nur deutlich besser und moderner **(Nutzer)**, in den Farben von Webseite und Bot-Dashboard **(Nutzer)**.

## Reihenfolge (Nutzer: erst die Seite, dann der Builder)

1. Messlauf `prime:measure`, bevor der Tracker gebaut wird.
2. Grundgerüst: Server, Datenbank, Anmeldeseite mit Discord-Prüfung und Twitch, Dashboard.
3. Epic-Konto, Tracker, Übersicht, Streams.
4. Overlay-Seite mit Karten und Animationen, Overlays im Dashboard anlegen und Karte wählen.
5. Chat: Befehle, Timer, Aktivität.
6. Karten-Studio für eigene Karten (W-0159, siehe „Karten-Studio“). Die acht fertigen Karten bleiben, wie sie sind **(Nutzer)**.

## Nicht in dieser Fassung

- eine eigene Webseite: die Adresse führt direkt zur Anmeldung und ins Dashboard **(Nutzer)**
- Ränge von Zuschauern, `!rank <name>` für Fremde: nur der Streamer wird getrackt **(Nutzer)**. Die Zuschauzeit ist davon ausgenommen, weil `!watchtime` gewünscht ist **(Nutzer)**
- andere Playlists als 1v1, 2v2 und 3v3 **(Vorschlag)**
- Spamfilter, Zugang für Moderatoren zum Dashboard, Gewinnspiele, Vorhersagen, Clips, Stream-Markierungen, Umfragen, Kanalpunkte, Töne, Verbindung zum Discord Bot (Reihenfolge danach entscheidet der Nutzer)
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
- **Epic:** Fan-Content-Regeln verbieten kommerzielle Zwecke und Epic-Marken zur Werbung. Der Test ist kostenlos. Auf der Anmeldeseite steht „Kein Produkt von Psyonix, Epic Games oder Twitch“.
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
    auth/            Discord-Prüfung, Twitch-Anmeldung, Sitzung
    epic/            Epic-Anmeldung (nach Discord Bot/src/utils/epicLogin.ts)
    prime/           HTTP/2-Client, Skills lesen
    tracker/         Minutentakt, Sitzungen, Vergleich vorher/nachher
    twitch/          Helix, Bot-Token, EventSub-Chat
    commands/        eingebaute und eigene Befehle, Timer, Platzhalter
    overlay/         SSE je Overlay
    routes/
    checks/
  shared/            Typen, Ränge, Playlists, Karten
  src/               React
    login/           Anmeldeseite
    dashboard/       Dashboard
    overlay/         Einstieg overlay.html (eigener, kleiner Build-Einstieg)
    cards/           die acht Karten, in Dashboard und Overlay dieselben Bausteine
    styles/          _tokens.scss, _mixins.scss nach der Webseite
  docs/
```

Zwei Vite-Einstiege, damit OBS nicht das ganze Dashboard lädt. Die öffentliche Adresse ist lokal immer `http://localhost:5178` (5173, 5174, 5176, 5177 und 5180 sind belegt):

- `npm run dev`: Vite auf 5178, Server auf 3002, Vite reicht `/api` und `/o` weiter.
- `npm run build` und `npm start`: der Server selbst auf 5178 mit dem gebauten Stand. So wird in OBS getestet und abgenommen, ohne Fehlerbild von Vite im Stream.

### Was aus dem Bestand kommt (Nutzer: das Rad nicht neu erfinden)

Übernommen wird als Kopie in den Ordner „Twitch Bot“, angepasst und mit Quelle im Kopfkommentar. Ein gemeinsames Paket gibt es nicht: die vier Projekte werden getrennt gebaut und ausgerollt **(Vorschlag)**.

| Wofür | Vorlage |
|---|---|
| Farben, Schriften, Mixins | `Webseite/src/styles/_tokens.scss`, `_mixins.scss`, `_base.scss`, Hintergrund `components/layout/Backdrop` |
| Knopf, Panel, Schalter, Segmente, Feld, Reiter, Badge, Kopieren, Rückfrage, Seitenblatt | `Admin Dashboard/src/components/` (`Button`, `Panel`, `Switch`, `Segmented`, `Field`, `PageTabs`, `Badge`, `CopyText`, `ConfirmDialog`, `SidePanel`) |
| Suche samt rechter Umschalttaste | `Admin Dashboard/src/nav/search.ts` (`ShiftTap`), `components/NavSearch`, Sortierung wie `Discord Bot/src/dashboard/client/core/NavSearch.ts` |
| Platzhalter als eine Liste für Server und Oberfläche, mit Abgleich in der Prüfung | `Discord Bot/src/constants/Placeholders.ts` und `dashboard/client/constants/Placeholders.ts` |
| Prime, Ränge, Playlists | `Discord Bot/src/services/PrimeService.ts`, `constants/Prime.ts` |
| Epic-Anmeldung | `Discord Bot/src/utils/epicLogin.ts`, `routes/EpicCallback.ts` |
| Twitch Helix | `Discord Bot/src/utils/twitch.ts` |
| Zeitangaben („2 Std. 14 Min.“) | `Discord Bot/src/utils/duration.ts` |
| Sitzung, Versiegeln, Datenbank mit Migrationen, SSE mit Lebenszeichen, Fehlerklassen, Prüfungen | `Admin Dashboard/server/` (`session.ts`, `db.ts`, `events.ts`, `errors.ts`, `check.ts`) |
| Dockerfile, Compose-Eintrag, nginx (beim Ausrollen) | `Admin Dashboard/Dockerfile`, `Discord Bot/docker-compose.prod.yml`, `Discord Bot/nginx/` |

### Aussehen

Nach Entwurf 5 (`Dash5`, works W-0158). Farben, Schriften, abgeschnittene Ecken, Kanten, Knöpfe und Hintergrund wie `Webseite/src/styles` und das Bot-Dashboard: Rot `#ff1e2d` als Hausfarbe, Blau `#00afff` als zweiter Ton, Grund `#050608`. Schalter sind an grün. Nur Rangname, Abzeichen und die Karten selbst tragen die Farbe des Rangs. Marke: N-Logo mit „Ball**cam**“ und „by RL Nexus“. Handybreite ohne Querscrollen.

### Adresse und Anmeldung

`/` zeigt mit Sitzung das Dashboard, ohne Sitzung die Anmeldeseite **(Nutzer: keine eigene Webseite, direkt zum Dashboard)**. Unterseiten des Dashboards merken sich nach der Anmeldung, wohin man wollte.

Anmeldeseite nach Entwurf 5, geteilt **(Nutzer: „der Hammer“)**. Links läuft echtes Rocket-League-Material als stumme Schleife **(Nutzer)**, darüber wechseln Beispielkarten. Das Video (etwa 21 s, 1280 × 720, 4 MB) ist eine Datei im Build, kein fremder Einbau. Unter 980 px Breite und mit `prefers-reduced-motion` steht stattdessen das Standbild, die Karten wechseln dann nicht.

**Herkunft des Materials:** geschnitten aus `D:/Videos/Cinematik/Rocket League` (Clips `Apoaz_RocketLeague_…`). Vor dem Ausrollen bestätigt der Nutzer, dass er die Clips öffentlich zeigen darf; sonst nimmt er eigene Aufnahmen aus dem Wiederholungsmodus. Der Build tauscht nur die Datei. Die Regeln von Epic zu Spielaufnahmen waren nicht lesbar und sind vor dem Ausrollen zu prüfen.

**Solange die Beta läuft** (Art „Closed Beta“ oder „Geschlossen“, siehe „Beta im Admin Dashboard“) sind es zwei Schritte **(Nutzer)**:

1. **Discord:** OAuth mit den Scopes `identify guilds.members.read`. Der Server liest die eigene Mitgliedschaft auf dem Support Discord `1547258700480253982` (`GET /users/@me/guilds/{id}/member`). Zugang hat, wer **mindestens eine** dieser Rollen trägt: Admin `1548701400031297619`, Developer `1548701516418912370`, Beta Tester `1576886628688072755`. Die IDs stehen als Vorgabe im Code und lassen sich in der `.env` überschreiben (`BETA_GUILD_ID`, `BETA_ROLE_IDS`). Es braucht keinen Bot-Token und keine Änderung am Discord Bot.
2. **Twitch:** Authorization Code Flow **ohne Scopes**, erst nach bestandenem Schritt 1. Der Server holt Nutzer-ID, Login, Anzeigename und Bild, dann widerruft er den Token.

| Ergebnis von Schritt 1 | Seite |
|---|---|
| Rolle vorhanden | Schritt 1 grün mit Namen und Rolle, Schritt 2 offen |
| nicht auf dem Server | „Du bist nicht auf dem Support Discord“, Beitreten, Erneut prüfen |
| keine der Rollen | „Dir fehlt die Rolle Beta Tester“, zum Support Discord, Erneut prüfen |
| abgebrochen oder Discord antwortet nicht | Hinweis, noch einmal versuchen |

Bei den unteren drei wird nichts gespeichert. Das Ergebnis von Schritt 1 steht versiegelt in einem Cookie (10 Minuten).

**Nachprüfen (Vorschlag):** Damit eine weggenommene Rolle wirkt, speichert der Server den Discord-Refresh-Token verschlüsselt und prüft alle 6 Stunden sowie bei jeder Anmeldung. Fehlt die Rolle, pausieren Zugang, Tracking, Chat und Timer sofort, das Overlay blendet aus, die Daten bleiben. Lässt sich 7 Tage lang nicht prüfen (Discord-Zugriff widerrufen), pausiert es ebenso, bis man sich neu anmeldet. Nach 90 Tagen Pause werden die Daten gelöscht.

Ein Discord-Konto gehört genau einem Twitch-Konto, damit eine Beta-Rolle nicht mehrere Kanäle freischaltet **(Vorschlag)**. Plätze: 20, danach „Die Beta ist gerade voll“ **(Vorschlag)**.

Bei offener Beta (`BETA=0` oder Art „Offen“) entfällt Schritt 1 samt Nachprüfen. Wer darf, entscheidet genau eine Stelle im Code (`server/auth/access.ts`).

**Ohne Zugang (02.12.2026):** Wer abgelehnt, pausiert, angehalten oder gesperrt ist, sieht auf der Anmeldeseite den Grund. Gibt es zu dem Discord-Konto oder der Sitzung ein Konto, lässt es sich dort löschen, ohne dass sich sonst etwas öffnet.

### Beta im Admin Dashboard (W-0160)

Entwurf A1 **(Nutzer, 01.12.2026)**: Bereich „Ballcam“, Seite „Closed Beta“ mit den Reitern Streamer, Zugang und Grenzen. Zugang über Rollen und eine Liste von Hand **(Nutzer)**.

- **Weg:** Das Admin Dashboard schreibt in die Datenbank von Ballcam (`beta_settings`, `beta_people`, `streamers.held_at`), Ballcam liest alle 15 Sekunden (`server/beta.ts`) und schreibt dabei auf, dass es läuft und was gilt (`heartbeat`). Ohne Zeile in `beta_settings` gilt, was in der `.env` und in `limits.ts` steht. Fällt die Datenbank aus oder ist die Zeile unlesbar, gilt der letzte Stand.
- **Art:** Closed Beta (Rolle oder von Hand), Geschlossen (niemand Neues, auch nicht von Hand; wer drin ist, bleibt), Offen (jeder mit Twitch). Plätze 1 bis 500, sie zählen in jeder Art. Pausierte, Angehaltene und Gesperrte belegen keinen.
- **Reihenfolge:** gesperrt, dann angehalten, dann von Hand freigegeben, dann die Rollen. Gesperrt wird über Twitch- und Discord-ID, freigegeben über die Discord-ID. Keine Rolle eingestellt lässt niemanden hinein.
- **Wirkt** spätestens nach 15 Sekunden: Dashboard zu, Overlay aus, Bot still. Ändert sich, wer darf, prüft Ballcam gleich alle nach.
- **Daten:** pausiert und angehalten 90 Tage, gesperrt bis jemand löscht. Löschen im Admin Dashboard geht nur, wenn das Konto nicht aktiv ist. Eine Sperre bleibt.
- **Grenzen** je Streamer: Overlays, eigene Karten, Bilder, eigene Befehle, Timer, Kategorien, eigene Platzhalter, Zitate. Was schon da ist, bleibt auch darüber. Das Dashboard bekommt sie über `/api/me`.
- **Protokoll:** Jede Änderung steht im Protokoll des Admin Dashboards. Schlüssel, Tokens, Epic-Kennung und Daten von Zuschauern liest es nie.

Sitzung als versiegeltes Cookie (AES-256-GCM wie `Admin Dashboard/server/session.ts`, eigener Schlüssel-Präfix), 12 Stunden, HttpOnly, SameSite=Lax, im Betrieb Secure. Jede Anfrage prüft, ob der Zugang noch gilt.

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

1. `Get Streams` für alle Streamer mit gültigem Zugang und Epic-Konto (100 je Aufruf).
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

- Das Bot-Konto wird einmal angemeldet: `npm run bot:login` (Device Code Flow, Scopes `user:read:chat user:write:chat user:read:moderated_channels moderator:read:chatters moderator:read:followers moderator:manage:shoutouts clips:edit`; der Streamer selbst gibt weiter keine Rechte). Laut Twitch-Doku reicht der Nutzertoken des Bots, wenn er im Kanal Moderator ist; ob `clips:edit` dafür genügt, zeigt erst der Test. Token und Refresh-Token liegen verschlüsselt in der Datenbank, werden bei 401 erneuert und stündlich geprüft (Vorschrift von Twitch). Ist der Refresh-Token ungültig, läuft alles außer dem Chat weiter und das Dashboard meldet „Bot gerade nicht angemeldet“.
- Je Streamer mit eingeschaltetem Bot ein Abo `channel.chat.message`. Verbindungsverlust, `session_reconnect` und Keepalive nach Twitch-Doku. Nachrichten während eines Verbindungsverlusts gehen verloren, das ist hinnehmbar.
- **Standard-Befehle (Nutzer, 30.11.2026):** `!watchtime` (anfangs aus), `!followage`, `!accountage`, `!uptime`, `!commands`. Von Anfang an da, Text änderbar, abschaltbar, zurücksetzbar.
- **Vorlagen (Nutzer): alles andere richtet der Streamer selbst ein**, je Befehl für „User“ oder „Nur Mods“. Jede Vorlage höchstens einmal. Ein eingerichteter Befehl ist ein eigener: Name, Text, für wen und Kategorie lassen sich ändern. Was er kann (Shoutout, Clip, Zitate, Zähler, Zuschauzeit), hängt an der Vorlage, nicht am Namen.

| Gruppe | Befehle | braucht |
|---|---|---|
| Rocket League | `!rank !mmr !session !last !peak !reward !stats !online` | Epic-Konto. `!reward` und `!stats` holen `GetFullProfile` (höchstens alle 10 Minuten), `!online` `Population/GetPopulation` (höchstens alle 5 Minuten, für alle zusammen) |
| Zuschauer | `!top`, dazu die Standard-Befehle `!watchtime !followage !accountage` | Bot als Moderator für alle außer `!accountage` (`moderator:read:chatters`, `moderator:read:followers`) |
| Stream | `!title !game !followers`, dazu der Standard-Befehl `!uptime` | nichts |
| Moderation | `!so !clip !cmd !counter` | Bot als Moderator für `!so` (`moderator:manage:shoutouts`, Twitch erlaubt einen alle 2 Minuten, denselben Kanal alle 60, und nur während eines Streams. Schickt Twitch keinen, steht der Grund in der Aktivität), `clips:edit` für `!clip` |
| Chat | `!lurk !quote !roll`, dazu der Standard-Befehl `!commands` | nichts |

  `!cmd` und `!counter` gehen immer nur für Mods. `!cmd add|edit|del <name> <text>` verwaltet eigene Befehle im Chat. `!quote add <text>` ebenso, höchstens 200 Zitate. Ändern von Titel und Kategorie per Befehl ist nicht dabei, dafür müsste der Streamer Rechte geben.
- **Kategorien (Nutzer):** Eigene Befehle liegen in Kategorien. Am Anfang Rocket League, Zuschauer, Stream, Moderation und Chat, eine Vorlage landet in ihrer. Anlegen, umbenennen und löschen geht immer, die Befehle einer gelöschten stehen danach unter „Ohne Kategorie“. Groß und klein ist derselbe Name.
- **`!vergissmich`** hat keine Zeile und lässt sich nicht abschalten. Es antwortet, solange die Zuschauzeit läuft oder von der Person etwas gespeichert ist. Der Name ist vergeben.
- **Fehlt dem Bot der Moderator-Status,** sind die betroffenen Befehle im Dashboard mit „Bot als Mod“ gekennzeichnet, schweigen im Chat und die Übersicht weist darauf hin.
- **Je Befehl einstellbar:** Name, weitere Namen (höchstens 5), Antwort, für wen (User: jeder im Chat; Nur Mods: Moderatoren und der Streamer, aus den `badges` der Nachricht), Kategorie, Pause für alle, Pause je Person, immer / nur live / nur offline, an oder aus. Bei den fünf Standard-Befehlen ist der Name fest. Die Liste zeigt, wie oft ein Befehl benutzt wurde. „Im Chat testen“ schickt die Antwort als Bot in den eigenen Chat.
- **Timer:** Name, Text mit denselben Platzhaltern, alle 5 bis 120 Minuten, erst ab einer Zahl neuer Nachrichten im Chat (0 bis 100) seit dem letzten Mal, immer nur live. Höchstens einer je Minute und Kanal, der am längsten fällige zuerst.
- **Als Bot schreiben** und **Bot im Chat** (aus heißt: schreibt nichts, Befehle und Timer ruhen) im Dashboard.
- Antworten als Antwort auf die Nachricht. Je Befehl und Kanal eine Pause, dazu eine Sendebremse (20 je 30 s über alle Kanäle, als Mod in diesem Kanal 100). Was darüber liegt, entfällt ohne Nachholen.
- Befehle auch offline: Ist der Stand älter als 10 Minuten, holt der Server ihn einmal, höchstens ein Abruf je Streamer in 10 Minuten.
- Bot-eigene Nachrichten lösen nie Befehle aus.
- **Platzhalter** heißen wie im Discord Bot (`{user}`, `{streamer}`, `{stream.title}` …) und stehen in **einer** Liste mit Gruppe, Beschreibung und Beispiel (`shared/placeholders.ts`). Daraus kommen die Auflösung im Server, die Info-Seite, die Auswahl im Seitenblatt, die Vorschau und die Suche. `npm run check` prüft, dass jeder Platzhalter eine Auflösung hat. Gruppen: Zuschauer (`user`, `user.follow`, `user.watchtime`, `user.age`, `target`, `args`, `args.1`), Kanal und Stream (`streamer`, `streamer.followers`, `stream.title`, `.game`, `.uptime`, `.viewers`, `.chatters`, `.url`), Rocket League (`rl.playlist`, `.rank`, `.division`, `.mmr`, `.mmr.1v1`, `.mmr.2v2`, `.mmr.3v3`, `.today`, `.wins`, `.losses`, `.winrate`, `.streak`, `.last`, `.peak`, `.reward`, `.goals`, `.saves`, `.online`), Allgemein (`commands`, `quote`, `watchtime.top`, `clip.url`, `count`, `random:1-100`, `pick:a|b|c`, `time`, `date`) und **Eigene** (`my.<name>`).
- **Eigene Platzhalter:** je Streamer bis 20, Text oder Zähler. Zähler stellt man im Dashboard oder mit `!counter <name> +`, `-` oder einer Zahl.
- Ein Wert, der fehlt, wird „–“, nie 0. `{rl.rank}` ist ohne Platzierung „Unranked (Platzierung 3/10)“, `{rl.division}` ist „Div IV“ und bei Unranked und Supersonic Legend leer. Doppelte Leerzeichen und „ ,“ werden geglättet. Unbekannte Platzhalter bleiben stehen. Werte aus dem Chat (`user`, `target`, `args`) werden eingesetzt, aber nie selbst noch einmal aufgelöst, und können keine Nachricht mit `/` oder `.` beginnen lassen. Antworten höchstens 400 Zeichen, führendes `/` oder `.` wird abgelehnt, Zeilenumbrüche werden Leerzeichen.
- **Ohne Epic-Konto** antworten die Befehle der Gruppe Rocket League: „{streamer} hat noch kein Epic-Konto verbunden.“
- `!session` ohne laufende Session: „Gerade läuft kein Stream.“

### Zuschauzeit

Nur wenn der Streamer `!watchtime` oder `!top` einschaltet und der Bot Moderator ist: alle 5 Minuten während des Streams `Get Chatters`, wer verbunden ist, bekommt 5 Minuten. Gezählt werden also Leute im Chat, nicht alle Zuschauer. Gespeichert werden je Kanal Twitch-ID, Name, Minuten, zuerst und zuletzt gesehen. `!vergissmich` löscht die eigene Zeile und zählt diese Person dort nicht mehr. Wer 180 Tage nicht da war, wird gelöscht **(Vorschlag)**. Vor dem Einschalten erklärt das Dashboard, was gespeichert wird. Das gehört in die Datenschutzerklärung, bevor andere Streamer dazukommen. Alle übrigen Namen aus dem Chat bleiben im Arbeitsspeicher.

### Overlay

- `/o/<token>`: durchsichtige Seite für eine Browserquelle mit 1920 × 1080. Token 32 Zufallsbytes, im Dashboard erneuerbar. Wer ihn hat, sieht das Overlay, sonst nichts. Keine Cookies, `Referrer-Policy: no-referrer`, der Token erscheint in keinem Log.
- `GET /api/overlay/<token>/events` (SSE): beim Verbinden der ganze Zustand, danach `state` bei Änderungen und `event` bei Sieg, Niederlage, Aufstieg, Abstieg. Ein Wechsel der Karte kommt sofort an, ohne OBS neu zu laden. Alle 25 Sekunden ein Kommentar gegen Abbrüche.
- **Acht Karten:** Band (Standard **(Nutzer)**), Rahmen, Kacheln, Spielerkarte, Ring, Kamerarahmen, Fahne, Schlicht. Aussehen nach Entwurf, jede ein React-Baustein mit fester Größe.
- **In dieser Fassung einstellbar je Overlay:** Name, Karte, Playlist (Automatisch, 1v1, 2v2, 3v3), Aufstieg und Abstieg an oder aus, nur bei Rocket League zeigen. Auf der Übersicht lässt sich das Overlay sofort ausblenden und wieder zeigen. Position und Größe sind je Karte fest (Band unten links, Kamerarahmen oben links, Fahne und Spielerkarte links mittig, sonst unten links). Eigene Karten kommen aus dem Studio.
- **Sichtbar** ist die Karte, wenn der Streamer nicht live ist (zum Einrichten in OBS) oder live in Rocket League. Live in einer anderen Kategorie blendet sie aus, sofern die Option an ist.
- Aufstieg und Abstieg wie in Runde 2 **(Nutzer: gefallen)**, Dauer 5 Sekunden. Kommen zwei kurz nacheinander, läuft die zweite danach. `prefers-reduced-motion` gilt im Dashboard und auf der Anmeldeseite, nicht im Overlay (OBS).
- Kein Wert vorhanden: „Unranked“ mit „Platzierung 3/10“ oder ohne Zahl, nie 0 MMR.

### Karten-Studio (W-0159)

Entwurf K2 **(Nutzer, 01.12.2026)**: große Bühne mit Standbild, Bausteine unten als Dock (Rang, Stream, Text, Fläche, Bild, Ebenen, Vorlagen), Inspektor schwebt rechts, am Handy als Blatt unter der Bühne. Einstieg auf der Seite Overlays unter „Eigene Karten“, aus einer leeren Bühne oder den Vorlagen Leiste, Kasten, Hochkant, Nur Text.

- **Bausteine:** Abzeichen, Rangname, MMR (zählt hoch), Division (Text oder Balken), Playlist, Höchststand, Siege, Niederlagen, MMR heute, Serie, Letzte Spiele, Siegquote, Text, Fläche, Bild. Je Baustein Platz, Größe, Drehung, Deckkraft, Schrift, Farbe (drei Töne des Rangs oder eigene), feste Playlist oder „wie im Overlay“, ohne Wert „–“ oder ausgeblendet, hüpft bei Sieg und Niederlage oder nicht. Die Karte selbst: wie sie kommt und geht.
- **Bedienen:** Ziehen rastet an Rand, Mitte und anderen Bausteinen, Alt schaltet das ab. Ein zweiter Klick nimmt, was darunter liegt. Escape bricht einen Zug ab, andere Tasten wirken währenddessen nicht. Bei kleinen Bausteinen sitzen die Griffe außen, mit dem Finger gibt es nur die Ecken. Tasten: Pfeile 1 px, mit Umschalt 10 px, Entf, Strg+D, Strg+Z, Strg+Y, Strg+S, Escape. Strg+Z gilt auch nach Reglern, Auswahlfeldern und Schaltern, nur in Textfeldern gehört es dem Feld. Vorschau mit dem eigenen Rang oder Beispielen, auch ohne Werte.
- **Speichern** mit dem Knopf. Erst dann ändert sich die Karte in OBS. Verlassen, Zurück und Neuladen fragen nach. Wurde die Karte in einem anderen Tab gespeichert, fragt das Studio, bevor es überschreibt (`rev`). Ungespeichertes liegt als Entwurf im Browser (`localStorage`, `ballcam:karte:<id>`) und wird beim nächsten Öffnen angeboten, etwa nach Neuladen, Absturz oder abgelaufener Sitzung.
- **In OBS:** Ein Overlay zeigt entweder eine fertige Karte oder eine eigene. Wird die eigene gelöscht, gilt sofort wieder die fertige.
- **Daten:** Eine Karte ist eine Beschreibung als JSON (`shared/studio.ts`), auf dem Server bei jedem Speichern streng geprüft: unbekannte Felder, Zahlen außerhalb der Grenzen, fremde Bilder und mehr als 30 Bausteine gehen nicht. Nichts davon wird als HTML oder CSS eingesetzt.
- **Bilder:** PNG, JPEG, WebP, an den ersten Bytes erkannt, höchstens 1 MB und 4096 Pixel, zehn je Streamer. Größere verkleinert der Browser vor dem Hochladen. OBS hat keine Sitzung, deshalb liegen sie unter `/api/images/<32 Hex-Zeichen>`, nicht zu erraten, mit festem Typ, `nosniff` und eigener CSP. Der Browser fragt jedes Mal nach (`no-cache`, ETag, sonst 304), damit ein gelöschtes Bild auch in OBS verschwindet. Beim Löschen fällt es aus den eigenen Karten heraus, ohne dass deren `rev` steigt.

### Dashboard

Nach Entwurf 5. Angesehen wurden Nightbot, StreamElements und Fossabot (Anleitungen) sowie die Produktseite von Moobot. Übernommen ist, was sich dort bewährt hat: gruppierte Seitenleiste, Aktivität in Echtzeit, Bot an und aus, Befehle mit Rechten, zwei Pausen, weiteren Namen und Bedingungen, Timer mit Mindestzahl an Nachrichten. Besser werden soll: alles Wichtige auf einer Live-Seite, Bearbeiten mit sofortiger Vorschau im Seitenblatt statt auf einer neuen Seite, Suche und Aktionen per Strg+K, sichtbarer Zustand aller Verbindungen.

- **Gerüst:** Seitenleiste (Live: Übersicht, Aktivität; Overlays; Chat: Befehle, Timer; Auswertung: Streams; Kanal: Einstellungen), schmal klappbar, unten „Bot im Chat“. Oben Suche über alles **(Nutzer)** und Zustand von Rängen, OBS, Epic, Twitch.
- **Suche:** rechte Umschalttaste **(Nutzer)**, `/` oder Strg+K. Findet Seiten, Aktionen, Befehle samt Text und weiteren Namen, Platzhalter, Timer, Overlays, Karten, einzelne Einstellungen, Streams, Aktivität und Hilfe, nach Arten gruppiert, mehrere Wörter in beliebiger Reihenfolge. Das meiste sucht der Browser, Streams der Server.
- **Epic fehlt (Nutzer):** Solange kein Epic-Konto verbunden ist, steht auf der Übersicht ganz oben ein Hinweis mit „Bei Epic anmelden“, auch während des Streams. Die drei Rangfelder sind grau, oben steht „Epic fehlt“, an Einstellungen ein Punkt, das Overlay bleibt leer. Ebenso, kleiner, wenn der Bot nicht Moderator, nicht eingeschaltet oder nicht angemeldet ist.
- **Befehle (Entwurf `docs/entwurf/befehle-2.html`):** Reiter Standard, Eigene, Vorlagen, Platzhalter. „Eigene“ zeigt die Kategorien, dazu Suche und Filter Alle, User, Nur Mods. „Vorlagen“ zeigt je Zeile, was der Bot antworten würde, und „Einrichten“ oder „Eingerichtet“. Schaltet eine Vorlage die Zuschauzeit ein, kommt die Rückfrage beim Einrichten. Der Reiter Platzhalter ist die Info-Seite **(Nutzer)**: alle mit Beschreibung, Beispiel und Kopieren, daneben die eigenen.
- **Übersicht:** alle drei Playlists nebeneinander **(Nutzer)**, jede mit Rang, Division, MMR, MMR heute, Siegen, Niederlagen, Serie und Höchststand, die zuletzt gespielte größer und mit den letzten Spielen, am Handy oben; Vorschau des Overlays über einem Standbild aus dem Spiel; MMR-Verlauf des Streams je Playlist; die letzten acht Einträge der Aktivität ohne eigenen Rollbalken, mit Verweis auf die ganze Seite; Als Bot schreiben; Befehle in diesem Stream; nächste Timer. Offline: letzter Stream und „Gerade nicht live“. Neu angemeldet: Checkliste mit vier Schritten, sonst nichts Leeres.
- **In OBS ausprobieren (Nutzer, 01.12.2026):** Im Blatt eines Overlays spielen Sieg, Niederlage, Aufstieg und Abstieg einmal ab, in OBS und in der Vorschau. Zählt nicht und steht nicht in der Aktivität. Live fragt Ballcam vorher. Ohne eigenen Rang läuft ein Beispiel. Der Server sagt, ob es in OBS zu sehen war, dort nicht offen ist oder gerade ausgeblendet.
- **Breite Bildschirme (Nutzer, 01.12.2026):** Ab 1900 Pixel hat die Übersicht drei Spalten und wird bis 2300 Pixel breit, die anderen Seiten bleiben bei 1480.
- **Aktivität:** Spiele, Aufstiege, Befehle, Timer, Overlay-Verbindungen, Störungen, mit Filter und nach Tagen getrennt. Namen von Zuschauern stehen hier nur im Arbeitsspeicher (die letzten 200 Einträge) und außer der Zuschauzeit nie in der Datenbank **(Vorschlag)**; nach einem Neustart fehlen die Chat-Zeilen.
- **Overlays, Befehle, Timer, Streams, Einstellungen** wie im Entwurf. Änderungen speichern sofort oder mit „Speichern“ im Seitenblatt, mit kurzer Bestätigung. Bei Fehlern bleibt das Eingegebene stehen.
- Neue Werte kommen über SSE (`/api/me/events`). Tastatur: Seitenblatt und Suche mit Escape schließen, Zeilen mit Enter öffnen.

### Daten

Datenbank `rlnexus_twitch`, Migrationen in `migrations`:

| Tabelle | Inhalt |
|---|---|
| `streamers` | user_id, login, name, avatar, chat_on, discord_id (eindeutig), discord_name, discord_refresh (verschlüsselt), access_ok, access_role, access_checked_at, paused_at, held_at, held_by, epic_account_id (eindeutig), epic_name, epic_linked_at, created_at, last_login_at |
| `bot_token` | eine Zeile: user_id, login, Token und Refresh-Token verschlüsselt, scopes |
| `ranks` | user_id + playlist: mu, mmr, tier, division, matches, placement, streak, peak_mmr, updated_at |
| `sessions` | id, user_id, stream_id, started_at, last_seen_at, ended_at |
| `session_start` | session_id + playlist: mmr, matches |
| `matches` | id, session_id, user_id, playlist, count, win (leer = unbekannt), mmr_before, mmr_after, tier_before, tier_after, division_after, played_at |
| `beta_settings` | eine Zeile: mode, seats, roles, limits (JSON), updated_by, updated_at |
| `beta_people` | id, kind (allowed, blocked), discord_id, twitch_id (beide eindeutig), name, note, by_name, at |
| `heartbeat` | eine Zeile: at, started_at, version, settings (JSON), bot_login, twitch_ok, prime_ok, mods |
| `cards` | id, user_id, name, doc (JSON), rev, created_at, updated_at |
| `card_images` | image_key (eindeutig), user_id, name, type, width, height, bytes, created_at |
| `overlays` | id, user_id, token (eindeutig), name, card, card_id, playlist, fx_up, fx_down, only_rl, visible, created_at, updated_at |
| `commands` | id, user_id, name, aliases, builtin, answer, level, cooldown_s, cooldown_user_s, when_live, uses, enabled |
| `command_uses` | session_id + command_id: count |
| `placeholders` | user_id + name: kind (Text, Zähler), value |
| `quotes` | id, user_id, text, added_at |
| `viewers` | user_id + viewer_id: name, minutes, first_seen, last_seen, opt_out |
| `timers` | id, user_id, name, text, every_min, min_messages, enabled, last_at |

„Konto löschen“ entfernt alle Zeilen des Nutzers und widerruft den Discord-Token. Streams und Spiele werden nach 180 Tagen gelöscht **(Vorschlag)**.

### Grenzen (Vorschlag, in `server/limits.ts`, die meisten stellt das Admin Dashboard ein)

Beta-Plätze 20, Overlays je Streamer 5, eigene Karten 5 mit je 30 Bausteinen, Bilder 10 mit je 1 MB, eigene Befehle 50 (Vorlagen zählen mit), Kategorien 15 mit 1 bis 30 Zeichen, eigene Platzhalter 20, Zitate 200, Timer 10, Befehlsname 2 bis 25 Zeichen (Buchstaben, Ziffern, `_`), Antwort 400 Zeichen, Pause 5 bis 600 s (Standard 10), SSE-Verbindungen je Overlay 5, API 120 Anfragen je Minute und IP.

### Sicherheit

Eigene Geheimnisse in der eigenen `.env` (`SESSION_SECRET` nicht aus dem Discord Bot). Ändernde Routen nur mit gleicher Herkunft (`Origin` geprüft) und Sitzung; jede Route prüft, dass Overlay, Befehl oder Timer oder Session dem Angemeldeten gehört. Eingaben aus Formularen, Chat, Twitch und Prime werden geprüft. OAuth mit `state` im Cookie, einmalig, 10 Minuten. CSP ohne fremde Skripte, Bilder nur eigene und `static-cdn.jtvnw.net`. Im Log keine Tokens, Codes, Overlay-Adressen.

### Wenn etwas ausfällt

| Ausfall | Verhalten |
|---|---|
| Prime | letzter Stand bleibt, Dashboard warnt, keine Ergebnisse erfunden |
| Twitch Helix | Takt überspringt, Sessions bleiben offen (15-Minuten-Frist zählt nur bei erfolgreicher Antwort) |
| Discord | Anmelden geht nicht (mit Hinweis), laufende Zugänge bleiben bis zu 7 Tage |
| EventSub | Chat schweigt, verbindet neu, Overlay läuft weiter |
| Datenbank | Server startet nicht ohne sie; fällt sie im Betrieb weg, behält das Overlay seinen Zustand, Anfragen antworten mit 503 |
| Server-Neustart | Overlays verbinden von selbst neu, Session läuft weiter |

## Prüfungen

- `npm run check`: Vergleich (alle Fälle der Tabelle, Saisonwechsel), Aufstieg/Abstieg, Session-Grenzen, MMR heute, Serie, Befehle, Rechte, Pausen, Timer und Platzhalter, Discord-Rollen (Server fehlt, Rolle fehlt, Ausfall, Rolle weggenommen), Versiegeln, Eingaben, Antworten von Prime und Twitch mit Attrappen
- `npm run check:db`: Migration, Epic-Eindeutigkeit, Konto löschen, Discord-Eindeutigkeit, gegen die lokale Datenbank
- `npm run typecheck`, `npm run lint` (oxlint), `npm run build`
- `npm run prime:measure -- <Epic-Name>`: fragt alle 5 Sekunden ab, bis sich nach einem echten Spiel ein Wert ändert, und schreibt Zeiten sowie `WinStreak` vorher und nachher auf. Der Nutzer spielt dafür ein Ranked-Spiel.
- `npm run demo`: spielt einen erfundenen Stream ab (Spiele, Aufstieg, Abstieg, Kategoriewechsel), damit Dashboard und Overlay ohne Discord, Twitch, Epic und Prime zu sehen sind
- Sichtprüfung mit Playwright in 1440, 1024 und 390, Overlay in 1920 × 1080

Fertig ist die Fassung, wenn die Prüfungen grün sind, der Demo-Stream in OBS richtig läuft und der Nutzer sich mit Discord und Twitch angemeldet, Epic verbunden, ein echtes Spiel im Overlay und eine Antwort auf `!rank` in seinem Chat gesehen hat.

## Was der Nutzer selbst einrichtet

1. Twitch-Konto für den Bot (Name etwa `ballcam`) mit Zwei-Faktor, dazu eine Twitch-App unter dev.twitch.tv mit Rückadresse `http://localhost:5178/api/auth/twitch/callback`. Client-ID und Secret in `Twitch Bot/.env`.
2. Im Discord Developer Portal die Rückadresse `http://localhost:5178/api/auth/discord/callback` bei der Dev-Application ergänzen. Wie beim Discord Bot gelten mit `--dev` `DEV_CLIENT_ID` und `DEV_CLIENT_SECRET`, sonst `CLIENT_ID` und `CLIENT_SECRET` **(Nutzer)**. Ein Bot auf dem Support Discord ist nicht nötig.
3. Im Epic Developer Portal die Rückadresse `http://localhost:5178/api/link/epic/callback` am bestehenden Client ergänzen, Client-ID und Secret in `Twitch Bot/.env`.
4. `PRIME_API_TOKEN`, Datenbank-Zugang und `SESSION_SECRET` in `Twitch Bot/.env` (Vorlage `.env.example`). Datenbank `rlnexus_twitch` anlegen und dem Datenbanknutzer Rechte darauf geben; die zwei SQL-Zeilen stehen in der README.
5. Vor dem Ausrollen: dieselben Rückadressen mit `https://twitch.nexus-emb.de`.
6. Bevor andere Streamer dazukommen: beim Prime-Betreiber nachfragen, ob ein öffentlicher Bot in Ordnung ist, die Twitch-Bedingungen zur Adresse prüfen und die Datenschutzerklärung ergänzen (Text vom Nutzer, nicht von Claude).

## Dem Ausführenden überlassen

Dateischnitt im Einzelnen, Namen von Routen, genaue SQL-Typen, Bau der Karten in SCSS-Modulen, Bilder der Ränge (aus `Discord Bot/src/images/default/rocketleague/rlranks`, verkleinert als WebP), Schriften (Oxanium, Rajdhani, Orbitron über `@fontsource` wie im Admin Dashboard), Aufbau der Attrappen.
