---
title: "Ready-made roles for a dealership"
date: "2027-01-02"
module: "Platform"
status: implemented
linear-project: ""
linear-milestone: ""
tags:
  - feature-spec
  - platform
  - permissions
  - roles
---

# Ready-made roles for a dealership (AUT-4919)

When an administrator creates a role, they start empty or copy one of six ready-made roles. The code form of this table is `apps/core-api/src/tenant-role/role-templates.ts`; `role-templates.spec.ts` keeps both equal.

## Rules

- A template is **copied**. A later change of the template never changes a copy. A right the template gains later is offered to the copy as a hint ("Neu in der Vorlage") and is only added when the administrator takes it over and saves. A right the administrator left out of the copy is not offered again.
- No fifth protected role: a copy is an ordinary custom role. Existing members keep their role.
- No template holds a right that manages roles, members or company settings, and none holds `mechanic.*`.
- An administrator can only copy rights they hold; missing ones are named.
- Sensitive rights are marked in the editor: discounts, purchase prices, cancelling, stock correction, month-end closing. There is no per-role discount limit yet (AUT-4504), so the mark names the rights through which a discount is given.

## Role-name checks

A custom role has no role name. Where a service checks a role name after the permission check, it also accepts a member whose custom roles alone grant the called operation (`TenantContextStorage.isGrantedByCustomRole`). System roles are unchanged. The flag is not set over MCP, in jobs, or for a role assigned to one site only.

## A working day, compared with the rights

| Template | For whom (the sentence shown) | Typical day that must work |
|---|---|---|
| `PARTS` Teile und Lager | Orders, receives and sells parts and looks after the stock. | Stock lookup, vendor order, goods receipt, counter sale with invoice and payment, picking for workshop orders, stocktake and correction. Cannot sell or buy a car. |
| `RECEPTION` Serviceannahme | Takes in customers and vehicles and accompanies each order until pick-up. | Phone and online booking, customer and vehicle, consent and notes, check-in, order, estimate and approval, loaner car, tyre storage, hand-over, invoice and payment. |
| `WORKSHOP_MANAGER` Werkstattleitung | Plans the workshop, leads the team and answers for the orders. | Planner and board, assigning people, orders and tasks, estimate approval, labour corrections, part requests, team leave and attendance, workshop KPIs, invoicing. |
| `CAR_SALES` Autoverkauf | Advises car buyers and handles the sale from the test drive to payment. | Customer, trade-in and valuation, stock search, test drive, car order, sales contract, invoice, down payment and payment. Cannot correct stock; sees no purchase price or margin. |
| `VEHICLE_DISPOSITION` Disposition Fahrzeuge | Orders, buys and prepares vehicles and keeps the vehicle stock. | Manufacturer order, vehicle purchase and receipt, stock data, equipment, photos, listings, costs, site move, preparation order. |
| `MANAGEMENT` Geschäftsführung (nur lesen) | Sees every area and all reports and changes nothing. | All lists and reports. The only non-GET routes are the global search and the PDF of an existing warranty claim. |

## Needed besides the rights

- An active site membership, as for every member.
- Check-in photos and signatures: the member must be linked to an active employee (an existing rule, not a right).

## Left out on purpose

- **Staff tasks** (`task.*`): tasks are assigned by system role, so a member with only a custom role cannot be assigned one yet.
- **Saved views and dashboard widgets** have no permission; today they are open to system roles only.
- **Company setup**: holidays, bays, workshop settings, attendance rules, labour prices, price groups, revenue groups.
- **Bank transfers and payment reversals, vehicle take-back, warranty correction**: accounting or an administrator.
- **Management**: reports behind a write right (cash closing reports, TSE tax report, stock posting preview, dunning run, open campaigns) and the accounting export preview.
- **Management**: the cash registers, their receipts and register exports (`cash_register.read`). The same right creates a German register export, so a read-only role cannot hold it.
- **Rights a route does not widen**: the own-leave right shows no colleague's balance, the item-create right books no opening stock without a booking right, and the payroll report right alone shows no attendance notes.

## Rights

x = the template holds the right.

| Right | Name | Teile und Lager | Serviceannahme | Werkstattleitung | Autoverkauf | Disposition Fahrzeuge | Geschäftsführung |
|---|---|---|---|---|---|---|---|
| `accounting_export.read` | Buchhaltungsexporte ansehen | | | | | | x |
| `bank_reconciliation.read` | Banktransaktionen ansehen | | | | | | x |
| `bay.read` | Hebebühnen ansehen | | | x | | | x |
| `brand.read` | Marken ansehen | x | | | | | x |
| `cash_register.payment.take` | Kassieren | x | x | | x | | |
| `cash_register.read` | Kassen ansehen | x | x | | x | | |
| `cash_register.receipt.reprint` | Kassenbeleg erneut drucken | x | x | | x | | |
| `catalog.read` | Katalog durchsuchen | x | x | x | | | x |
| `credit_note.read` | Gutschriften ansehen | x | | | | | x |
| `credit_note.request` | Gutschrift anfordern | x | | | | | |
| `custom_field.definition.read` | Eigene Felder ansehen | | x | x | x | x | x |
| `customer.consent.read` | Einwilligungen ansehen | | x | | x | | x |
| `customer.consent.record` | Einwilligung erfassen | | x | | x | | |
| `customer.create` | Kunde anlegen | x | x | x | x | x | |
| `customer.note.manage` | Kundennotizen verwalten | | x | | x | | |
| `customer.note.read` | Kundennotizen ansehen | | x | x | x | | x |
| `customer.privacy.signature.request` | Datenschutzerklärung per autosign unterschreiben lassen | | x | | | | |
| `customer.read` | Kunden ansehen | x | x | x | x | x | x |
| `customer.update` | Kunde ändern | x | x | x | x | | |
| `employee.read` | Mitarbeiter ansehen | | x | x | x | | x |
| `finance.dunning.read` | Mahnwesen ansehen | | | | | | x |
| `finance.gross_profit.read` | Rohertrag ansehen | | | | | | x |
| `finance.receivables.read` | Offene Posten ansehen | | | | | | x |
| `finance.revenue_group.read` | Erlösgruppen ansehen | | | | | | x |
| `finance.revenue_report.read` | Umsatz ansehen | | | | | | x |
| `hr.attendance.punch` | Zeit für Mitarbeiter buchen | | | x | | | |
| `hr.attendance.read` | Anwesenheit ansehen | | | x | | | x |
| `hr.attendance.report.read` | Monatsauswertung ansehen | | | x | | | x |
| `hr.availability.read` | Personalverfügbarkeit ansehen | | | x | | | x |
| `hr.leave.cancel` | Abwesenheit stornieren | | | x | | | |
| `hr.leave.create` | Abwesenheit für Mitarbeiter anlegen | | | x | | | |
| `hr.leave.decide` | Urlaubsanträge genehmigen oder ablehnen | | | x | | | |
| `hr.leave.read` | Team-Abwesenheiten ansehen | | | x | | | x |
| `hr.leave.update` | Abwesenheit ändern | | | x | | | |
| `hr.self.clock.punch` | Eigene Zeit buchen | | | x | | | |
| `hr.self.clock.read` | Eigene Zeitbuchung ansehen | | | x | | | |
| `hr.self.leave.create` | Eigene Abwesenheit beantragen | | | x | | | |
| `hr.self.leave.read` | Eigene Abwesenheiten ansehen | | | x | | | |
| `hr.self.read` | Eigenes Personalprofil ansehen | | | x | | | |
| `invoice.draft.create` | Rechnungsentwurf anlegen | x | x | x | | | |
| `invoice.draft.edit` | Rechnungsentwurf bearbeiten | x | x | x | | | |
| `invoice.issue` | Rechnung ausstellen | x | x | x | x | | |
| `invoice.pdf.generate` | Rechnungs-PDF erzeugen | x | x | x | x | | |
| `invoice.read` | Rechnungen ansehen | x | x | x | x | | x |
| `invoice.read.all_sites` | Rechnungen aller Standorte ansehen | | | | | | x |
| `invoice.send` | Rechnung versenden | x | x | x | x | | |
| `invoice.settlement.read` | Zahlungsstand ansehen | x | x | | x | | x |
| `invoice.settlement.record` | Zahlung erfassen | x | x | | x | | |
| `labor.read` | Arbeitspositionen ansehen | x | x | x | | | x |
| `legacy_open_item.flag.read` | Hinweis auf überfällige Rechnungen ansehen | x | x | | | | x |
| `legacy_open_item.read` | Offene Posten Vorsystem ansehen | | | | | | x |
| `legal_entity.read` | Rechtsträger ansehen | | | | | | x |
| `legal_entity.summary.read` | Rechtsträger-Übersicht ansehen | | | | | | x |
| `loaner.booking.cancel` | Leihwagenbuchung stornieren | | x | | | | |
| `loaner.booking.create` | Leihwagenbuchung anlegen | | x | | | | |
| `loaner.booking.hand_over` | Leihwagen übergeben | | x | | | | |
| `loaner.booking.no_show` | Nichterscheinen erfassen | | x | | | | |
| `loaner.booking.read` | Leihwagenbuchungen ansehen | | x | x | | | x |
| `loaner.booking.return` | Leihwagen zurücknehmen | | x | | | | |
| `loaner.booking.summary.read` | Leihwagenbuchungen auflisten | | | | | | x |
| `loaner.booking.update` | Leihwagenbuchung ändern | | x | | | | |
| `loaner.vehicle.read` | Leihwagen ansehen | | x | x | | | x |
| `online_booking.appointment_type.read` | Terminarten ansehen | | x | | | | |
| `online_booking.request.decide` | Buchungsanfragen annehmen oder ablehnen | | x | | | | |
| `online_booking.request.read` | Buchungsanfragen ansehen | | x | | | | x |
| `online_booking.settings.read` | Online-Buchung ansehen | | x | | | | |
| `parts.requisition.create` | Teilebedarf anlegen | x | | x | | | |
| `parts.requisition.purchase` | Bestellung aus Teilebedarf anlegen | x | | | | | |
| `parts.requisition.read` | Teilebedarf ansehen | x | | x | | | |
| `parts.reservation.consume` | Reservierung verbrauchen | x | | x | | | |
| `parts.reservation.create` | Teil reservieren | x | | x | | | |
| `parts.reservation.release` | Reservierung freigeben | x | | x | | | |
| `purchase.invoice.create` | Eingangsrechnung anlegen | x | | | | | |
| `purchase.invoice.read` | Eingangsrechnungen ansehen | x | | | | | x |
| `purchase.invoice.update` | Eingangsrechnung ändern | x | | | | | |
| `purchase.order.create` | Bestellung anlegen | x | | | | | |
| `purchase.order.read` | Bestellungen ansehen | x | | | | | x |
| `purchase.order.receive` | Wareneingang zur Bestellung buchen | x | | | | | |
| `purchase.order.send` | Bestellung versenden | x | | | | | |
| `purchase.order.update` | Bestellung ändern | x | | | | | |
| `registration_intake.abort` | Zulassungserfassung abbrechen | | x | | | | |
| `registration_intake.apply` | Zulassungserfassung übernehmen | | x | | | | |
| `registration_intake.create` | Zulassungserfassung anlegen | | x | | | | |
| `registration_intake.order` | Auftrag aus Zulassungserfassung anlegen | | x | | | | |
| `registration_intake.read` | Zulassungserfassung ansehen | | x | | | | |
| `report.revenue.read` | Umsatzbericht ansehen | | | | | | x |
| `report.workshop_kpi.mechanic.read` | Werkstatt-Kennzahlen je Mitarbeiter ansehen | | | x | | | x |
| `report.workshop_kpi.read` | Werkstatt-Kennzahlen (Summen) ansehen | | | x | | | x |
| `sales.order.create` | Kundenauftrag anlegen | x | | | | | |
| `sales.order.invoice` | Rechnung aus Kundenauftrag anlegen | x | x | | | | |
| `sales.order.read` | Kundenaufträge ansehen | x | x | | | | x |
| `sales.order.update` | Kundenauftrag ändern | x | | | | | |
| `search.global` | Globale Suche nutzen | x | x | x | x | x | x |
| `site.read` | Standorte ansehen | x | x | x | x | x | x |
| `stock.adjust` | Bestand korrigieren | x | | | | | |
| `stock.cost.read` | Einkaufspreise im Lager ansehen | x | | | | | x |
| `stock.count` | Inventur erfassen | x | | | | | |
| `stock.count.read` | Inventuren ansehen | x | | | | | x |
| `stock.count.value.read` | Inventurwerte ansehen | | | | | | x |
| `stock.history.read` | Lagerbewegungen ansehen | x | | | | | x |
| `stock.item.create` | Artikel anlegen | x | | | | | |
| `stock.item.update` | Artikel ändern | x | | | | | |
| `stock.location.read` | Lagerorte ansehen | x | | x | | | x |
| `stock.move` | Bestand umlagern | x | | | | | |
| `stock.read` | Lagerbestand ansehen | x | x | x | | | x |
| `stock.receive` | Wareneingang buchen | x | | | | | |
| `stock.transfer.create` | Umlagerung anlegen | x | | | | | |
| `stock.transfer.read` | Umlagerungen ansehen | x | | | | | x |
| `stock.transfer.receive` | Umlagerung einlagern | x | | | | | |
| `stock.transfer.ship` | Umlagerung versenden | x | | | | | |
| `stock.valuation.read` | Lagerwert ansehen | | | | | | x |
| `tyre.measurement.create` | Reifenmessung erfassen | | x | | | | |
| `tyre.measurement.read` | Reifenmessungen ansehen | | x | | | | |
| `tyre.set.check_in` | Reifensatz einlagern | | x | | | | |
| `tyre.set.check_out` | Reifensatz ausgeben | | x | | | | |
| `tyre.set.create` | Reifensatz anlegen | | x | | | | |
| `tyre.set.detail.read` | Reifensatz ansehen | | x | x | | | x |
| `tyre.set.inspect` | Reifensatz prüfen | | x | | | | |
| `tyre.set.move` | Reifensatz umlagern | | x | | | | |
| `tyre.set.read` | Reifensätze ansehen | | x | x | | | x |
| `tyre.set.update` | Reifensatz ändern | | x | | | | |
| `tyre.settings.read` | Reifeneinstellungen ansehen | | x | | | | |
| `vehicle_order.cancel` | Fahrzeugbestellung stornieren | | | | x | x | |
| `vehicle_order.create` | Fahrzeugbestellung anlegen | | | | x | x | |
| `vehicle_order.read` | Fahrzeugbestellungen ansehen | | | | x | x | x |
| `vehicle_order.update` | Fahrzeugbestellung ändern | | | | x | x | |
| `vehicle_purchase.cancel` | Fahrzeugankauf stornieren | | | | | x | |
| `vehicle_purchase.create` | Fahrzeugankauf anlegen | | | | | x | |
| `vehicle_purchase.delete` | Fahrzeugankauf löschen | | | | | x | |
| `vehicle_purchase.payable.read` | Fahrzeug-Verbindlichkeiten ansehen | | | | | | x |
| `vehicle_purchase.read` | Fahrzeugankäufe ansehen | | | | | x | x |
| `vehicle_purchase.receive` | Fahrzeugankauf übernehmen | | | | | x | |
| `vehicle_purchase.update` | Fahrzeugankauf ändern | | | | | x | |
| `vehicle_sale.cancel` | Fahrzeugverkauf stornieren | | | | x | | |
| `vehicle_sale.contract.generate` | Kaufvertrag-PDF erzeugen | | | | x | | |
| `vehicle_sale.create` | Fahrzeugverkauf anlegen | | | | x | | |
| `vehicle_sale.finalize` | Fahrzeugverkauf abschließen | | | | x | | |
| `vehicle_sale.read` | Fahrzeugverkäufe ansehen | | | | x | | x |
| `vehicle_sale.trade_in.remove` | Inzahlungnahme entfernen | | | | x | | |
| `vehicle_sale.trade_in.update` | Inzahlungnahme ändern | | | | x | | |
| `vehicle_sale.update` | Fahrzeugverkauf ändern | | | | x | | |
| `vehicle_stock.cost.create` | Fremdkosten auf Fahrzeug buchen | | | | | x | |
| `vehicle_stock.cost.read` | Einkaufspreis und Marge ansehen | | | | | x | x |
| `vehicle_stock.cost.reverse` | Fremdkosten am Fahrzeug stornieren | | | | | x | |
| `vehicle_stock.equipment_option.read` | Ausstattungsoptionen ansehen | | | | x | x | x |
| `vehicle_stock.equipment.read` | Ausstattung ansehen | | | | x | x | x |
| `vehicle_stock.equipment.update` | Ausstattung ändern | | | | | x | |
| `vehicle_stock.gewaehrleistung.read` | Gewährleistungsfristen ansehen | | | | x | x | x |
| `vehicle_stock.listing.channel.update` | Inseratskanal ändern | | | | | x | |
| `vehicle_stock.listing.create` | Inserat anlegen | | | | | x | |
| `vehicle_stock.listing.export` | Inserat exportieren | | | | | x | |
| `vehicle_stock.listing.push` | Inserat übertragen | | | | | x | |
| `vehicle_stock.listing.read` | Inserat ansehen | | | | x | x | x |
| `vehicle_stock.listing.update` | Inserat ändern | | | | | x | |
| `vehicle_stock.move_site` | Fahrzeug an Standort verlegen | | | | | x | |
| `vehicle_stock.photo.cover` | Titelfoto festlegen | | | | | x | |
| `vehicle_stock.photo.delete` | Foto löschen | | | | | x | |
| `vehicle_stock.photo.read` | Fotos ansehen | | | | x | x | x |
| `vehicle_stock.photo.reorder` | Fotos sortieren | | | | | x | |
| `vehicle_stock.photo.upload` | Foto hochladen | | | | | x | |
| `vehicle_stock.read` | Fahrzeugbestand ansehen | | | | x | x | x |
| `vehicle_stock.report.margin` | Fahrzeugmarge ansehen | | | | | | x |
| `vehicle_stock.report.read` | Standzeitbericht ansehen | | | | | x | x |
| `vehicle_stock.update` | Fahrzeugbestand ändern | | | | | x | |
| `vehicle.create` | Fahrzeug anlegen | | x | x | x | x | |
| `vehicle.identity.resolve` | Fahrzeugidentität klären | | x | x | x | x | |
| `vehicle.inspection_record.create` | Prüfprotokoll anlegen | | | | | x | |
| `vehicle.inspection_record.read` | Prüfprotokolle ansehen | | x | | x | x | x |
| `vehicle.inspection_record.update` | Prüfprotokoll ändern | | | | | x | |
| `vehicle.notice.read` | Fahrzeughinweise ansehen | | x | x | x | x | x |
| `vehicle.nova.calculate` | NoVA berechnen | | | | x | x | |
| `vehicle.party.manage` | Fahrzeugbeteiligte verwalten | | x | | x | | |
| `vehicle.party.read` | Fahrzeugbeteiligte ansehen | | x | | x | x | x |
| `vehicle.pickerl.read` | Pickerl-Fälligkeiten ansehen | | x | | | x | x |
| `vehicle.read` | Fahrzeuge ansehen | x | x | x | x | x | x |
| `vehicle.update` | Fahrzeug ändern | | x | x | x | x | |
| `vehicle.valuation.create` | Bewertung anlegen | | | | x | | |
| `vehicle.valuation.read` | Bewertungen ansehen | | | | x | | x |
| `vendor.create` | Lieferant anlegen | | | | | x | |
| `vendor.read` | Lieferanten ansehen | x | | | x | x | x |
| `vendor.unbilled_receipts.read` | Nicht verrechnete Wareneingänge ansehen | | | | | | x |
| `warranty_claim.create` | Garantiefall anlegen | | | x | | | |
| `warranty_claim.read` | Garantiefälle ansehen | | | x | | | x |
| `warranty_claim.update` | Garantiefall ändern | | | x | | | |
| `workshop.board.assign` | Werkstattplan zuweisen | | x | x | | | |
| `workshop.board.read` | Werkstattplan ansehen | | x | x | | | x |
| `workshop.capacity.read` | Werkstattkapazität ansehen | | x | x | | | x |
| `workshop.check_in.complete` | Fahrzeugannahme abschließen | | x | x | | | |
| `workshop.check_in.create` | Fahrzeugannahme anlegen | | x | x | | | |
| `workshop.check_in.edit` | Fahrzeugannahme bearbeiten | | x | x | | | |
| `workshop.check_in.media.upload` | Annahme-Medien hochladen | | x | x | | | |
| `workshop.check_in.read` | Fahrzeugannahme ansehen | | x | x | | | x |
| `workshop.communication.read` | Kundenkommunikation ansehen | | x | x | | | x |
| `workshop.estimate.create` | Kostenvoranschlag anlegen | | x | x | | | |
| `workshop.estimate.decide` | Kostenvoranschlag entscheiden | | x | x | | | |
| `workshop.estimate.pdf.generate` | Kostenvoranschlag-PDF erzeugen | | x | x | | | |
| `workshop.estimate.read` | Kostenvoranschläge ansehen | | x | x | | | x |
| `workshop.estimate.revise` | Kostenvoranschlag überarbeiten | | x | x | | | |
| `workshop.estimate.send` | Kostenvoranschlag senden | | x | x | | | |
| `workshop.estimate.signature.request` | Kostenvoranschlag per autosign unterschreiben lassen | | x | x | | | |
| `workshop.finding.read` | Befunde ansehen | | x | x | | | x |
| `workshop.holiday.read` | Feiertage ansehen | | x | x | | | x |
| `workshop.labor_entry.correct` | Auftragszeit korrigieren | | | x | | | |
| `workshop.order.create` | Werkstattauftrag anlegen | | x | x | | x | |
| `workshop.order.invoice` | Rechnung aus Werkstattauftrag anlegen | | x | x | | | |
| `workshop.order.notes.undo` | Interne Notizen rückgängig machen | | | x | | | |
| `workshop.order.pdf.generate` | Auftrags-PDF erzeugen | | x | x | | | |
| `workshop.order.read` | Werkstattaufträge ansehen | x | x | x | | x | x |
| `workshop.order.register` | Fahrzeug in Werkstatt anmelden | | x | x | | | |
| `workshop.order.update` | Werkstattauftrag ändern | | x | x | | | |
| `workshop.overrun.notify` | Überschreitung melden | | x | x | | | |
| `workshop.parts.pick` | Teile entnehmen | x | | x | | | |
| `workshop.planner.read` | Werkstattplaner ansehen | | x | x | | | x |
| `workshop.ready_email.resend` | Fertigmeldung erneut senden | | x | x | | | |
| `workshop.settings.read` | Werkstatteinstellungen ansehen | | x | x | | | |
| `workshop.task.checklist.read` | Aufgaben-Checkliste ansehen | | x | x | | | x |
| `workshop.task.checklist.update` | Aufgaben-Checkliste ändern | | | x | | | |
| `workshop.task.create` | Aufgabe anlegen | | x | x | | x | |
| `workshop.task.delete` | Aufgabe löschen | | x | x | | | |
| `workshop.task.lines.edit` | Aufgabenpositionen bearbeiten | | x | x | | | |
| `workshop.task.update` | Aufgabe ändern | x | x | x | | | |
| `workshop.waiting_tasks.resume` | Wartende Aufgaben fortsetzen | | | x | | | |
