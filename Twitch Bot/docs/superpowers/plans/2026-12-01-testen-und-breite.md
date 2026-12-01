# In OBS ausprobieren, breite Bildschirme

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Streamer sehen vor dem Stream, ob Sieg, Niederlage, Aufstieg und Abstieg in OBS sitzen. Die Übersicht nutzt breite Bildschirme.

**Design (freigegeben vom Nutzer am 01.12.2026, „T2 und W3“, Bilder an W-0158):**

- **T2:** Kasten „In OBS ausprobieren“ im Overlay-Blatt, unter den Schaltern, mit Sieg, Niederlage, Aufstieg, Abstieg. Spielt einmal in OBS und in der Vorschau des Blatts. Zählt nicht, steht nicht in der Aktivität, ändert keine Werte. Ist der Streamer live und das Overlay in OBS offen, kommt vorher eine Rückfrage.
- **W3:** Ab 1900 Pixel Fensterbreite hat die Übersicht drei Spalten und darf 2300 Pixel breit werden. Die anderen Seiten bleiben bei 1480.

**Ansätze:** T1 (Knopf an den Schaltern) zeigt nur Aufstieg und Abstieg, T3 (unter der Vorschau) erklärt nicht, dass es nicht zählt. W1 lässt rechts viel leer, W2 nutzt die Breite nicht.

**Architecture:** Das Ereignis entsteht in `shared/cards.ts` (`testEvent`), damit Server und Vorschau dasselbe zeigen. Der Server schickt es nur an die Leitungen dieses einen Overlays. Was auf der Bühne abläuft, wandert aus `OverlayApp` in `src/cards/PlayingCard.tsx`, das auch die Vorschau nimmt.

## Global Constraints

- `testEvent(kind, state, at)`: Playlist ist die gezeigte. Aufstieg geht vom Rang darunter auf den eigenen, Abstieg vom eigenen auf den darunter. Ohne eigenen Rang (Platzierung, kein Wert) und bei Bronze I das Beispiel Diamant III und Champion I. Nach einem Abstieg und im Beispiel ohne MMR.
- `POST /api/overlays/:id/test { kind }` antwortet `{ obs: "played" | "closed" | "hidden" }`. Gesperrte Schalter „Aufstieg abspielen“ gelten hier nicht, wer testet, will es sehen. Höchstens 20 je Minute.
- Nichts davon geht in die Datenbank oder die Aktivität.

## Review Focus

1. Fremdes Overlay: 404, ohne Sitzung 401.
2. Zwei Overlays offen: Nur das getestete spielt.
3. Overlay ausgeblendet (andere Kategorie): Hinweis statt Stille.
4. Mehrfach schnell geklickt: Die Vorschau bleibt am Ende sauber stehen.
5. Fenster über und unter 1900 Pixel: nichts läuft über.

### Task 1: Server

- [x] Prüfungen in `overlay.check.ts` (Ereignis je Art und Rang, nur dieses Overlay, zu, ausgeblendet, 404, 401, unbekannte Art), scheitern sehen.
- [x] `testEvent` in `shared/cards.ts`, `test()` im Hub, Route.

### Task 2: Blatt

- [x] `PlayingCard`, `OverlayApp` und `OverlayPanel` nehmen sie, Kasten mit vier Knöpfen und Rückfrage.

### Task 3: Breite

- [x] `OverviewPage` mit drei Spalten, `Shell` mit breiterem Inhalt auf `/`.

### Task 4: Abschluss

- [x] Sichttest 1440, 1024, 390, 1920, 2560, Gegenproben, Spezifikation, alle Prüfungen, Commit.
