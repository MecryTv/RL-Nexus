-- J-0073: Die Willkommenskarte kommt erst, wenn alle Pflicht-Peaks (1v1, 2v2, 3v3 je nach Rechnung) stehen.
-- cards = 0: Für diese Frage kommt keine Karte (Person stand schon im Kader und wird nur nach
-- einem fehlenden Peak gefragt). Alles andere bleibt wie in 069: Ob eine Karte schon steht, zeigt `welcomes`.
ALTER TABLE team_peak_asks
    ADD COLUMN IF NOT EXISTS cards TINYINT(1) NOT NULL DEFAULT 1 AFTER dm_failed;
