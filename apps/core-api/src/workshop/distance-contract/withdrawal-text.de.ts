import type { WithdrawalTextBundle } from './withdrawal-text.source.js';

/**
 * Germany (AUT-4239). `instruction` and `modelForm` are the official models of Anlage 1 and Anlage 2 EGBGB
 * (art_253anlage_1.html and art_253anlage_2.html on www.gesetze-im-internet.de; EGBGB as last amended by
 * BGBl. 2026 I Nr. 321), handed in by the product owner on 2027-01-02. Filled as the Gestaltungshinweise say for a
 * service contract with an online withdrawal function: [1] a, [2], [3] first part, [6]; [4] and [5] concern goods
 * and are left out. Do not reword them.
 * `information` and `earlyStartConsent` (the ticket's draft) are not from the annex and need legal review.
 */
export const DE_WITHDRAWAL_TEXTS: WithdrawalTextBundle = {
  version: 'de-egbgb-2026-321',
  de: {
    information: [
      'Unternehmer: {{traderName}}, {{traderAddress}}, Telefon {{traderPhone}}, E-Mail {{traderEmail}}.',
      'Die vereinbarten Arbeiten und der Gesamtpreis einschließlich aller Steuern stehen im Kostenvoranschlag, den Sie mit diesem Auftrag annehmen.',
      'Wenn Sie verlangen, dass wir vor Ablauf der 14 Tage beginnen, verlieren Sie Ihr Widerrufsrecht, sobald der Auftrag vollständig erledigt ist.',
    ],
    instruction: [
      'Widerrufsrecht',
      'Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.',
      'Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.',
      'Um Ihr Widerrufsrecht auszuüben, müssen Sie uns ({{traderName}}, {{traderAddress}}, Telefon {{traderPhone}}, E-Mail {{traderEmail}}) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist. Sie können Ihr Widerrufsrecht auch online unter dem Link, über den Sie diesen Auftrag erteilt haben, ausüben. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.',
      'Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.',
      'Folgen des Widerrufs',
      'Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.',
      'Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.',
    ],
    modelForm: [
      '(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)',
      'An {{traderName}}, {{traderAddress}}, {{traderEmail}}:',
      'Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)',
      'Bestellt am (*)/erhalten am (*)',
      'Name des/der Verbraucher(s)',
      'Anschrift des/der Verbraucher(s)',
      'Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)',
      'Datum',
      '(*) Unzutreffendes streichen.',
    ],
    earlyStartConsent:
      'Ich möchte, dass Sie sofort beginnen, auch vor Ablauf der 14 Tage. Ich weiß, dass ich mein Rücktrittsrecht verliere, sobald der Auftrag vollständig erledigt ist.',
  },
};
