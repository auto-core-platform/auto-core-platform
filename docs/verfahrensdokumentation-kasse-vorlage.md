# Verfahrensdokumentation Kasse (Deutschland): Vorlage für Autohäuser mit ACP

> **Diese Vorlage ersetzt keine Prüfung durch eine Steuerberaterin oder einen Steuerberater.** Sie ist weder steuerlich noch rechtlich geprüft. Die offenen Fragen stehen in Abschnitt 14.

**So verwenden Sie die Vorlage**

1. Für jedes Unternehmen (Rechtsträger) eine Kopie anlegen und **außerhalb** dieses öffentlichen Repositorys aufbewahren.
2. Jede Stelle mit **«AUSFÜLLEN: …»** selbst ausfüllen. Unzutreffendes streichen und begründen.
3. Die Beschreibung von ACP (Abschnitte 3 bis 11) mit dem eigenen Ablauf vergleichen. Abweichungen aufschreiben.
4. Bei jeder Änderung eine neue Version anlegen. Alte Versionen aufbewahren (Abschnitt 13).

**Stand der Vorlage:** 27.12.2026, Code-Stand `0ceb6bb2`. Beschrieben ist nur, was gebaut ist. Abschnitt 12 nennt, was fehlt.

> **Echtbetrieb noch nicht möglich.** Jede deutsche Kasse wird derzeit als **Testumgebung** angelegt. ACP hat noch keinen Weg, sie auf den Echtbetrieb umzustellen. In einem produktiven ACP nimmt eine solche Kasse nur in einem als Test markierten Mandanten Zahlungen an, und jeder Beleg trägt „TEST – kein gültiger Beleg“. Für echte Umsätze darf diese Dokumentation erst verwendet werden, wenn der Echtbetrieb freigeschaltet und die Vorlage darauf angepasst ist.

Die Vorlage folgt der Gliederung der GoBD: allgemeine Beschreibung, Anwenderdokumentation, technische Systemdokumentation und Betriebsdokumentation. Der Text ist für ACP neu geschrieben. Die kostenlose Muster-Verfahrensdokumentation zur Kassenführung des DFKA ([dfka.net](https://dfka.net/unsere-themen/muster-vd-kasse/)) wurde **nicht** übernommen, weil keine offene Lizenz für sie festgestellt wurde; ihre Nutzungsbedingungen wurden nicht gelesen. Sie kann als Prüfliste dienen.

## 1. Unternehmen und Verantwortliche

| Angabe | Eintrag |
|---|---|
| Unternehmen, Rechtsform, Anschrift | «AUSFÜLLEN: …» |
| Steuernummer, USt-IdNr. | «AUSFÜLLEN: …» |
| Zuständiges Finanzamt | «AUSFÜLLEN: …» |
| Versteuerung | Vereinbarte Entgelte (Soll). ACP lässt die Betriebsart nur damit zu. |
| Verantwortlich für die Kassenführung | «AUSFÜLLEN: Name, Funktion» |
| Meldung an das Finanzamt (§ 146a Abs. 4 AO) | «AUSFÜLLEN: Name» |
| Archiv und Prüfungsexport | «AUSFÜLLEN: Name» |
| Betrieb von ACP (Server, Sicherung, Updates) | «AUSFÜLLEN: Betreiber, Ansprechperson» |
| Buchhaltung, Steuerberatung | «AUSFÜLLEN: …» |

## 2. Standorte, Kassen und Geräte

### 2.1 Standorte und Kassen

ACP ist die Kasse. Je Standort gibt es eine TSE, je Kasse einen eigenen Bargeldbestand und eigene Abschlüsse.

| Standort | Kasse (Name in ACP) | Seriennummer Kasse | TSE-Seriennummer | In Betrieb seit | Außer Betrieb | Kassenlade / Aufbewahrungsort des Bargelds |
|---|---|---|---|---|---|---|
| «AUSFÜLLEN» | «AUSFÜLLEN» | «AUSFÜLLEN» | «AUSFÜLLEN» | «AUSFÜLLEN» | | «AUSFÜLLEN» |

Die Werte stehen unter **Einstellungen → Kassen**, die Angaben zur Meldung unter **Daten fürs Finanzamt**.

Safe je Standort (Ort, Zugriff): «AUSFÜLLEN: …»

### 2.2 Arbeitsplätze, Drucker, Kartenterminals

ACP läuft im Browser. ACP steuert weder Kassenlade noch Kartenterminal: Kartenzahlungen werden am Terminal durchgeführt und in ACP als „Karte“ mit Betrag erfasst.

| Gerät | Hersteller, Modell, Seriennummer | Standort | Bemerkung |
|---|---|---|---|
| Arbeitsplätze (Rechner, Tablet) | «AUSFÜLLEN» | «AUSFÜLLEN» | |
| Bondrucker (80 mm) / Bürodrucker | «AUSFÜLLEN» | «AUSFÜLLEN» | |
| Kartenterminals | «AUSFÜLLEN» | «AUSFÜLLEN» | Zahlungsdienstleister: «AUSFÜLLEN» |

## 3. System und Version

| Baustein | Beschreibung |
|---|---|
| Software | Auto Core Platform (ACP), Webanwendung mit Server und PostgreSQL-Datenbank |
| Betriebsart | **ACP mit TSE** (Einstellungen → Rechtsträger) |
| TSE | Cloud-TSE fiskaly SIGN DE, nur vom ACP-Server aufgerufen |
| DSFinV-K | Wird aus den Tagesabschlüssen über die DSFinV-K-Schnittstelle des TSE-Anbieters erstellt |
| Belege | PDF, 80 mm oder A4 |

**Verwendete ACP-Version.** ACP zeigt die Version in keiner Bildschirmmaske. Sie steht unter `https://«AUSFÜLLEN: Adresse von ACP»/version.json`. Nach jedem Update hier eine Zeile ergänzen; die Änderungen je Version liefert der Betreiber.

| Version | Von | Bis | Änderung an der Kasse |
|---|---|---|---|
| «AUSFÜLLEN» | «AUSFÜLLEN» | | «AUSFÜLLEN» |

Vertrag mit dem TSE-Anbieter, Zertifikat der TSE und dessen Gültigkeit: «AUSFÜLLEN: …» ACP warnt nicht, wenn das Zertifikat abläuft.

## 4. Wer darf was

### 4.1 Rollen in ACP

„Verkauf“ umfasst auch Serviceannahme und Teileverkauf. Mechaniker und Demo-Benutzer haben keinen Zugriff auf die Kasse. Buchhaltung und Verkauf arbeiten nur an Standorten, denen sie zugeordnet sind.

| Tätigkeit | Inhaber, Administrator | Buchhaltung | Verkauf |
|---|---|---|---|
| Kassieren, Beleg erneut drucken | ja | ja | ja |
| Geld bewegen, Safe zur Bank, Safe zählen, Kassenbuch ansehen | ja | ja | ja |
| Ausgabe erfassen, Sonstige Einnahme | ja | ja | ja, über dem Limit mit zweiter Person |
| Private Einlage oder Entnahme | ja | nein | nein |
| Alte Rechnung kassieren | ja | ja | ja |
| Alte Rechnung auszahlen, Kundenguthaben auszahlen | ja | ja | nein |
| Stornieren, Berichtigen, Zahlart berichtigen | jede Buchung | jede Buchung | nur eigene, am selben Tag, vor dem Abschluss |
| Zwischenbericht, Kasse zählen und abschließen | ja | ja | ja |
| Als zweite Person bestätigen | ja | ja | nein |
| Kassenliste ansehen, Prüfungsexport erstellen und laden | ja | ja | nein |
| Kasse anlegen, einrichten, außer Betrieb nehmen, Limits, Benutzerliste, Daten fürs Finanzamt | ja | nein | nein |

- Je Kasse kann eine **Benutzerliste** gesetzt werden. Ist sie nicht leer, gilt sie für alle Rollen, auch für Inhaber. Sie gilt nicht für „Safe zur Bank“ und „Safe zählen“.
- **Limits** je Unternehmen: Kleinausgabe (Vorgabe 100,00 €) und Zähldifferenz (Vorgabe 10,00 €). Genau das Limit braucht keine zweite Person.
- Niemand bestätigt die eigene Anfrage. Beide Personen werden gespeichert. Die Freigabe einer Ausgabe oder sonstigen Einnahme gilt für Person, Kasse und Betrag, nicht für den Zweck. Die bestätigende Person sieht Name und Betrag, deshalb vorher den Beleg ansehen.
- Zugangsregel (eigenes Konto je Person, keine geteilten Kennwörter, Sperre beim Austritt): «AUSFÜLLEN: …»

### 4.2 Personen

| Name | Rolle | Kassen | Eingewiesen am | Ausgeschieden am |
|---|---|---|---|---|
| «AUSFÜLLEN» | «AUSFÜLLEN» | «AUSFÜLLEN» | «AUSFÜLLEN» | |

Gesetzte Limits: «AUSFÜLLEN: Kleinausgabe …, Zähldifferenz …» Privatinhaber (nur Einzelunternehmen oder Personengesellschaft): «AUSFÜLLEN: ja/nein»

## 5. Zahlungen

### 5.1 Rechnung kassieren

1. Auf der Rechnung **Kassieren** wählen. Ein Vorgang kann mehrere offene Rechnungen desselben Kunden am selben Standort enthalten, auch als Teilbetrag.
2. Beim Öffnen vergibt ACP die nächste Vorgangsnummer der Kasse und beginnt die TSE-Transaktion.
3. **Bar**, **Karte** oder **Beides** wählen; bei Bar kann „Bar gegeben“ erfasst werden, ACP zeigt das Rückgeld. Bargeld wird den Rechnungen in der angezeigten Reihenfolge zugeordnet, die Karte deckt den Rest.
4. **Bezahlt** speichert die Zahlung und beendet die Transaktion mit Signatur.

Die Zahlung einer Rechnung wird als Ausgleich einer Forderung (`Forderungsaufloesung`) mit Rechnungsnummer und Betrag im Feld 0 % aufgezeichnet; die Umsatzsteuer steht auf der Rechnung. Überweisungen laufen nicht über die Kasse.

Kassiert werden kann nicht, solange ein früherer Tag nicht abgeschlossen ist oder gerade gezählt wird.

**Abbruch.** Wird der Dialog geschlossen oder 15 Minuten nicht bedient, ist der Vorgang abgebrochen. Ein serverseitiger Auftrag bricht liegen gebliebene Vorgänge nach 60 Minuten ab. Die Nummer bleibt vergeben, der Abbruch wird im Export geführt.

### 5.2 Bargeld ab 10.000 €

Ab 10.000,00 € Bargeld in einem Beleg, oder für eine Rechnung zusammen mit früheren Barzahlungen, verlangt ACP die Bestätigung **Pflichten geprüft** (Geldwäschegesetz). ACP speichert diese Bestätigung **nicht** und prüft selbst nichts.

Eigener Ablauf zur Identifizierung und Dokumentation: «AUSFÜLLEN: wer, wie, wo abgelegt»

### 5.3 Rechnungen aus dem alten System

**Finanzen → Kassenbuch → Alte Rechnung kassieren** mit alter Rechnungsnummer, Datum, Kunde, Betrag und Zahlart. ACP legt keine Rechnung an und kennt den offenen Betrag nicht; eine bereits gebuchte Nummer muss bestätigt werden. Offenen Betrag vorher prüfen in: «AUSFÜLLEN: Liste der Buchhaltung»

### 5.4 Beleg

ACP speichert Belegdaten für Rechnungszahlungen, alte Rechnungen (Zahlung und Auszahlung), Auszahlungen von Kundenguthaben und die Berichtigungen dieser Buchungen. **Geld bewegen**, **Ausgabe**, **Sonstige Einnahme**, **Privat** und die **Kassendifferenz** werden signiert, haben aber **keinen** druckbaren ACP-Beleg. Eigenbelege dafür: «AUSFÜLLEN: welche Vorgänge, wer unterschreibt, Ablage»

Nach dem Kassieren zeigt ACP den Schritt **Beleg**:

- **Bon drucken** oder **A4 drucken**; ab dem zweiten Druck steht „Kopie“ auf dem Beleg.
- **Kunde will Beleg elektronisch**: per **E-Mail** an die hinterlegte Adresse des Rechnungskunden (nur wenn der E-Mail-Versand eingerichtet ist) oder **QR-Code zeigen**. Der QR-Code enthält die Signaturdaten der TSE, **nicht** den Beleg selbst.
- **Nicht mitgenommen**: nach dem Druck wählbar.
- **Drucker defekt** mit Grund: wird protokolliert und schließt den Schritt auch ohne Beleg ab.

Den Schritt erzwingt nur die Bildschirmmaske. Nach Neuladen der Seite, nach „Berichtigen“ oder „Zahlart berichtigen“ im Kassenbuch und nach Auszahlungen von Kundenguthaben erscheint er nicht; dann den Beleg nachträglich drucken (Rechnung, Karte **Kassenbelege**, oder Kassenbuch).

Eigene Regel zur Belegausgabe: «AUSFÜLLEN: z. B. immer drucken und übergeben; E-Mail nur mit Einwilligung; QR-Code allein genügt nicht»

Der Beleg enthält: Name, Anschrift, Steuernummer oder USt-IdNr., Belegnummer, Datum, Beginn und Ende, Kasse, Bedienung, je Rechnung Nummer, Datum und Betrag mit Hinweis auf die Umsatzsteuer der Rechnung, Zahlarten, gegebenes Bargeld und Rückgeld sowie Transaktionsnummer, Signaturzähler, Seriennummern von Kasse und TSE, Prüfwert und QR-Code.

### 5.5 Anzahlungen

ACP hat in der Kasse **keinen eigenen Anzahlungsvorgang**. Eine **Anzahlungsrechnung** kann aber wie jede offene Rechnung über **Kassieren** bezahlt werden. ACP zeichnet das als `Forderungsaufloesung` im Feld 0 % auf und zeigt dabei keinen Hinweis. Ob das so zulässig ist, ist offen (Abschnitt 14).

Regel im Haus: «AUSFÜLLEN: Anzahlungen nur per Überweisung, oder Anzahlungsrechnung an der Kasse kassieren; wer darf das, auch bei Differenzbesteuerung»

## 6. Korrekturen

Gebuchtes wird nicht geändert oder gelöscht.

- **Stornieren** (Rechnung, Kassenbelege) oder **Berichtigen** (Kassenbuch): neue, signierte Gegenbuchung über den ganzen Beleg mit Grund und Bezug zum Original. Jede Buchung nur einmal; eine Gegenbuchung kann nicht berichtigt werden. Die Rechnungen sind danach wieder offen.
- **Zahlart berichtigen** (Kassenbuch): Gegenbuchung und neue Zahlung mit der richtigen Zahlart in einem Schritt. Entstand beim Abschluss dadurch eine Kassendifferenz, wird sie zurückgebucht. Der abgeschlossene Tag bleibt unverändert.
- Eine Berichtigung zählt immer zum laufenden Zeitraum.
- Nicht auf diesem Weg: Umbuchung zwischen zwei Kassen (zurückbuchen), Kassendifferenz, Safe zur Bank und Safezählung (neu zählen).

Eigene Regel (wer prüft Stornos, wie oft): «AUSFÜLLEN: …»

## 7. Kassenbewegungen ohne Rechnungszahlung

Unter **Finanzen → Kassenbuch**. ACP lässt weder den Sollbestand der Kasse noch den des Safes unter 0,00 € fallen.

| Vorgang | Ablauf | Signiert |
|---|---|---|
| **Geld bewegen** (Wechselgeld, Bank, Safe, andere Kasse) | Richtung, Ziel oder Herkunft, Betrag; „Andere Kasse“ nur als Ziel („Aus der Kasse“) | ja |
| **Ausgabe erfassen** | Zweck, USt-Satz laut Beleg, Betrag, Beleg als PDF oder Foto (Pflicht) | ja |
| **Sonstige Einnahme** | Grund, Betrag; nie für eine Rechnung, einen Verkauf oder eine Anzahlung | ja |
| **Privat** (nur mit Privatinhaber) | Einlage oder Entnahme | ja |
| **Alte Rechnung auszahlen** | Gutschrift der Buchhaltung und alte Rechnungsnummer | ja |
| **Kundenguthaben auszahlen** (Rechnung → **Auszahlung erfassen**) | Kasse (bar) oder Kasse (Karte); anderer Weg als bei der Zahlung nur mit Grund | ja |
| **Safe zur Bank** | Kassenbucheintrag des Safes | nein |
| **Safe zählen** | Gezählter Betrag, Differenz nur mit Notiz | nein |

Die erste Bareinlage einer neuen Kasse ist eine Bewegung „In die Kasse“ (Wechselgeld).

Eigene Regeln (Wechselgeldbestand, Bankeinzahlungen, Begleitung beim Geldtransport, Ablage der Belege): «AUSFÜLLEN: …»

## 8. Zählung und Tagesabschluss

ACP schließt **nicht** automatisch ab. Regel im Haus, wann und durch wen täglich abgeschlossen wird: «AUSFÜLLEN: …»

1. **Kasse abschließen** wählen. Die Kasse ist während der Zählung gesperrt; nach 15 Minuten verfällt die Sperre.
2. Offene Zahlungen müssen erledigt sein. In der Maske kann jede Person ihre eigenen abbrechen.
3. Bargeld zählen. Der Sollbestand wird angezeigt, die Zählung ist also nicht verdeckt. Betrag eingeben oder **Münzen und Scheine zählen**; die Stückelung wird **nicht** gespeichert (eigenes Zählprotokoll: «AUSFÜLLEN: ja/nein, Ablage»).
4. Eine Differenz braucht eine Notiz und wird als signierte Kassendifferenz gebucht.
5. Gab es Kartenzahlungen, die Tagessumme des Kartenterminals eingeben. Eine Abweichung braucht eine Notiz; sie wird nicht gebucht und bleibt offen, bis sie geklärt ist.
6. **Tag abschließen.** Der Abschluss erhält die nächste Nummer der Kasse und enthält Anfangs-, Soll- und Istbestand, Differenz, Summen und die Zahl der nicht signierten und abgebrochenen Vorgänge. Er kann gedruckt werden.

- Ein Abschluss umfasst alles seit dem letzten Abschluss. Ohne Buchungen ist kein Abschluss möglich. Ein Abschluss kann nicht wieder geöffnet werden.
- Liegt die Differenz über dem Limit und darf die Person nicht allein entscheiden, steht der Abschluss auf **Zweite Person offen**, bis jemand bestätigt. Offene Punkte stehen in **Meine Aufgaben**.
- Der **Zwischenbericht** ändert nichts.

Kassensturz-Kontrollen durch die Leitung: «AUSFÜLLEN: wer, wie oft, Ablage»

## 9. Ausfälle und Störungen

### 9.1 TSE nicht erreichbar

Die Arbeit geht weiter. ACP zeigt im Zahlungsdialog „TSE ausgefallen“, speichert die Zahlung und druckt „TSE ausgefallen“ auf den Beleg. Der Vorgang wird später **nicht** nachsigniert; im DSFinV-K-Export steht der Fehlertext. ACP protokolliert Beginn und Ende des Ausfalls intern, **zeigt diese Liste aber nirgends an** und benachrichtigt niemanden.

Daher selbst führen: «AUSFÜLLEN: Ausfallprotokoll mit Beginn, Ende, Ursache, Maßnahme; wer meldet an den Betreiber»

Ist die Kasse nicht eingerichtet oder antwortet die TSE mit der falschen Umgebung, nimmt ACP kein Geld an.

### 9.2 ACP oder Internet nicht erreichbar

1. Belege von Hand schreiben, fortlaufend nummeriert: «AUSFÜLLEN: Block, Aufbewahrungsort»
2. Danach jede Rechnungszahlung über **Kassieren → Papierbeleg nacherfassen** eingeben: Papierbelegnummer, Zeit auf dem Beleg, Beginn, Ende und Grund des Ausfalls. Die Buchung zählt zum laufenden Zeitraum und wird jetzt signiert. Papierbelegnummer, Belegzeit und Grund stehen im Export; Beginn und Ende des Ausfalls werden nur in ACP gespeichert und nirgends angezeigt, deshalb im Ausfallprotokoll festhalten.
3. Für andere Bewegungen (Ausgabe, Geld bewegen, alte Rechnung) gibt es **keine** Nacherfassung: normal buchen und Papierbelegnummer, Zeit und Ausfall im Grund bzw. Zweck vermerken. Wo es kein solches Feld gibt, im eigenen Ausfallprotokoll festhalten.

### 9.3 Drucker defekt

**Drucker defekt** mit Grund protokollieren (Abschnitt 5.4) und den Beleg nachdrucken oder per E-Mail senden. Ersatzdrucker: «AUSFÜLLEN: …»

### 9.4 Kartenterminal gestört

Ersatzverfahren: «AUSFÜLLEN: …»

### 9.5 Wiederherstellung der Datenbank

Nach dem Zurückspielen einer Sicherung darf eine Kasse, die nach dem Sicherungszeitpunkt signiert hat, nicht weiterverwendet werden: außer Betrieb nehmen, neue Kasse anlegen, fehlende Vorgänge nacherfassen. Vorher die TSE-Exporte sichern. Der Betreiber führt durch den Ablauf.

## 10. Export, Archiv und Aufbewahrung

### 10.1 Übertragung der Abschlüsse

Ein Hintergrundauftrag überträgt jeden Abschluss an die DSFinV-K-Schnittstelle des Anbieters. **Einstellungen → Kassen** zeigt nur abgelehnte Abschlüsse und fehlgeschlagene Übertragungsversuche. **Eine leere Seite beweist die Übertragung nicht:** Läuft der Auftrag nicht oder bleibt der Anbieter bei der Prüfung stehen, erscheint nichts. **Erneut senden** (Inhaber, Administratoren) gibt es nur für abgelehnte Abschlüsse. Ob der Auftrag läuft, bestätigt der Betreiber (Abschnitt 10.3).

Kontrolle (wer, wie oft): «AUSFÜLLEN: …»

### 10.2 Prüfungsexport

**Einstellungen → Kassen → Prüfungsexport**, Zeitraum wählen, **Dateien erstellen**, dann **Laden**: DSFinV-K (ganzes Unternehmen) und TSE-Export (TSE des Standorts). Der Zeitraum beginnt höchstens drei Monate zurück; Älteres liegt in den Monatsdateien auf derselben Seite. Die Dateien können auf einem Datenträger übergeben werden.

### 10.3 Monatsarchiv

Ein Hintergrundauftrag legt im Folgemonat einen vollständigen TSE-Export (ohne Zeitraumfilter) und die DSFinV-K-Datei des Vormonats mit Prüfsumme in der ACP-Datenbank ab, außerdem vor dem Außerbetriebnehmen einer TSE. Fehler werden nur auf der Seite **Kassen** angezeigt. Läuft der Auftrag einen ganzen Monat nicht, wird die DSFinV-K-Datei dieses Monats nicht nachgeholt und es erscheint keine Warnung; ein späterer TSE-Export kann den Monat noch enthalten, solange der Anbieter die Daten hat. Der Anbieter hält die Daten nur drei Monate.

| Kontrolle | Eintrag |
|---|---|
| Betreiber bestätigt, dass die Hintergrundaufträge (Übertragung, Archiv, offene Zahlungen) laufen | «AUSFÜLLEN: Datum, Name» |
| Monatsdateien zusätzlich außerhalb von ACP gesichert (empfohlen) | «AUSFÜLLEN: Ort, wer, bis wann im Folgemonat» |

### 10.4 Aufbewahrung

Gesetzliche Fristen nach § 147 AO: Bücher und Aufzeichnungen 10 Jahre, Buchungsbelege 8 Jahre, sonstige Unterlagen 6 Jahre. Für Kassendaten setzt ACP die längste Frist von 10 Jahren an. ACP hat für Kassendaten **keine** automatische Löschung und keine Fristverwaltung; die Einhaltung sichert der Betrieb (Sicherungen, Vertragsende, Datenübernahme).

Aufbewahrung von Papierbelegen, Voucher-Originalen, Zählprotokollen, Terminalberichten und dieser Dokumentation: «AUSFÜLLEN: Ort, Frist, verantwortlich»

### 10.5 Buchhaltung

Kassenbewegungen und Abschlüsse stehen **nicht** im Buchhaltungsexport von ACP, auch nicht die Bar- und Kartenzahlungen von Rechnungen.

**Ausnahme: an der Kasse ausgezahlte Kundenguthaben.** Ist im Buchhaltungsexport ACP als Quelle der Kundenzahlungen eingestellt (nicht der Kontoauszug), können diese Auszahlungen dort **gegen das Bank- oder Verrechnungskonto** erscheinen. Sie dürfen dann nicht ein zweites Mal aus dem Abschluss gebucht werden, und das Gegenkonto ist zu prüfen.

Übergabe an die Buchhaltung (z. B. gedruckte Abschlüsse, wer bucht wann, Umgang mit ausgezahlten Guthaben): «AUSFÜLLEN: …»

## 11. Technik, Datensicherheit und Kontrolle

- Signierte Vorgänge und Abschlüsse sind in der Datenbank gegen Ändern und Löschen gesperrt; Ausnahme ist die vollständige Löschung eines Mandanten durch den Betreiber.
- Zugangsschlüssel des TSE-Anbieters liegen nur auf dem Server; PIN und PUK der TSE werden verschlüsselt gespeichert.
- Wer gebucht, abgeschlossen oder als zweite Person bestätigt hat, steht an der Buchung. Für das Anlegen, Einrichten und Außerbetriebnehmen einer Kasse speichert ACP **keine** Person: «AUSFÜLLEN: eigenes Protokoll (Datum, wer, warum)»
- Datensicherung (Verfahren, Häufigkeit, Aufbewahrung, getestete Wiederherstellung): «AUSFÜLLEN: vom Betreiber»
- Auftragsverarbeitungsvertrag, Zugriff des Betreibers: «AUSFÜLLEN: …»
- Meldung an das Finanzamt innerhalb eines Monats nach Anschaffung oder Außerbetriebnahme: die Angaben stehen unter **Daten fürs Finanzamt**, ACP sendet nichts. Gemeldet am: «AUSFÜLLEN: …»
- Vorgehen bei Kassennachschau oder Prüfung (Ansprechperson, Zugang, Export nach Abschnitt 10.2): «AUSFÜLLEN: …»

## 12. Nicht gebaut

Folgendes gibt es in ACP nicht. Den eigenen Ersatz beschreiben, wo er gebraucht wird.

| Thema | Folge | Eigenes Verfahren |
|---|---|---|
| Echtbetrieb einer deutschen Kasse | Siehe Hinweis am Anfang | entfällt |
| Eigener Anzahlungsvorgang in der Kasse | Nie als „Sonstige Einnahme“ (ACP weist darauf hin, sperrt es aber nicht). Anzahlungsrechnungen: Abschnitt 5.5 | «AUSFÜLLEN» |
| Buchhaltungsexport der Kasse | Abschnitt 10.5; Ausnahme: ausgezahlte Kundenguthaben können im Export erscheinen (Bank- oder Verrechnungskonto), nicht doppelt buchen | «AUSFÜLLEN» |
| Anbindung von Kartenterminal, Kassenlade, Münzautomat | Beträge werden von Hand erfasst | «AUSFÜLLEN» |
| Gutscheine, Fremdwährung, Verkauf ohne Rechnung | Verkäufe erst als Rechnung erfassen | «AUSFÜLLEN» |
| Ausfallliste, Benachrichtigungen bei TSE- oder Archivfehlern, Warnung vor Ablauf des TSE-Zertifikats | Selbst kontrollieren (Abschnitte 3, 9 und 10) | «AUSFÜLLEN» |

## 13. Änderungen dieser Dokumentation

| Version | Gültig ab | Änderung | Erstellt von | Freigegeben von |
|---|---|---|---|---|
| «AUSFÜLLEN» | «AUSFÜLLEN» | Erstfassung | «AUSFÜLLEN» | «AUSFÜLLEN» |

## 14. Mit der Steuerberatung zu klären

Die Kasse wurde ohne steuerliche Prüfung gebaut. Vor dem Einsatz mindestens klären:

- [ ] Zahlung einer Rechnung als `Forderungsaufloesung`, auch wenn Rechnung und Zahlung in einem Zug am Tresen entstehen; Erstattungen.
- [ ] Anzahlungen an der Kasse, besonders bei differenzbesteuerten Fahrzeugen (ADR-0057).
- [ ] Aufbewahrungsfristen und Zugriff bei einer Außenprüfung.
- [ ] Ob jeder Arbeitsplatz mit Browser als meldepflichtige Kasse gilt.
- [ ] Cloud-TSE bei einer Kasse im Browser; schriftliche Aussage des Anbieters.
- [ ] Pflichten nach dem Geldwäschegesetz.
- [ ] Verfahren nach einer Datenbankwiederherstellung (doppelte Signaturen für dasselbe Geld).

Geprüft von: «AUSFÜLLEN: Name, Kanzlei, Datum, Ergebnis»
