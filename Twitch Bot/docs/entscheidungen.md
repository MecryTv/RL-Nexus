# Entscheidungen bei der Umsetzung

Was beim Bauen von Ballcam (W-0158, 30.11.2026) entschieden wurde, ohne nachzufragen, jeweils mit Grund und Folge. Dazu die Befunde aus dem Abschluss-Review.

## Entscheidungen

- **Vorab:** Setup: kein eigener Worktree — der Feature-Branch liegt schon im Hauptordner, ein Worktree hätte keine .env und keine node_modules — kostet: der Nutzer sieht den Arbeitsstand im selben Ordner
- **Aufgabe 1:** check:db läuft gegen einen Wegwerf-Container ballcam-check-db (mariadb:11.4, Port 33099, tmpfs) — die .env des Nutzers fehlt noch und wird nie gelesen — kostet: gegen die echte Datenbank erst mit seiner .env geprüft
- **Aufgabe 1:** setNotFoundHandler zählt gegen das Rate Limit — sonst ließe sich ungebremst raten — kostet: nichts
- **Aufgabe 1:** README schon jetzt angelegt, Aufgabe 20 ergänzt — der Nutzer braucht die SQL-Zeilen vorab — kostet: nichts
- **Aufgabe 2:** Rangnamen wie im Discord Bot auf Deutsch (Diamant, Platin, Silber) statt „Diamond“ aus dem Entwurf — Spezifikation verlangt Gleichheit mit /rank — kostet: nur Text
- **Aufgabe 3:** ILive steht in server/twitch/helix.ts statt tracker/session.ts — der Client liefert sie, der Tracker nutzt sie — kostet: nichts
- **Aufgabe 3:** buildApp(config, deps) mit server/deps.ts (fetch, streamers, now) — sonst ließe sich die Anmeldung nicht ohne Netz und Datenbank prüfen — kostet: nichts
- **Aufgabe 3:** abgemeldete Sitzungen nur im Speicher — nach einem Neustart gälte eine gestohlene Cookie-Kopie bis 12 Stunden weiter — kostet: gering, im Code mit ponytail vermerkt
- **Aufgabe 3:** Pausierte können ihr Konto nicht selbst löschen (403), ihre Daten gehen nach 90 Tagen — kostet: wer sofort löschen will, muss sich melden; vor dem Ausrollen prüfen
- **Aufgabe 5:** Karten (Aufgabe 12 Schritt 3 ohne Effekte), shared/cards.ts und Rangbilder (Aufgabe 10 Schritt 3) vorgezogen — die Anmeldeseite zeigt echte Karten — kostet: nichts, spätere Aufgaben nehmen sie
- **Aufgabe 5:** IOverlayState ohne name — keine Karte zeigt ihn (Entwurf: aus), kommt mit dem Studio — kostet: ein Feld nachtragen
- **Aufgabe 5:** Karten in Card.tsx/parts.tsx/text.ts/cards.module.scss statt je Karte zwei Dateien — kostet: nichts
- **Aufgabe 5:** api<T>() wie im Admin Dashboard statt request<T>(), ApiError mit code — kostet: nichts
- **Aufgabe 5:** eigener Icon.tsx mit den Pfaden aus dem Entwurf statt der Admin-Datei — kostet: nichts
- **Aufgabe 5:** Hinweistexte für voll, vergeben, abgebrochen und nicht erreichbar selbst geschrieben, der Entwurf hat keine — kostet: Text
- **Aufgabe 6:** GET /api/search liefert alles Eigene auf einmal, gefiltert wird im Browser, auch Streams — höchstens ein paar hundert Zeilen, spart einen zweiten Suchweg — kostet: bei sehr vielen Streams eine größere Antwort, dann auf die letzten begrenzen. Gefüllt wird es von den Aufgaben, die die Daten anlegen
- **Aufgabe 6:** IMe enthält Zustandszeile (setup, epic, live, ranksAt, twitchOk, counts) und PATCH /api/me {chatOn} schon jetzt — die Leiste braucht sie — kostet: nichts. obs, botMod, botSignedIn, twitchOk bekommen ihre Werte in Aufgabe 9, 11 und 17
- **Aufgabe 6:** Seiten ohne Inhalt zeigen „noch nicht gebaut“ bis zu ihrer Aufgabe — kostet: nichts, am Ende darf Soon.tsx nicht mehr vorkommen
- **Aufgabe 6:** höchstens 8 offene Ereignisleitungen je Streamer, die älteste geht zu — sonst hält ein Nutzer beliebig viele Verbindungen — kostet: nichts
- **Aufgabe 7:** GET /api/link/epic ohne Sitzung leitet zur Anmeldung weiter statt 401 — es ist ein Link, kein Aufruf der Seite — kostet: nichts
- **Aufgabe 7:** state-Cookie der Anmeldungen nach server/auth/state.ts gezogen, gebunden an die Sitzungskennung — Epic und Anmeldung teilen es — kostet: nichts
- **Aufgabe 7:** Liste der vier Schritte bis zum ersten Stream, danach der gelbe Epic-Hinweis (nicht beides zugleich) — beide hätten denselben Knopf — kostet: nichts
- **Aufgabe 7:** Löschen verlangt den getippten Kanalnamen, Epic-Wechsel fragt nach — beides nimmt Daten weg — kostet: ein Schritt mehr
- **Aufgabe 7:** verrät Epic den Namen nicht, bleibt er leer, bis der Abruf (Aufgabe 9) ihn über Prime nachträgt — kostet: „Epic-Konto“ statt Name für ein paar Minuten
- **Aufgabe 8:** zusätzlicher Schritt „restart“ in sessionStep — war der Server lange weg und läuft schon der nächste Stream, endet die alte Session, sonst hingen zwei Streams aneinander — kostet: nichts
- **Aufgabe 8:** IPlayed und ISessionStats bleiben in shared/cards.ts (Aufgabe 5), stats.ts nutzt sie — kostet: nichts
- **Vorab:** Tor vor Aufgabe 9: Messlauf auf später verschoben (Nutzer 2026-11-30: „Den rest bekommst du später“). Gebaut wird nach der Spezifikation, offen sind nur STREAK_SIGNED (compare.ts) und wie schnell Prime Werte nachzieht (Takt) — kostet: falls WinStreak nicht negativ wird, eine Konstante umstellen; mehrere Niederlagen auf einmal könnten bis dahin falsch „unbekannt“ oder richtig sein, nie als Sieg zählen
- **Aufgabe 9:** Sessions laufen für alle mit Zugang, nur Prime braucht ein Epic-Konto — Timer, Uptime und der Epic-Hinweis „auch während des Streams“ brauchen den Live-Zustand — kostet: nichts (Twitch wird ohnehin je 100 gefragt)
- **Aufgabe 9:** save() verwirft ein Ergebnis, wenn Epic-Konto oder Session inzwischen andere sind — sonst landeten Ränge des alten Kontos beim neuen — kostet: nichts
- **Aufgabe 9:** Takt und Abruf auf Wunsch laufen nacheinander (lock) — sonst zählte ein Spiel doppelt — kostet: nichts
- **Aufgabe 9:** Höchststand wächst nicht in der Platzierung — das Spiel zeigt dort keinen Wert — kostet: nichts
- **Aufgabe 9:** nach dem Verbinden mit Epic holt der Server die Ränge sofort — sonst bliebe die Übersicht bis zum nächsten Stream leer — kostet: nichts
- **Aufgabe 10:** routes/overview.ts enthält Übersicht, Aktivität und Streams (kein eigenes routes/streams.ts), die reine Logik steht in tracker/history.ts und activity.ts — kostet: nichts
- **Aufgabe 10:** offline zeigt die Übersicht die Zahlen des letzten Streams mit Rocket League („+27 zuletzt“) — die Spezifikation verlangt „letzter Stream“ — kostet: nichts
- **Aufgabe 10:** Streams ohne Rocket League stehen nicht in der Liste (keine Grundlinie) — kostet: nichts
- **Aufgabe 10:** Vorschau ohne „Zeigen“ und „In OBS“ bis Aufgabe 13, „Als Bot schreiben“, Befehle und Timer der Übersicht kommen mit Aufgabe 16 bis 18 — kostet: nichts
- **Aufgabe 10:** Division erreicht steht in der Aktivität, berechnet aus dem Spiel davor in derselben Session — der Entwurf zeigt es — kostet: nichts
- **Aufgabe 11:** Overlay-Leitung liegt als app.overlays (Hub) am Server und hört auf publish/emitEvent in events.ts — Tracker, Routen und Nachprüfen müssen sie nicht kennen — kostet: nichts
- **Aufgabe 11:** der Takt meldet auch Kategoriewechsel, kurz offline und wieder da (state) — sonst bliebe das Overlay in „Just Chatting“ stehen — kostet: nichts
- **Aufgabe 11:** „Overlay verbunden“ steht je Overlay höchstens alle 10 Minuten in der Aktivität — Szenenwechsel in OBS verbinden ständig neu — kostet: nichts
- **Aufgabe 11:** offline zeigt das Overlay den Rang ohne Zahlen des letzten Streams — die Spezifikation bezieht alles auf den laufenden Stream — kostet: nichts
- **Aufgabe 11:** Nachprüfen meldet Pause und Löschen (publish me) — Overlay und Dashboard sollen sofort nachziehen — kostet: nichts
- **Aufgabe 12:** FxQueue liegt in shared/fx.ts statt src/cards/fx/queue.ts — die Prüfung läuft unter Node — kostet: nichts
- **Aufgabe 12:** wird es in der Schlange eng, fallen zuerst Siege und Niederlagen weg, dann der älteste — Aufstiege sind wichtiger — kostet: nichts
- **Aufgabe 12:** Sieg und Niederlage verdrängen sich nur, wenn sie zum selben Spiel gehören (gleiche Playlist und gleicher Zeitpunkt), nicht jedes Mal in derselben Playlist — ein späterer Sieg ist ein neues Spiel — kostet: nichts
- **Aufgabe 12:** die Karte hält den alten Rang, bis die Animation sie verdeckt; ist die Karte ausgeblendet, wird der Aufstieg übersprungen — kostet: nichts
- **Aufgabe 12:** alter, erneuerter Link zeigt nach dem Trennen nichts mehr (404), bei anderen Fehlern bleibt das letzte Bild — kostet: nichts
- **Aufgabe 12:** Karte „Schlicht“ 1000 statt 880 breit — mit Grand Champion und zweistelliger Serie ragte sie heraus, sie hat keine Fläche — kostet: nichts
- **Aufgabe 13:** im Seitenblatt speichert jede Änderung sofort, der Name beim Verlassen des Feldes — man sieht sie im selben Augenblick in OBS, ein Knopf „Speichern“ wäre ein Schritt zu viel — kostet: ein versehentlicher Klick gilt gleich
- **Aufgabe 13:** die Übersicht zeigt das in OBS geöffnete Overlay, sonst das erste — kostet: wer zwei offen hat, schaltet dort nur eins — kostet: gering
- **Aufgabe 13:** Meldungen (Toast) sind ein Popover, damit sie über dem Seitenblatt liegen — kostet: nichts
- **Aufgabe 14:** die Demo sieht nur ihren Nutzer (onlyDemo), räumt nicht auf und prüft keinen Zugang nach — sonst beendete sie Sessions echter Streamer und drehte deren Discord-Schlüssel — kostet: nichts
- **Aufgabe 14:** in der Demo endet ein Stream nach 15 s offline (gap), sonst dauerte ein Durchlauf eine Viertelstunde — kostet: nichts
- **Aufgabe 14:** die Demo legt gleich ein Overlay „Im Spiel“ an — kostet: nichts
- **Aufgabe 15:** createValues(IValueContext) baut die Auflösung, random und pick rechnet fill selbst — so lässt sich prüfen, dass jeder Platzhalter eine Auflösung hat — kostet: nichts
- **Aufgabe 15:** cleanReply entfernt unsichtbare Zeichen am Anfang (Breite null vor dem Schrägstrich) — sonst ließe sich „/ban“ durchschmuggeln — kostet: nichts
- **Aufgabe 16:** jeder Standard-Befehl bekommt beim ersten Lesen eine Zeile — Benutzung und Änderungen brauchen eine ID — kostet: 25 kleine Zeilen je Streamer, neue Standardtexte erreichen alte Kanäle nur über „Zurücksetzen“
- **Aufgabe 16:** !vergissmich geht auch ausgeschaltet, solange !watchtime oder !top an ist — das Versprechen „jeder löscht sich selbst“ muss halten — kostet: nichts
- **Aufgabe 16:** !counter legt keine neuen Zähler an, !commands nennt nur Befehle, die jeder darf — kostet: nichts
- **Aufgabe 16:** Pause je Person bei allen Standard-Befehlen 30 s (der Entwurf nennt nur eine Pause) — kostet: einstellbar
- **Aufgabe 16:** Zurücksetzen lässt an/aus stehen — sonst ginge ein abgeschalteter Befehl überraschend an — kostet: nichts
- **Aufgabe 17:** PATCH /api/bot entfällt, PATCH /api/me {chatOn} aus Aufgabe 7 tut dasselbe — eine Adresse reicht — kostet nichts, das Dashboard nutzt sie schon.
- **Aufgabe 17:** zusätzlich server/twitch/{botapi,start}.ts und server/routes/talk.ts, IBotToken breiter als im Plan (load, renew, validate, signedIn, login) — EventSub, API und Verdrahtung getrennt prüfbar — kostet nur Dateien.
- **Aufgabe 17:** Moderator-Status beim Abgleich jede Minute statt seltener — nach /mod soll das Dashboard es schnell zeigen — ein Aufruf je Minute mehr.
- **Aufgabe 17:** Nach Bann oder Entzug ruht der Kanal, bis der Streamer den Bot aus- und einschaltet oder der Server neu startet — „kein Dauerversuch“ — nach einem Entbannen muss er einmal schalten.
- **Aufgabe 17:** Gemeinsamer Chat (Shared Chat): Nachrichten aus dem anderen Kanal werden nicht beantwortet — sonst antwortet der Bot doppelt oder mit den Werten des falschen Kanals — Zuschauer des anderen Kanals bekommen hier keine Antwort.
- **Aufgabe 17:** echte Verbindung zu Twitch ungeprüft, weil Bot-Konto und .env fehlen — Logik über nachgestellte Leitung geprüft, 38 Gegenproben — zeigt sich erst beim ersten Anmelden des Bots.
- **Aufgabe 18:** dueTimer bekommt liveSince statt live — der Abstand zählt frühestens ab Streambeginn, sonst feuern am Anfang alle Timer hintereinander — wer gleich zu Beginn einen Timer will, muss ihn kürzer stellen.
- **Aufgabe 18:** Neu oder wieder eingeschaltet beginnt ein Timer mit dem vollen Abstand — sonst schreibt er sofort.
- **Aufgabe 18:** !vergissmich behält je Kanal nur Twitch-ID und Zeitpunkt (opt_out), auch über die 180 Tage hinaus — sonst zählt die nächste Runde wieder — gehört in die Datenschutzerklärung.
- **Aufgabe 18:** 17 bekannte Bots (Nightbot, StreamElements …) zählen bei der Zuschauzeit nicht — sonst führen sie !top an — ein dort fehlender Bot zählt mit.
- **Aufgabe 18:** Was Twitch von einem Timer nicht annimmt, entfällt bis zum nächsten Abstand — Spec „entfällt ohne Nachholen“.
- **Aufgabe 19:** zusätzliche Dateien AnswerField, TrackingDialog, own.ts, shared/entries.ts — Antwortfeld und Platzhalter teilen sich Befehle und Timer, die festen Sucheinträge sind so in npm run check prüfbar — kostet nichts.
- **Aufgabe 19:** Platzhalter-Auswahl auch im Timer-Blatt statt nur des Hinweises aus dem Entwurf — derselbe Baustein, spart den Wechsel zum Reiter — Blatt etwas länger.
- **Aufgabe 19:** Zitate stehen im Blatt von !quote mit Löschen — die Route gab es, sonst käme niemand an ein falsches Zitat heran — nicht im Entwurf.
- **Aufgabe 19:** Speichern mit Knopf in Befehl und Timer, Overlays speichern weiter sofort — Plan verlangt die Rückfrage bei ungespeicherten Eingaben — zwei Arten im Dashboard.
- **Aufgabe 19:** Rückfrage zur Zuschauzeit nur beim ersten der beiden (!watchtime, !top) — gespeichert wird dasselbe.
- **Abschluss:** STREAK_SIGNED und die Verzögerung von Prime bleiben offen — braucht ein echtes Ranked-Spiel — bis dahin kann eine Serie ohne Vorzeichen falsch gedeutet werden.
- **Abschluss:** echtes Verhalten von Twitch, Discord und Epic ungeprüft — keine Zugangsdaten und keine Tests gegen Live-Dienste — zeigt sich bei der Abnahme.
- **Abschluss:** check:db und Aussehen hat der Prüfer ausgelassen, beides hier gelaufen (44 Datenbank-Prüfungen, Sichtprüfung 1440, 1024, 390) — kostet nichts.
- **Abschluss:** ein Aufstieg, der erst nach einem Ausfall von Prime erkannt wird, spielt ab — das Overlay sieht ihn zum ersten Mal, die Spezifikation vergleicht weiter — kommt dann verspätet.
- **Abschluss:** pending im Prime-Transport, Speicher der Pausen, 180 Tage Spiele je Suche bleiben — unkritisch für die Beta — bei Hunderten Streamern neu messen.
- **Abschluss:** abgemeldete Sitzungen nur im Speicher, Pausierte können ihr Konto nicht selbst löschen — Letzteres vor dem Ausrollen klären (steht im README) — bis dahin löscht der Betreiber von Hand.
- **Abschluss:** Rechtliches (Clips, Regeln von Epic, Datenschutztext) liegt beim Nutzer.

- **Befehle 2:** Standard sind nur fünf, der Rest sind Vorlagen, Stufen nur User und Nur Mods, Kategorien (Nutzer, Entwurf E6) — Abos, VIPs und „nur ich“ gibt es nicht mehr, Migration 003 macht daraus User und Nur Mods.
- **Befehle 2:** Kategorien haben auch „Löschen“ — sonst bleiben leere stehen — die Befehle darin bleiben.
- **Befehle 2:** Migration 003 löscht die alten Standard-Zeilen außer den fünf, auch geänderte — sie stehen als Vorlage bereit — eigene Texte daran gehen verloren (bisher nur der Nutzer selbst).
- **Befehle 2:** !vergissmich ohne Zeile und ohne Schalter — das Recht auf Löschen soll niemand abschalten können — der Text ist fest.
- **Befehle 2:** Reiter Standard ohne Suche — fünf Zeilen — die Suche oben findet sie trotzdem.

- **Ausprobieren:** Die Schalter „Aufstieg abspielen“ und „Abstieg abspielen“ gelten beim Testen nicht — wer testet, will es sehen — nur für dieses eine Overlay.
- **Ausprobieren:** Die Knöpfe ruhen, solange in der Vorschau ein Aufstieg oder Abstieg läuft — sonst überlagern sich zwei — fünf Sekunden.
- **Breite:** „Als Bot schreiben“ steht in der breiten Übersicht unter dem Overlay statt in der mittleren Spalte wie im Bild — dort war Platz — eine Zeile CSS zurück.

- **Studio:** Bilder liegen in der Datenbank, nicht auf der Platte — ein Ort für Sicherung und „Konto löschen“ — bis zu 10 MB je Streamer.
- **Studio:** Hochladen als JSON mit Base64 statt roher Datei — der Schutz „ändernde Anfragen nur als JSON“ bleibt ohne Ausnahme — ein Drittel mehr Daten beim Hochladen.
- **Studio:** Kein Mehrfachauswählen, kein Zoom, keine mehrzeiligen Texte — reicht für 30 Bausteine — lässt sich nachrüsten.
- **Studio:** Beim Aufstieg verschwindet die ganze eigene Karte unter der Animation, auch was weiter weg steht — wie bei den fertigen Karten — fünf Sekunden.
- **Studio:** Ein Text, der nicht in seinen Kasten passt, wird kleiner statt abgeschnitten — „Grand Champion III“ ist dreimal so lang wie „Gold I“.

- **Beta:** Plätze zählen auch bei offener Beta — sonst gäbe es bei „Offen“ keine Grenze für die Anfragen an Prime — bisher zählten sie nur mit Discord.
- **Beta:** „Geschlossen“ lässt auch Freigegebene nicht neu hinein — so steht es an der Auswahl — wer jemanden einzeln dazuholen will, stellt kurz um.
- **Beta:** Wer die Rolle verloren hat, bekommt im Admin Dashboard „Freigeben“ statt „Fortsetzen“ wie im Bild — Fortsetzen allein brächte die Rolle nicht zurück — ein Wort.
- **Beta:** Konten löscht das Admin Dashboard nur, wenn sie nicht aktiv sind — gegen Versehen — erst anhalten oder sperren.
- **Beta:** Beim Löschen im Admin Dashboard bleibt die Verbindung bei Discord bestehen — der Schlüssel ist mit dem Geheimnis von Ballcam versiegelt — trennen kann sie die Person selbst.
- **Beta:** Gesperrte behalten ihre Daten, bis jemand löscht — sonst verschwände der Grund mit — sie können selbst löschen, die Sperre bleibt.
- **Beta:** Anhalten überlebt kein Selbstlöschen — Anhalten ist keine Strafe, wer jemanden fernhalten will, sperrt — wer angehalten ist und eine Rolle hat, kann neu anfangen, ohne seine Daten.
- **Beta:** Die 90 Tage laufen nur, solange die Pause gilt — bei „Offen“ und während einer Sperre ruhen sie, danach beginnen sie neu — ein Konto bleibt länger als 90 Tage, wenn hin und her geschaltet wird.
- **Beta:** Ballcam startet nicht, wenn sich die Einstellungen der Beta beim Start nicht lesen lassen — sonst gälte kurz keine Sperre — die Datenbank ist ohnehin Voraussetzung.
- **Beta:** Ändert sich während einer Anmeldung, wer darf (Art, Rollen, Leute von Hand), beginnt sie von vorn — der Discord-Schritt hat mit dem alten Stand geprüft — wer gerade mitten in der Anmeldung ist, muss Discord noch einmal bestätigen.

## Behoben nach dem Review

- I1 Overlay sperrt sich nach Abbruch beim Verbinden aus — „Trennt OBS, während die Datenbank noch sucht …“ und „Ist der Browser beim Verbinden schon weg …“ RED→GREEN, suite grün
- I2 gelöschte Befehle und Timer leben weiter — „Konto löschen meldet dem Bot …“, „Pause und Löschen melden sich …“ RED→GREEN, suite grün
- I3 Anfragegrenze über /%61pi/ umgehbar — „Verschlüsselt geschrieben zählt dieselbe Adresse genauso“ RED→GREEN, suite grün
- I4 verspätete Animationen — „Nach dem Aufwachen spielt nichts Altes …“, „Eine falsch gehende Uhr …“, „Jede Nachricht trägt die Uhrzeit …“ RED→GREEN, suite grün
- I5 Zahlen nach dem Stream — „Nach dem Stream bleiben seine Zahlen stehen …“ RED→GREEN, suite grün
- I6 !vergissmich — drei Prüfungen RED→GREEN, suite grün
- I7 ein Streamer bricht den Takt ab — drei Prüfungen RED→GREEN, suite grün
- I8 Demo-Nutzer im echten Betrieb — „Der Demo-Nutzer bleibt nicht …“ (check:db) RED→GREEN, suite grün
- I9 Umlaute in Namen, Migration 002 — „Umlaute sind eigene Buchstaben …“ (check:db) RED→GREEN, suite grün
- I10 (selbst gefunden) Werte der Abfrage in Datenbankfehlern, also im Log — „Fehler der Datenbank tragen keine Werte …“ (check:db) RED→GREEN, suite grün
- I11 (vom Prüfer beiseitegelegt) write nach end() beendet den Server — „Zwischen Ende und close …“ RED→GREEN, suite grün
- Befehle 2, elf Befunde (Plan 2026-12-01): Migration nach jeder Anweisung abgebrochen und wiederholt, gleiches Ergebnis; 11 Gegenproben im Server, 7 in den Seiten, alle bemerkt

## Aufgeschoben

Am 01.12.2026 nach und nach erledigt, jeder Punkt mit einer Prüfung, die vorher scheiterte: „Gestern“ rund um die Zeitumstellung, Timer beim Feuern gelöscht, Abgleich des Chats zusammengefasst, Antworten von !cmd und !counter über 400 Zeichen, Zähler in Schritten, 422 und 429 von Twitch, keine Timer in gebannten Kanälen, anderes Konto ohne Neustart, Löschen nach 90 Tagen gegen neue Anmeldung, Name eines Overlays nach Escape, Mod ändert oder löscht den offenen Befehl, zusammengesetzte Emoji, Moderator-Status nach einer Minute, Node 24.16 in package.json. Beim Zurücksetzen nennt die Meldung den vergebenen Namen. Dazu „Epic-Konto fehlt“ beim Laden und die Sperre, einen Streamer als Bot anzumelden.

- Wer pausiert war und zurückkommt, behält seinen Platz, auch wenn die 20 voll sind. So gewollt: Er hatte ihn schon, und die Rolle vergibt der Betreiber.

## Abnahme

- 30.11.2026: Anmeldungen, Epic, Prime, Bot-Konto, !rank im Chat.
- 01.12.2026, OBS 33.0.3: Overlay als Browserquelle, Karten wechseln, aus- und einblenden, Neuverbinden nach Serverneustart. Auf einer Leinwand mit 1680 x 1050 ragt die Quelle über, Strg+F passt sie an.
- 01.12.2026, Teststream: Stream sofort erkannt, echter Shoutout (nur live). Prime trägt die Serie mit Vorzeichen (−1 → 1 → 2 nach zwei Siegen), STREAK_SIGNED = true stimmt.
- Offen: übrige Befehle im Chat, Timer, Spielerkennung und Aufstieg im Stream (Kategorie Rocket League), wie schnell Prime nachzieht.
