# J-0064: Teams-Bereich, Entwürfe (Runde 2)

Statische HTML-Dateien, ein Stil mit dem Bot-Dashboard (Oxanium/Rajdhani/Orbitron, abgeschnittene Ecken, Karten mit leuchtender Kante, Speicherleiste unten). Reiter und Schritte laufen ohne JavaScript über Radio-Knöpfe.

## Unübersichtlichkeiten heute
- „Kanal“ steckt an drei Orten: Übersichtskanal (Reiter „Kanal & Darstellung“), Info-Kanal (Team-Info, Fach „Kanal“) und Kategorie/Kanäle in jeder Teamkarte.
- Die Namensvorlagen für Kategorie, Info-, Text- und Voice-Kanal liegen im Fach „Vorlagen“ der Team-Info, gelten aber für alle Team-Kanäle.
- Das Fach „Kanal“ mischt Schalter (Team-Info an, Panel ersetzen), Teamwahl, Verknüpfen, Anlegen und Veröffentlichen. Es zeigt nur ein Team zugleich.
- „Kanal & Darstellung“ hat sieben Zeilen von Kanal bis Abzeichen und einen eigenen Speichern-Knopf; sonst gilt ein Speichern für alles.
- Die Vorschau der Kanalnamen gibt es nirgends; man sieht erst nach dem Speichern, wie Discord heißt.

## Varianten
- A `variante-a-reiter.html`: Seitenkopf mit Reitern Teams | Übersicht | Team-Info | Kanäle | Team Move. Info-Kanäle aller Teams in einer Tabelle, Namensvorlagen im Reiter Kanäle mit Beispiel je Zeile und Discord-Kanalliste daneben.
- B `variante-b-assistent.html`: vier Schritte (Wohin, Namen, Nachricht, Prüfen), im letzten steht, was der Bot tut. Für die Ersteinrichtung.
- C `variante-c-vorschau.html`: Fächer links, rechts eine feste Live-Vorschau aus Kanalliste und Team-Info-Karte. Nummern verbinden Fach und Vorschau.

## Was es im Code gibt (und was nicht)
Vorhanden: Stil Klar/E-Sport/Eigene, sechs Vorlagen (`INFO_NAME_KINDS`), Platzhalter `{team} {server} {tag} {dot}`, Kategorie je Team (ganze Kategorie oder einzelne Kanäle), „Rechte angleichen“. Nicht vorhanden: eine Reihenfolge der Kanäle und eine eigene Emoji-Auswahl; Emojis stehen nur in den Vorlagen.

## Umsetzung (nur Hinweise, hier wurde kein Produktivcode geändert)
Betroffen: `src/dashboard/client/pages/GuildTeams.ts` (`board()`, `boardTabs`, `paint`), `layout/TeamInfoEditor.ts` (Fächer `templates`, `channel`), `layout/SettingsStudio.ts`, `style.css`; danach `npm run build:dashboard` und Bundle einchecken. Bot-Seite bleibt unverändert, solange `settings.info` gleich bleibt.

## Gewählt: Variante C (Live-Vorschau), Stufen für die Umsetzung
1. Neuer Reiter „Team-Info & Kanäle“ in `boardTabs` (GuildTeams.ts). „Team-Info“ und das Fach „Kanal“ fallen dort weg; der Übersichtskanal bleibt in „Kanal & Darstellung“.
2. Zweispaltiges Layout: links Fächer als `<details>` (Kanal, Design der Team-Kanäle, Texte, Bereiche & Hintergrund, Knöpfe), rechts eine feste Vorschau. Das Fach „Vorlagen“ (Kanalnamen) wandert aus `TeamInfoEditor.ts` in das Fach „Design der Team-Kanäle“; das Aussehen (Standard/Schlicht/Matchday) kommt zu „Bereiche“.
3. Vorschau: Kanalliste aus `INFO_NAME_PLACEHOLDERS`/`InfoNamesOfStyle` und den Teamfarben (`ColorDot`) im Client berechnen; die Karte weiter vom Bot (`info.preview`). Teamwahl als Segment oben in der Vorschau, geänderte Namen mit gelber Kante.
4. Ein Speichern über die bestehende Speicherleiste; den eigenen Speichern-Knopf von „Kanal & Darstellung“ entfernen.
5. Danach `npm run build:dashboard`, Bundle einchecken, `npm run check:dashboard` laufen lassen. Bot-Seite bleibt unverändert, solange `settings.info` gleich bleibt.
Offen: Entwurf wurde nicht im Browser gerendert, vor der Umsetzung einmal ansehen und die Breite der linken Spalte (430px) prüfen.
