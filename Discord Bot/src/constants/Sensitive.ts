/**
 * W-0048: Fragen nach Zugangs- oder Zahlungsdaten. Die Formulare stehen
 * öffentlich auf unserer Domain (/bewerben/<server>). So etwas darauf stuft
 * Google Safe Browsing als Phishing ein und warnt dann vor allen Seiten.
 * W-0156: gilt genauso für die Fragen vor einem Ticket.
 */
export const SENSITIVE = /pass(wort|word)|kennwort|\btoken\b|\b2fa\b|zwei-?faktor|two-?factor|authenticator|backup-?codes?|wiederherstellungs-?code|recovery-?code|kreditkarte|credit ?card|\biban\b|\bcv[cv]\b|seed ?phrase/i;
