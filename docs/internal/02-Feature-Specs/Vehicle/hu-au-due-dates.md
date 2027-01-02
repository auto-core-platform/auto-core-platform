---
title: "German HU/AU due dates"
date: "2027-01-02"
module: Vehicle
status: draft
linear-project: "Germany market"
tags:
  - feature-spec
  - vehicle
  - germany
---

# German HU/AU due dates (AUT-4309)

## Summary

For German tenants the main inspection with emissions test (Hauptuntersuchung and Abgasuntersuchung, HU/AU) has its own kind of due date. The existing Pickerl due list and follow-up flow are reused under the name "HU/AU fällig". It is part of the German country pack (`huAu`).

## Legal source

**Not verified against the official text.** On 2027-01-02 gesetze-im-internet.de could not be reached from the development session, so the statements below come from search excerpts of the official pages and from secondary copies. Someone has to read the official text before an interval or a rule is built on it.

| Topic | Source |
| --- | --- |
| Duty to have vehicles inspected, validity of the Plakette | [§ 29 StVZO](https://www.gesetze-im-internet.de/stvzo_2012/__29.html) |
| Intervals (cars: first 36 months, then every 24 months) | [Anlage VIII StVZO](https://www.gesetze-im-internet.de/stvzo_2012/anlage_viii.html), secondary: [lexmea](https://lexmea.de/en/gesetz/stvzo/anlage-viii) |
| Plakette shows the month and a two-digit year | [Anlage IX StVZO](https://www.gesetze-im-internet.de/stvzo_2012/anlage_ix.html) |
| AU is part of the HU | secondary: [buzer](https://www.buzer.de/gesetz/10146/a175990.htm) |

Wording used in the product: "HU/AU", "HU/AU fällig" (DE) and "HU/AU due" (EN).

## Rules

- **No interval is calculated.** The due date is the date that was entered. A suggestion for the next date is not offered until the intervals above are confirmed.
- The due date is read by month, as the Plakette shows it: `OVERDUE` once the month has passed, `DUE_SOON` in this month and the next, otherwise `OK`, and `UNKNOWN` without a date.
- A vehicle follows the HU/AU (`vehicles.hu_au_applies`) when its site belongs to a German legal entity. A vehicle without a site follows it when the tenant has a German legal entity and either no other one or the vehicle carries an HU/AU date.
- A vehicle that follows the HU/AU never gets a §57a result, reminder block or suggestion. Austrian vehicles are unchanged.
- The due list shows the HU/AU dates while the active site is German.

## Data

- Notice type `HU_AU_DUE` on `vehicle_notices` (title `HU/AU`, `due_date` required).
- `vehicles.hu_au_due_date` is the latest date of the open `HU_AU_DUE` notices. It, `hu_au_due_idx` and `hu_au_applies` are kept by database triggers.

## Ways to get a date

- Import: `vehicle_due_dates.csv` with kind `HU_AU` ([dictionary](../Platform/migration-csv-vehicles.md)).
- Conversion of dates that were imported as `SERVICE` before this kind existed: `GET /api/vehicles/hu-au/service-dates` lists the open imported ones, `POST /api/vehicles/hu-au/service-dates/convert` converts the picked ones, at most 500 per request, each with an audit row. Nothing is converted without a selection. Permission: `vehicle.notice.manage`.

In a tenant that also has a non-German legal entity, a vehicle without a site that has a §57a record is not offered for conversion.

After the inspection the HU/AU notice on the vehicle page is marked done. There is no manual entry of an HU/AU date yet: the next one comes from an import.
