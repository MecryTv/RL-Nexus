# Ballcam-Beta im Admin Dashboard (W-0160)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Das Admin Dashboard verwaltet die Closed Beta von Ballcam: wer hineindarf, wer sie benutzt, Plätze und Grenzen.

**Design:** Entwurf A1 (`docs/entwurf/beta-admin.html`), gewählt vom Nutzer am 01.12.2026. Eigener Bereich „Ballcam“ mit der Seite „Closed Beta“ und den Reitern Streamer, Zugang und Grenzen. Zugang über Rollen und eine Liste von Hand.

**Ansätze:** Beide Programme teilen sich die Datenbank `rlnexus_twitch`, das Admin Dashboard schreibt, Ballcam liest alle 15 Sekunden (gewählt, wie `rlnexus_backups`). Verworfen: interne Schnittstelle mit Token (zweiter Weg, der ausfallen kann), Einstellungen in der `.env` (braucht Neustart).

**Architecture:** Neue Tabellen in `rlnexus_twitch` (Migration 005 von Ballcam): `beta_settings`, `beta_people`, `heartbeat`, dazu `streamers.held_at`. `server/beta.ts` in Ballcam hält den Stand im Speicher; `access.ts` entscheidet damit. Das Admin Dashboard liest und schreibt über `server/ballcam/store.ts` mit vollem Tabellennamen.

## Global Constraints

- Arten: Closed Beta (Rolle oder von Hand), Geschlossen (niemand Neues, wer drin ist bleibt), Offen (jeder mit Twitch, ohne Discord). Plätze 1 bis 500.
- Reihenfolge: gesperrt schlägt alles, dann angehalten (von Hand pausiert), dann freigegeben, dann Rollen.
- Ohne Zeile in `beta_settings` gilt, was in der `.env` und in `config.ts` steht. Fällt die Datenbank aus, gilt der letzte Stand.
- Grenzen: Overlays, eigene Karten, Bilder, eigene Befehle, Kategorien, eigene Platzhalter, Zitate, Timer. Was schon da ist, bleibt auch über der Grenze.
- Pausieren und Sperren wirken spätestens nach 15 Sekunden: Dashboard zu, Overlay aus, Bot still. Daten bleiben 90 Tage (pausiert), bei gesperrt bis jemand löscht.
- Jede Änderung steht im Protokoll des Admin Dashboards. Tokens, Schlüssel und Zuschauerdaten liest das Admin Dashboard nie.
- Pausierte und Abgelehnte können ihr Konto auf der Anmeldeseite selbst löschen, nach der Anmeldung mit Discord.

## Review Focus

1. Gesperrter Streamer mit Rolle und offener Sitzung: sofort draußen, Overlay aus.
2. Alle Rollen entfernt, Art Closed: niemand wird durch einen leeren Wert hineingelassen.
3. Grenze unter dem Bestand: nichts wird gelöscht, nur Neues abgelehnt.
4. `rlnexus_twitch` fehlt oder ist älter: Die Seite sagt das, das Admin Dashboard läuft weiter.
5. Nachprüfen der Rollen und Handfreigabe gleichzeitig: Die Handfreigabe gewinnt.

### Task 1: Ballcam

- [ ] Prüfungen `access`, `recheck`, `auth`, `beta.check.ts`, `db/beta.check.ts`; Migration 005, `server/beta.ts`, `access.ts`, `recheck.ts`, `routes/auth.ts`, dynamische Grenzen samt `limits` in `/api/me`, Herzschlag, Selbstlöschen.

### Task 2: Admin Dashboard, Server

- [ ] `server/ballcam/store.ts`, `server/routes/ballcam.ts`, Prüfungen mit und ohne Datenbank, Protokoll.

### Task 3: Admin Dashboard, Seite

- [ ] Bereich in `nav/areas.ts`, `src/ballcam/`, Sichttest 1440, 1024, 390 mit nachgestellter API.

### Task 4: Abschluss

- [ ] Spezifikation, README beider Teile, alle Prüfungen (`check:*` beider Teile), Commit.
