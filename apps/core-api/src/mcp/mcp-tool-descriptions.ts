import type { McpToolName } from './mcp.constants.js';

export const MCP_TOOL_DESCRIPTIONS: Record<McpToolName, string> = {
  search_customers:
    'Search customers (tenant-scoped, paged: page, page_size max 25; pageSize is deprecated) | DE: Kunden suchen (mandantenbezogen, paginiert: page, page_size max. 25; pageSize veraltet)',
  get_customer:
    'Get a customer by id: contact data, vehicles, and a compact order history (orders newest first, max 25 per page, paged with orders_cursor; invoices via list_invoices) | DE: Kunde per ID: Kontaktdaten, Fahrzeuge und kompakter Auftragsverlauf (neueste zuerst, max. 25 pro Seite, mit orders_cursor; Rechnungen über list_invoices)',
  search_vehicles:
    'Search vehicles (tenant-scoped, paged: page, page_size max 25; pageSize is deprecated) | DE: Fahrzeuge suchen (mandantenbezogen, paginiert: page, page_size max. 25; pageSize veraltet)',
  get_vehicle: 'Get a vehicle by id | DE: Fahrzeug per ID',
  get_vehicle_listing_status:
    'Per-portal marketplace listing status for a vehicle at the active site (desired, export, and remote state) | DE: Inseratsstatus je Portal für ein Fahrzeug am aktiven Standort (gewünscht, Export und Remote-Status)',
  list_workshop_orders:
    'List workshop orders for the active site by order status, current estimate status, scheduled date, or estimate sent date (site-local YYYY-MM-DD), with optional search and customer_id (explicit status always applies; customer_id alone lists open orders only) (paged, pageSize max 25) | DE: Werkstattaufträge des aktiven Standorts nach Auftragsstatus, aktuellem KVA-Status, Termin oder KVA-Versanddatum (Standort-Datum JJJJ-MM-TT), mit optionaler Suche und customer_id (ein Status gilt immer; customer_id allein nur offene Aufträge) (paginiert, pageSize max. 25)',
  get_workshop_order:
    'Get a workshop order by id (active site) with its labor margin and efficiency | DE: Werkstattauftrag per ID (aktiver Standort) mit Lohnmarge und Effizienz',
  search_parts:
    'Search parts by query; optional workshop_order_id uses workshop catalog context | DE: Teile per Suchbegriff; optionale workshop_order_id nutzt den Werkstattkatalog-Kontext',
  get_stock_level:
    'Stock levels for a catalog item id or SKU (active site) | DE: Lagerbestand zu Katalogartikel-ID oder SKU (aktiver Standort)',
  get_vehicle_stock_age_report:
    'Paged dealer stock age and cost basis for the active site or a given site (site_id); optional from/to stock-in window; pageSize max 25 with opaque cursor | DE: Paginierte Standzeit und Kostenbasis des Händlerbestands für den aktiven oder einen angegebenen Standort (site_id); optionales Einlagerungsfenster from/to; pageSize max. 25 mit Cursor',
  get_vehicle_stock_margin_report:
    'Paged invoiced vehicle margins by invoice date for the active site or a given site (site_id); from and to required; pageSize max 25 with opaque cursor | DE: Paginierte fakturierte Fahrzeugmargen nach Rechnungsdatum für den aktiven oder einen angegebenen Standort (site_id); from und to Pflicht; pageSize max. 25 mit Cursor',
  list_invoices:
    'List invoices for the active site by status, customer, order, issue date, or number, with payment state (keyset cursor, newest first) | DE: Rechnungen des aktiven Standorts nach Status, Kunde, Auftrag, Ausstellungsdatum oder Nummer, mit Zahlungsstand (Keyset-Cursor, neueste zuerst)',
  get_invoice:
    'Get an invoice for the active site: lines, net/tax/gross totals, seller as printed on the PDF, order links, credit notes, and payment state with customer credit | DE: Rechnung des aktiven Standorts: Positionen, Netto/Steuer/Brutto, Verkäufer wie im PDF, Auftragsbezug, Gutschriften und Zahlungsstand mit Kundenguthaben',
  list_bays:
    'List active bays for the active site (paged) | DE: Aktive Stellplätze des aktiven Standorts (paginiert)',
  list_bins:
    'List bin storage locations for the active site (paged) | DE: Lagerplätze (Bins) des aktiven Standorts (paginiert)',
  list_workshop_tasks:
    'List workshop tasks the caller may see, including line IDs (paged) | DE: Werkstattaufgaben, die der Aufrufer sehen darf, inklusive Positions-IDs (paginiert)',
  list_workshop_slots:
    'List free workshop bay slots at the active site for a UTC window (max 8 days), duration, and optional bay (pageSize max 25, opaque cursor). Read-only snapshot; re-check before booking | DE: Freie Stellplatz-Zeitfenster am aktiven Standort für ein UTC-Fenster (max. 8 Tage), Dauer und optionalen Stellplatz (pageSize max. 25, Cursor). Nur Momentaufnahme; vor dem Buchen erneut prüfen',
  list_available_loaners:
    'List loaner vehicles available at the active site for a UTC window (max 8 days) using fleet booking rules (pageSize max 25, opaque cursor). Read-only snapshot; re-check before booking | DE: Verfügbare Leihwagen am aktiven Standort für ein UTC-Fenster (max. 8 Tage) nach den Flottenregeln (pageSize max. 25, Cursor). Nur Momentaufnahme; vor dem Buchen erneut prüfen',
  whoami:
    'Caller identity, role, tenant, active site, and decision apply mode (no input) | DE: Identität des Aufrufers, Rolle, Mandant, aktiver Standort und Entscheidungsmodus (ohne Eingabe)',
  get_capabilities:
    'Paged tools the caller may use, with policy tier, enabled state, and disabled reason | DE: Paginierte Tools für den Aufrufer mit Policy-Stufe, Aktivstatus und Sperrgrund',
  list_audit_events:
    'Tenant audit events, newest first, filtered by entity, actor, action, date range, or trace ID (paged; OWNER and ADMIN only) | DE: Audit-Ereignisse des Mandanten, neueste zuerst, nach Objekt, Akteur, Aktion, Zeitraum oder Trace-ID (paginiert; nur OWNER und ADMIN)',
  get_entity_history:
    'Field changes for one entity, newest first, with email, phone, and address values masked (paged; OWNER and ADMIN only) | DE: Feldänderungen eines Objekts, neueste zuerst, E-Mail, Telefon und Adresse maskiert (paginiert; nur OWNER und ADMIN)',
  get_agent_action:
    'Agent action log rows and correlated audit entries for a trace ID (paged; OWNER and ADMIN only) | DE: Agent-Aktionsprotokoll und zugehörige Audit-Einträge zu einer Trace-ID (paginiert; nur OWNER und ADMIN)',
  list_agent_actions:
    'Agent action log rows filtered by agent, tool, tier, status, or time range (paged; OWNER and ADMIN only) | DE: Agent-Aktionsprotokoll nach Agent, Tool, Stufe, Status oder Zeitraum (paginiert; nur OWNER und ADMIN)',
  get_vehicle_history:
    'Vehicle history: Pickerl status and the newest inspections, with compact orders (paged with orders_cursor) and the first page of documents for the active site (list_documents for more) | DE: Fahrzeughistorie: Pickerl-Status und neueste Prüfungen, kompakte Aufträge (paginiert mit orders_cursor) und erste Dokumentenseite des aktiven Standorts (mehr über list_documents)',
  get_vehicle_context:
    'Compact vehicle work context by section (identity, parties, due_dates, notices, open_workshop, inspections, documents, warranty_claims, warranty_periods): real IDs and document refs, as_of, per-section totals and cursors. Operational sections need the active site. Context only, not a legal warranty promise | DE: Kompakter Fahrzeugkontext je Abschnitt (identity, parties, due_dates, notices, open_workshop, inspections, documents, warranty_claims, warranty_periods): echte IDs und Dokumentverweise, as_of, Summen und Cursor je Abschnitt. Betriebliche Abschnitte brauchen den aktiven Standort. Nur Kontext, kein rechtliches Gewährleistungsversprechen',
  list_documents:
    'List stored PDFs for the active site (invoice, credit_note, workshop_order, vehicle_sale_contract), filtered by type, customer, vehicle, or owner record; newest first (keyset cursor, max 25) | DE: Gespeicherte PDFs des aktiven Standorts (Rechnung, Gutschrift, Werkstattauftrag, Kaufvertrag) nach Typ, Kunde, Fahrzeug oder Bezugsobjekt, neueste zuerst (Keyset-Cursor, max. 25)',
  get_document_pdf:
    'Metadata and a read link for one stored PDF by document ID (<type>:<uuid>). The link expires within 15 minutes; PDF bytes are never returned | DE: Metadaten und Leselink zu einem gespeicherten PDF per Dokument-ID (<Typ>:<uuid>). Der Link läuft binnen 15 Minuten ab; PDF-Bytes werden nie geliefert',
  get_tenant_settings:
    'Non-secret tenant settings: currency, active site timezone, feature flags (decision apply mode, voice and catalog configuration as booleans, tyre storage), and a document branding summary per active legal entity. Secrets are never returned | DE: Nicht geheime Mandanteneinstellungen: Währung, Zeitzone des aktiven Standorts, Feature-Flags (Entscheidungsmodus, Sprach- und Katalogkonfiguration als Boolean, Reifeneinlagerung) und Dokument-Branding je aktiver Rechtseinheit. Geheimnisse werden nie geliefert',
  list_sites:
    'Sites for the session tenant with an address summary and active flag (paged: pageSize max 25, opaque cursor). Inactive sites are listed for OWNER and ADMIN only | DE: Standorte des Mandanten mit Adresszusammenfassung und Aktivflag (paginiert: pageSize max. 25, Cursor). Inaktive Standorte nur für OWNER und ADMIN',
  get_legal_entity:
    'Seller identity as printed on invoices (name, UID, address, contact, registration), bank details reduced to their last 4 characters (fewer for short values), accounting profile status, revenue group tax rates, and number ranges. Defaults to the active site legal entity | DE: Verkäuferangaben wie auf Rechnungen (Name, UID, Adresse, Kontakt, Register), Bankdaten auf die letzten 4 Zeichen reduziert, Buchhaltungsprofil-Status, Steuersätze der Erlösgruppen und Nummernkreise. Standard ist die Rechtseinheit des aktiven Standorts',
  list_purchase_orders:
    'List purchase orders for the active site by status, vendor, order date range, or part, newest first (keyset cursor, max 25) | DE: Bestellungen des aktiven Standorts nach Status, Lieferant, Bestelldatum oder Teil, neueste zuerst (Keyset-Cursor, max. 25)',
  get_purchase_order:
    'Get a purchase order for the active site: status, lines with part, ordered and received quantities, net unit cost and line net, net total, vendor, and receipt summary | DE: Bestellung des aktiven Standorts: Status, Positionen mit Teil, bestellter und gelieferter Menge, Netto-Stückkosten und Zeilennetto, Nettosumme, Lieferant und Wareneingangsübersicht',
  list_vendors:
    'List vendors by optional name query, newest first (keyset cursor, max 25): id, name, and active. Bank and contact details are never returned | DE: Lieferanten, optional nach Namen (query), neueste zuerst (Keyset-Cursor, max. 25): ID, Name und Aktivflag. Bank- und Kontaktdaten werden nie geliefert',
  list_catalog_items:
    'Catalog parts (default) or labor operations (type labor) by query, active flag, and type; EUR net price per row, no cost prices (pageSize max 25, opaque cursor) | DE: Katalogteile (Standard) oder Arbeitspositionen (type labor) nach Suchbegriff, Aktivflag und Typ; Netto-EUR-Preis je Zeile, keine Einkaufspreise (pageSize max. 25, Cursor)',
  get_catalog_item:
    'Catalog part by ID: details, tax class, brand, default bin at the active site and default vendor, cost and net price, and the last 5 price history rows | DE: Katalogteil per ID: Details, Steuerklasse, Marke, Standard-Bin am aktiven Standort und Standardlieferant, Kosten- und Nettopreis und die letzten 5 Preisverlaufszeilen',
  list_price_lists:
    'Applied supplier price lists (import jobs) with vendor, applied date as valid_from, and item count, newest first (pageSize max 25, keyset cursor) | DE: Eingespielte Lieferanten-Preislisten (Importjobs) mit Lieferant, Einspieldatum als valid_from und Artikelanzahl, neueste zuerst (pageSize max. 25, Keyset-Cursor)',
  list_margin_rules:
    'Active margin rules, the ones the price engine applies, in priority order: scope (brand, revenue group, EUR cost bracket), markup percent or supplier RRP, and rounding (pageSize max 25, opaque cursor) | DE: Aktive Margenregeln der Preis-Engine in Prioritätsreihenfolge: Geltungsbereich (Marke, Erlösgruppe, EUR-Kostenstufe), Aufschlag in Prozent oder Lieferanten-UVP und Rundung (pageSize max. 25, Cursor)',
  get_workshop_kpi_report:
    'Workshop KPIs for a period (from and to) at the active site or a given site (site_id): utilisation (Auslastung), productivity (Leistungsgrad), average net revenue per order, labor and parts net revenue, and parts turnover. Totals only; read only. With figures_hidden, hours, percentages and labor/parts revenue are null (fewer than 3 people) | DE: Werkstatt-Kennzahlen für einen Zeitraum (from und to) am aktiven oder einem angegebenen Standort (site_id): Auslastung, Leistungsgrad, durchschnittlicher Nettoumsatz je Auftrag, Lohn- und Teile-Nettoumsatz und Teileumschlag. Nur Summen; nur lesend. Bei figures_hidden sind Stunden, Prozentwerte und Lohn-/Teileumsatz null (weniger als 3 Personen)',
  get_revenue_report:
    'Revenue for a period (from and to, max 366 days) at the active site or a given site (site_id): net, VAT, and gross totals split by workshop, vehicle sales, and other sources, plus revenue groups. Finalized credit notes in the period are subtracted. Revenue groups are the configured groups (current names); lines without a group show as "Ohne Erlösgruppe". Optional compare_previous adds the previous calendar month for full months, else the prior period of equal length. Read only | DE: Umsatz für einen Zeitraum (from und to, max. 366 Tage) am aktiven oder einem angegebenen Standort (site_id): Netto, USt und Brutto nach Werkstatt, Fahrzeugverkauf und Sonstigem sowie Erlösgruppen. Finalisierte Gutschriften werden abgezogen. Zeilen ohne Gruppe erscheinen als „Ohne Erlösgruppe“. compare_previous ergänzt bei vollen Kalendermonaten den Vormonat, sonst den gleich langen Vorzeitraum. Nur lesend',
  list_pickerl_due:
    'Vehicles with a Pickerl due within 30, 60, or 90 days (window, default 30), overdue vehicles always included: vehicle, customer name, status, and due date (last day of the due month). Overdue first, then by due month (pageSize max 25, opaque cursor) | DE: Fahrzeuge mit Pickerl-Fälligkeit in 30, 60 oder 90 Tagen (window, Standard 30), überfällige immer enthalten: Fahrzeug, Kundenname, Status und Fälligkeit (letzter Tag des Fälligkeitsmonats). Überfällige zuerst, dann nach Fälligkeitsmonat (pageSize max. 25, Cursor)',
  get_nova_preview:
    'Read-only NoVA calculation for a vehicle at a net EUR price. Nothing is saved and no invoice changes. The result always states that the Steuerberater must still confirm while an unconfirmed rule applies | DE: Nur lesende NoVA-Berechnung für ein Fahrzeug zu einem Netto-EUR-Preis. Nichts wird gespeichert, keine Rechnung ändert sich. Das Ergebnis weist immer darauf hin, dass der Steuerberater bei unbestätigter Regel noch bestätigen muss',
  draft_workshop_order:
    'Create a DRAFT/SCHEDULED workshop order (policy-checked, logged) | DE: Legt einen Werkstattauftrag als Entwurf/terminiert an (Policy-geprüft, protokolliert)',
  reserve_part:
    'Reserve on-hand stock for a catalog-backed part line from a bin (the line needs a catalog_item_id; a free-text line fails with NOT_A_CATALOG_LINE); AUTO at or below policy amount_max (EUR 250 platform cap), PROPOSE above amount_max (reversible; counter-tool: release_reservation) | DE: Reserviert Lagerbestand für eine Katalog-Teileposition aus einem Bin (die Position braucht eine catalog_item_id; eine Freitextposition scheitert mit NOT_A_CATALOG_LINE); AUTO bis zum Policy-amount_max (EUR 250 Plattformgrenze), darüber PROPOSE (umkehrbar; Gegen-Tool: release_reservation)',
  release_reservation:
    'Release a parts reservation (counter-tool of reserve_part) | DE: Gibt eine Teilereservierung frei (Gegen-Tool zu reserve_part)',
  propose_line_item:
    'Propose a workshop task line item (PART, LABOR, or FEE; never executes; records a pending proposal) | DE: Schlägt eine Position an einer Werkstattaufgabe vor (PART, LABOR oder FEE; führt nie aus; legt einen offenen Vorschlag an)',
  propose_registration_intake:
    'Propose applying a reviewed registration document intake (never executes; records a pending proposal) | DE: Schlägt vor, einen geprüften Zulassungsschein-Import zu übernehmen (führt nie aus; legt einen offenen Vorschlag an)',
  propose_workshop_booking:
    'Propose a scheduled workshop order with an optional reserved loaner booking and optional loaner_charge FEE line, price incl. VAT (never executes alone; records one pending proposal) | DE: Schlägt einen terminierten Werkstattauftrag mit optional reserviertem Leihwagen und optionaler loaner_charge-FEE-Position (Preis inkl. USt) vor (führt nie allein aus; legt einen offenen Vorschlag an)',
  propose_purchase_order:
    'Propose a DRAFT purchase order from verified local parts requisition demand (never sends externally; records one pending proposal) | DE: Schlägt eine Bestellung als ENTWURF aus geprüftem lokalem Teilebedarf vor (sendet nie extern; legt einen offenen Vorschlag an)',
  propose_workshop_order_completion:
    'Propose completing open workshop tasks on an order and moving it to a derived completed status when all tasks are done; optional ready-for-pickup email only when notify_customer is true and the action is applied (never finalizes invoices) | DE: Schlägt vor, offene Werkstattaufgaben eines Auftrags abzuschließen und den Auftrag auf den abgeleiteten Abschlussstatus zu setzen, wenn alles erledigt ist; optionale Abholbereit-E-Mail nur bei notify_customer true und nach Freigabe (finalisiert nie Rechnungen)',
  propose_invoice_draft_from_order:
    'Propose a DRAFT invoice from a COMPLETED workshop order (never finalizes, sends, or records payment; records one pending proposal) | DE: Schlägt einen Rechnungsentwurf aus einem ABGESCHLOSSENEN Werkstattauftrag vor (finalisiert, versendet und bucht nie Zahlungen; legt einen offenen Vorschlag an)',
  propose_estimate_send:
    'Propose creating or revising a workshop estimate (KVA) and emailing the customer an online approval link (never sends without human apply; records one pending proposal) | DE: Schlägt vor, ein KVA zu erstellen oder zu überarbeiten und dem Kunden einen Online-Freigabelink per E-Mail zu senden (sendet nie ohne menschliche Freigabe; legt einen offenen Vorschlag an)',
  request_workshop_media_upload:
    'Reserve a short-lived direct upload slot for workshop task media (jpeg, png, heic, or webp). Does not change workshop business state until a finding or other flow references the returned media_id | DE: Reserviert einen kurzlebigen direkten Upload-Platz für Werkstattfotos (jpeg, png, heic oder webp). Ändert den Werkstattstatus nicht, bis ein Befund oder anderer Ablauf die zurückgegebene media_id verwendet',
  propose_mechanic_finding:
    'Propose an additional mechanic finding with photos for advisor review (never sends customer messages; records one pending proposal) | DE: Schlägt einen zusätzlichen Mechaniker-Befund mit Fotos zur Prüfung durch die Annahme vor (sendet nie Kundennachrichten; legt einen offenen Vorschlag an)',
  propose_customer_create:
    'Propose a new customer record for human approval (never executes; records one pending proposal). The tenant is checked for a duplicate e-mail, phone, UID, or name and postcode before the proposal is stored, and an exact UID hit is refused with DUPLICATE_CUSTOMER so the agent can propose an update instead. A used e-mail does not block: several customers may share one, its holders come back as candidates to check. A private customer needs first and last name. A missing address (street, zip, city) is not an error: the result carries a warning that an order needs it. Consent fields are rejected by the schema; consent stays human-only | DE: Schlägt einen neuen Kundenstammdatensatz zur menschlichen Freigabe vor (führt nie selbst aus; legt genau einen offenen Vorschlag an). Vor dem Speichern wird auf doppelte E-Mail, Telefon, UID oder Name und PLZ geprüft; ein exakter Treffer bei der UID wird mit DUPLICATE_CUSTOMER abgelehnt, damit stattdessen eine Änderung vorgeschlagen werden kann. Eine vergebene E-Mail blockiert nicht: mehrere Kunden dürfen sie teilen, ihre Inhaber kommen als Kandidaten zur Prüfung zurück. Ein Privatkunde braucht Vor- und Nachname. Eine fehlende Adresse (Straße, PLZ, Ort) ist kein Fehler: das Ergebnis enthält eine Warnung, dass ein Auftrag sie braucht. Einwilligungsfelder werden vom Schema abgelehnt; Einwilligung bleibt ausschließlich menschlich',
  propose_customer_update:
    'Propose a change to the master data of an existing customer for human approval (never executes; records one pending proposal). Only the changed fields and the customer id are stored, and the approval re-checks that the customer still exists, that a changed UID is still free (a shared e-mail is allowed), and that the customer still has the values the proposal was based on. Consent fields are rejected by the schema; consent stays human-only | DE: Schlägt eine Änderung der Stammdaten eines bestehenden Kunden zur menschlichen Freigabe vor (führt nie selbst aus; legt genau einen offenen Vorschlag an). Es werden nur die geänderten Felder und die Kunden-ID gespeichert; bei der Freigabe wird erneut geprüft, ob der Kunde noch existiert, ob eine geänderte UID noch frei ist (eine geteilte E-Mail ist erlaubt) und ob der Kunde noch die Werte des Vorschlags hat. Einwilligungsfelder werden vom Schema abgelehnt; Einwilligung bleibt ausschließlich menschlich',
  propose_vehicle_create:
    'Propose a new vehicle master-data record for human approval (never executes; records one pending proposal). Validates VIN (17 chars, 5-17 before build year 1981) and normalizes plate; an exact VIN match is refused with DUPLICATE_VEHICLE, while normalized plate or same owner make/model/first registration matches return warnings and duplicate_candidates. Stock, sales, listing, valuation, and inspection fields are rejected by the schema | DE: Schlägt einen neuen Fahrzeugstammdatensatz zur menschlichen Freigabe vor (führt nie selbst aus; legt genau einen offenen Vorschlag an). Prüft die FIN/VIN (17 Zeichen, vor Baujahr 1981 5-17) und normalisiert das Kennzeichen; ein exakter VIN-Treffer wird mit DUPLICATE_VEHICLE abgelehnt, während Treffer bei normalisiertem Kennzeichen oder gleicher Marke/Modell/Erstzulassung beim selben Halter Warnungen und duplicate_candidates liefern. Bestands-, Verkaufs-, Inserats-, Bewertungs- und Prüfungsfelder werden vom Schema abgelehnt',
  propose_vehicle_update:
    'Propose a change to the master data of an existing vehicle for human approval (never executes; records one pending proposal). Mileage may only increase unless reason is given (decrease is flagged as a warning in diff); approval re-validates VIN uniqueness and that the vehicle is unchanged since the proposal. Stock, sales, listing, valuation, and inspection fields are rejected by the schema | DE: Schlägt eine Änderung der Stammdaten eines bestehenden Fahrzeugs zur menschlichen Freigabe vor (führt nie selbst aus; legt genau einen offenen Vorschlag an). Der Kilometerstand darf nur erhöht werden, außer es wird ein Grund (reason) angegeben (Verringerung wird im Diff als Warnung markiert); bei der Freigabe wird erneut geprüft, ob die VIN eindeutig und das Fahrzeug unverändert ist. Bestands-, Verkaufs-, Inserats-, Bewertungs- und Prüfungsfelder werden vom Schema abgelehnt',
  propose_vehicle_notice_create:
    'Propose a vehicle notice (a remark or a warning shown on the vehicle) for human approval (never executes; records one pending proposal). Only type REMARK or WARNING is accepted; campaigns and recalls come from import. Approval creates the notice as the approving user, who needs the OWNER, ADMIN, or SALES role | DE: Schlägt einen Fahrzeughinweis (Bemerkung oder Warnung am Fahrzeug) zur menschlichen Freigabe vor (führt nie selbst aus; legt genau einen offenen Vorschlag an). Nur der Typ REMARK oder WARNING ist erlaubt; Kampagnen und Rückrufe kommen aus dem Import. Die Freigabe legt den Hinweis im Namen der freigebenden Person an, die die Rolle OWNER, ADMIN oder SALES braucht',
  generate_weekly_report_pdf:
    'Render the internal weekly report PDF for one ISO calendar week (Monday through Sunday in the site timezone) and return a short-lived read link. Does not archive the PDF or send anything externally | DE: Erzeugt den internen Wochenbericht als PDF für eine ISO-Kalenderwoche (Montag bis Sonntag in der Standort-Zeitzone) und liefert einen kurzlebigen Leselink. Archiviert das PDF nicht und sendet nichts extern',
};
