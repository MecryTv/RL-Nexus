# Karten-Studio (W-0159)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Streamer bauen eigene OBS-Rangkarten frei aus Bausteinen. Die acht fertigen Karten bleiben, wie sie sind.

**Design:** Entwurf K2 (`docs/entwurf/studio.html`), gewählt vom Nutzer am 01.12.2026. Große Bühne 1920 × 1080, Bausteine unten im Dock, Inspektor schwebt rechts, Leiste oben. Einstieg auf der Seite Overlays (KE).

**Ansätze:** Freie Bausteine als JSON-Dokument, gezeichnet von derselben React-Komponente im Studio, in der Vorschau und in OBS (gewählt). Verworfen: eigenes HTML/CSS vom Nutzer (Sicherheit im Overlay), Bild mit Platzhaltern (nichts bewegt sich).

**Architecture:** `shared/studio.ts` kennt Bausteine, Grenzen, Vorlagen und prüft ein Dokument (`parseCard`), auf dem Server bei jedem Speichern. `cards` und `card_images` in der Datenbank. Ein Overlay zeigt entweder eine fertige Karte (`card`) oder eine eigene (`card_id`); wird die eigene gelöscht, gilt wieder die fertige. `src/cards/OwnCard.tsx` zeichnet, `PlayingCard` nimmt sie statt der fertigen Karte.

## Global Constraints

- Je Streamer 5 Karten, je Karte 30 Bausteine, 10 Bilder, je Bild 1 MB und höchstens 4096 × 4096, PNG, JPEG oder WebP (an den ersten Bytes erkannt, SVG nie).
- Bausteine: Abzeichen, Rangname, MMR, Division, Playlist, Höchststand, Siege, Niederlagen, MMR heute, Serie, Letzte Spiele, Siegquote, Text, Fläche, Bild.
- Ein fehlender Wert ist „–“ oder der Baustein verschwindet („Ohne Wert ausblenden“). Nie 0.
- Text höchstens 120 Zeichen, reiner Text. Farben nur `rank` oder `#rrggbb`. Nichts davon wird als HTML oder CSS eingesetzt.
- Bilder liegen unter `/api/images/<Schlüssel>`, 32 Hex-Zeichen, ohne Sitzung (OBS hat keine), mit festem Typ, `nosniff` und eigener CSP. Wer den Schlüssel nicht kennt, findet sie nicht.
- Gespeichert wird mit dem Knopf. In OBS ändert sich die Karte erst danach.
- Tastatur: Pfeile 1 px, mit Umschalt 10 px, Entf löscht, Strg+D dupliziert, Strg+Z und Strg+Y, Escape hebt die Auswahl auf, Tab geht durch die Bausteine.

## Review Focus

1. Dokument mit erfundenen Feldern, riesigen Zahlen, fremdem Bild: abgelehnt, nichts landet in OBS.
2. Karte wird gelöscht, während sie in OBS läuft: Die fertige Karte erscheint, nichts bricht.
3. Bild gelöscht, das noch benutzt wird: Platz bleibt leer, kein kaputtes Symbol.
4. Zwei Tabs speichern dieselbe Karte: Der zweite überschreibt nicht still.
5. Ungespeicherte Änderungen beim Verlassen (Knopf, Zurück, Tab schließen): Rückfrage.

### Task 1: Dokument, Datenbank, Routen

- [ ] Prüfungen `studio.check.ts`, `db/studio.check.ts`, scheitern sehen.
- [ ] `shared/studio.ts`, Migration `004_karten.sql`, `server/overlay/cards.ts`, `server/routes/cards.ts`, Suche, Grenzen.

### Task 2: Bühne und OBS

- [ ] `IOverlayState.own`, `peaks`, `streamer`; `OwnCard`, `PlayingCard`; Testen und Sieg/Niederlage bewegen die passenden Bausteine.

### Task 3: Studio

- [ ] `src/studio/`: Verlauf (rein, geprüft), Bühne mit Ziehen, Größe, Drehen, Rasten, Dock, Inspektor, Ebenen, Bilder, Vorlagen, Handy.

### Task 4: Einstieg

- [ ] Seite Overlays mit eigenen Karten, Auswahl im Overlay-Blatt, Sichttest 1440, 1024, 390, 2560, Tastatur, Spezifikation, README, Commit.
