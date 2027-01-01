---
title: "HR Time and Leave"
date: "2026-08-22"
module: "HR"
status: accepted
linear-project: "HR Time and Leave"
linear-milestone: "Minutes & schedules amendment"
tags:
  - feature-spec
  - hr
  - attendance
  - leave
  - employee
  - work-schedule
---

# HR Time and Leave

## Summary

The workshop already knows **when the shop is open** (Planner hours + `WorkshopHoliday`) and **who is on a job** (`LaborEntry` on a workshop task). It does not know whether a person came to work, went on pause, went to the doctor, went home, **when they are expected to work**, or **how much leave time they have left**.

This module adds **HR** as a first-class product area: one `Employee` roster (already used by the board), an append-only **attendance clock** (Come to work / Pause / Doctor / Go home), **versioned employee work schedules**, and **personal leave** with a remaining balance in **minutes**. Shop public holidays stay workshop-owned and only feed chargeable-minute math so Nationalfeiertag does not consume Urlaub.

**Phase 1 (shipped):** attendance clock, day-based leave, planner away overlay.

**Phase 2 (this amendment):** employee work schedules (`EmployeeWorkSchedule`), leave entitlement and bookings in **minutes** (replacing days), so mid-year working-hour changes and part-time patterns do not break leave math.

**Permanently out of scope:** payroll, wages, hourly pay rates, earnings, overtime premiums, works council, sick-leave days (Krankenstand), half-days, leave approval workflow, shared-door PIN kiosk, live OpenHolidays from HR, requiring clock-in before starting a job, merging HR into the kanban, expected-vs-actual hours reports.

Architecture detail lives in [ADR-0020](../../01-ADR/2026-08-22-hr-time-and-leave.md) (amended 2026-08-24).

---

## Approaches considered

| Approach | What it is | Verdict |
|----------|------------|---------|
| **A. Stretch `LaborEntry` + `WorkshopHoliday`** | Clock pauses reuse job timers; employee leave reuses shop-closed days. | **Rejected.** Job pause is `WAITING_PARTS`, not Arzt. Nationalfeiertag is not Urlaub. |
| **B. New HR module, reuse `Employee`** | One person record. `AttendanceEvent` + `LeaveRequest` + yearly balance + work schedules. Shop holidays only for chargeable-minute math. | **Chosen.** |
| **C. Full HCM** | Contracts, payroll, overtime law, sick-note PDFs, kiosk PIN. | **Rejected.** YAGNI — HR tracks time planning only. |
| **G. Keep day-based leave** | Phase 1 model. | **Rejected in Phase 2.** Breaks when hours change mid-year or differ per employee. |
| **I. Shop hours only, no per-employee schedule** | All employees assumed shop hours. | **Rejected.** Cannot model part-time or personal patterns. |

---

## User Stories

### Phase 1 (shipped)

- As a **Workshop Manager**, I want to **add and edit employees in HR** so that **hire date and leave allowance live with the same people the board already uses**.
- As an **Employee**, I want to **punch Come to work, Pause, Doctor, and Go home** so that **the shop has a timesheet that is not a job card**.
- As a **Mechanic**, I want those **same four buttons on the tablet queue** so that **I do not leave the mechanic shell to clock**.
- As an **Employee**, I want to **see remaining holiday time and book a date range** so that **I can track Urlaub without a spreadsheet**.
- As a **Workshop Manager**, I want to **see who is on leave this month** so that **I do not plan a stall around someone who is away**.
- As a **Service Advisor**, I want the **planner to warn when a mechanic is on leave** so that **I still can book the bay, but I see the person is away**.

### Phase 2 (this amendment)

- As a **Workshop Manager**, I want to **set each employee's expected work schedule** so that **part-time and custom hours are tracked separately from shop bay hours**.
- As a **Workshop Manager**, I want to **change an employee's schedule mid-year with an effective date** so that **future leave bookings charge the correct minutes without rewriting past bookings**.
- As an **Employee**, I want **leave charged in minutes** so that **a week off costs the right amount of time whether I work 7.5 h or 4 h days**.
- As a **Workshop Manager**, I want to **enter "25 days" allowance in the UI** so that **the system stores minutes using my employee's current average workday** — I never think about payroll.

---

## Relationship to existing surfaces

```mermaid
flowchart LR
  subgraph workshop [Workshop occupancy]
    Hours["Settings: Hours"]
    ShopHoliday[WorkshopHoliday]
    Planner["Planner /workshop/planner"]
    Board["Board /workshop/board"]
    Labor[LaborEntry job timer]
    Hours --> Planner
    ShopHoliday --> Planner
    Board --> Labor
  end

  subgraph hr [HR people]
    Employees["/hr/employees"]
    Clock["/hr/clock"]
    Leave["/hr/leave"]
    Schedule["EmployeeWorkSchedule"]
    Employees --> Clock
    Employees --> Leave
    Employees --> Schedule
  end

  ShopHoliday -->|"fully closed days do not consume Urlaub"| Leave
  Schedule -->|"expected minutes per workday"| Leave
  Leave -->|"mechanic away warning"| Planner
  Clock -.->|"do not mix"| Labor
```

| Surface | Question it answers |
|---------|---------------------|
| **Planner** | When is a **bay** free? Shop holidays close or shorten the grid. |
| **Board** | Who owns the stall **right now**? |
| **LaborEntry** | How long was this mechanic on **this task**? |
| **HR Employees** | Who works here, hire date, work schedule, yearly leave allowance (minutes). |
| **HR Clock** | Is this **person** at work, on pause, at the doctor, or home? |
| **HR Leave** | Which days is this person on holiday, and how many **minutes** remain? |
| **EmployeeWorkSchedule** | **When** and **how long** should this person work on each weekday? |

Do not put attendance buttons on the kanban. Do not store employee leave as `WorkshopHoliday` rows. Do not use `LaborOperation.hourly_rate` for employee compensation.

---

## Proposed product rulings

These are binding for implementation unless Product Owner overrides them in review.

### Phase 1 (unchanged unless noted)

1. **HR owns people; Settings Employees is a shortcut.** One CRUD. Sidebar item **HR** at `/hr/employees` with page tabs Employees / Time Clock / Leave. Settings → Employees renders the same employee table (or redirects to `/hr/employees`).
2. **Do not add a second person table.** Extend `Employee` with `hired_on` and `annual_leave_minutes` (Phase 2 replaces `annual_leave_days`). Keep `TenantMember` as login. Self-service clock and leave require `Employee.user_id` linked to the session user.
3. **Attendance is an append-only `AttendanceEvent` log**, not `LaborEntry`. Buttons: **Come to work**, **Pause**, **Doctor**, **Go home**. Derived state from the latest event. Invalid transition → `409`. Attendance is **not** multiplied by any pay rate.
4. **Doctor is a mid-shift clock state**, not Krankenstand. Full sick-leave days are deferred.
5. **Leave is employee self-service.** Book a date range; remaining updates immediately (computed from BOOKED rows). No REQUESTED → APPROVED. OWNER/ADMIN can edit or cancel any booking. An employee may cancel their own leave when `start_on` is today or later.
8. **Planner overlay is a warning, not 409.** BOOKED leave on a mechanic is amber on `GET /api/workshop/planner`. Bays can still be booked.
9. **Clocking in does not start a job; starting a job does not require being clocked in.**
11. **Out of scope:** payroll, wages, earnings, overtime, works council, school holidays, OpenHolidays from HR, merging HR into the kanban.
12. **Session identity is Firebase UID, not `Employee.user_id`.** Resolve "me" via `User.firebaseUid` / `email`. Do **not** call `resolveMechanic()` for HR.
13. **Auto-close after 14 hours, same rule as `LaborEntry`.** Decision 2026-12-20 (AUT-3007): cron `0 * * * *` (hourly) closes only shifts that have been open for more than 14 hours, counted from the shift start (first `CLOCK_IN` after the last `CLOCK_OUT`; later pauses and returns do not restart the clock), so night shifts across midnight stay open. `CLOCK_OUT` / `AUTO_SHIFT_CLOSE` with `occurred_at = now()`, flagged for review. The same transaction ends the employee's open `LaborEntry` rows at that moment (`AUTO_SHIFT_CLOSE`, task status unchanged), so order time never outlives the attendance; the mechanic job still closes entries of employees without an open shift after 14 hours from their own start.
14. **Clock-in is allowed on a BOOKED leave day.** No 409 from leave onto attendance.
17. **`created_by_user_id` is Postgres `User.id`**, not Firebase UID. Nullable; no FK.

**Working time hints (AUT-3010, decision 2026-12-20).** Hints only, punching is never blocked. Limits are preset by country (AT, DE; own youth profile) and stored per tenant in `Tenant.attendance_rules`; `Employee.youth_until` selects the youth profile. Rules and evaluation: `apps/core-api/src/hr/hr-attendance-rules.ts` and `hr-attendance-hints.ts`. A gap under 60 minutes between `CLOCK_OUT` and `CLOCK_IN` is a break, otherwise a new shift; a shift counts on the day it starts.

### Phase 2 (minutes & schedules)

6. **Remaining minutes = allowance + carryover − sum(`minutes_charged`) of BOOKED leave in that calendar year.** Chargeable minutes use the algorithm in § Workday / minute charging below. `minutes_charged` is snapshotted at book/patch time; later schedule or shop-hour edits do not rewrite old bookings. A booking may not span two calendar years (`400`). Zero chargeable minutes → `400`.
7. **Default allowance 25 days (AT-style) at create**, stored as `annual_leave_minutes = 25 × avg_expected_minutes_per_workday` in the same transaction as schedule seed. `annual_leave_minutes` has **no** `@default(25)` on the column. Copied onto that year's `EmployeeLeaveBalance.allowance_minutes` on first `GET /api/hr/me/leave` or first leave create. **Dual-write (ruling 7):** `POST/PATCH /api/employees` that sets `annualLeaveMinutes` must also change the current local-year `allowance_minutes` when a balance row exists, by the difference to the old annual value (ruling 22). `PATCH .../leave-balance` `allowanceMinutes` for the current local year is the new annual value: it sets `Employee.annual_leave_minutes` and changes the balance by the same difference. For other years it replaces the stored balance. Carryover PATCH is in minutes (if UI accepts "days", convert at save with current `avg`).
10. **RBAC (Phase 2 additions).** `hiredOn`, `annualLeaveMinutes`, work schedule **writes**, and leave-balance writes are OWNER/ADMIN only (`403` for SALES). Since AUT-3057 (see § RBAC) SALES neither reads work schedules nor writes on `/api/employees`.
15. **Chargeable leave minutes** use employee schedule + shop fully-closed gate (see algorithm). Short shop holidays (`is_closed = false`) charge **full employee workday minutes**, not the shop's shortened window.
16. **`remainingLeaveMinutes` is always a number.** If no balance row exists, use `annualLeaveMinutes + 0 carryover − 0 booked`. Never null, except in the colleague view (§ RBAC, AUT-3057). UI may show derived `approxRemainingDays = remainingMinutes / current_avg` (display only).
18. **Employee work schedule is versioned.** POST new version with later `effective_from`; PATCH corrects times on existing version (`effective_from` immutable on PATCH). Exactly seven ISO weekday rows (1–7) required on POST/PATCH; missing weekday → `400`. Duplicate `effective_from` → `409`. Schedule rows cascade on employee hard-delete — **not** a separate 409 reason.
19. **"Current" schedule** for `avg`, UI, and granting allowance: greatest `effective_from <= tenant-local today`. Not `max(effective_from)` when a future version exists.
20. **Zero `is_working` days in current schedule:** use `480` minute fallback for `avg` (same as no opening-hour rows).
21. **`EmployeeWorkSchedule` is audited** (`updatedAt`, `AUDITED_MODELS`). Day children are not individually audited.
22. **Schedule change converts the open leave (AUT-3041, decided 2026-12-20).** The entitlement is kept in weeks. `POST .../work-schedule` with `effective_from <= tenant-local today` rescales the current-year balance in the same transaction: open leave (allowance + carryover − booked) and carryover are multiplied by `weekly_minutes(new) / weekly_minutes(previous)`; bookings that end before the effective date keep their `minutes_charged`, bookings that end on or after it are rescaled with the same factor (a cancel gives back the right days; a later holiday recalculation matches only for weeks whose workdays are equally long, otherwise it re-charges per day). Result: 5 × 8.5 h → 5 × 4 h keeps the remaining days equal; fewer workdays per week shrink the days proportionally. A version with a future `effective_from` that changes the weekly minutes is refused with `400` (create it on its effective date); one with equal weekly minutes needs no conversion. A version that has not started (create, `PATCH`, date move) must keep the weekly minutes of its neighbours, because nothing converts on its date; otherwise `400`. The employee default `annual_leave_minutes`, every later year's balance and its bookings are scaled with the same factor. `POST .../work-schedule/leave-preview` (OWNER/ADMIN, `403` otherwise) returns before/after minutes and both averages; the editor shows "Resturlaub bisher X Tage, neu Y Tage" before saving. A week without any working minutes (ruling 20) is allowed and converts nothing: the balance stays, the next version is compared with the last earlier version that has working minutes, and neighbour checks skip such weeks. The conversion and `PATCH .../leave-balance` take the same employee row lock as leave bookings, before reading. The preview also reports a neighbour refusal (`neighbourConflict`); for an edited planned version it takes `?scheduleId=`. `PATCH` corrections do not convert. **Allowance edits after a conversion:** leave booked before the switch keeps its old minutes, so the current-year `allowance_minutes` and `annual_leave_minutes` can differ. An edit through `PATCH /api/employees/:id` or `PATCH .../leave-balance` therefore adds `new annual − old annual` to the current-year balance, with the old value read under the employee row lock; a missing balance row is created with the new annual value. In the hire year the difference counts pro rata, like the balance. The web projection ("Rest wird negativ") and the pro rata note use `annualLeaveMinutes` and the server's `leaveEntitlementMonths`, not `entitledLeaveMinutes`. All queries are scoped by `tenant_id`.
23. **Hire year and 25 years of service (AUT-4241, decided 2026-12-20; replaces the whole-year proration of AUT-1409).** Country = legal entity of the tenant's `MAIN` site (employees carry no legal entity; `AT` without one). A hire up to 1 July (AT) or 30 June (DE) gives the full allowance in the hire year; later, one twelfth per started month (AT) or full month (DE). Before the hire year: 0. In the first six months a booking beyond the leave earned so far (AT started, DE full months) is only hinted (`accruedMinutes` in the preview), never blocked. The earned months run from the hire date: after New Year the vacation booked in the hire year counts against them, and carryover from the hire year does not add to them. AT: from the calendar year holding the larger part of the 26th year of service (`Employee.leave_service_from`, default hire date) six weeks (36 Werktage) are suggested (`leaveRaiseMinutes`); a person confirms it, nothing is applied automatically and an equal or higher allowance is left alone.
24. **Correction requests for punches (AUT-3022, decided 2026-12-20).** Employees can ask for a correction of a wrong or forgotten punch; approval runs through the review list on `/hr/clock`. (The "leave approval workflow" exclusion above is about leave only.)
    - **Who:** `hr.self.clock.punch` without `hr.attendance.punch` (who may book entries corrects directly). A request is always for the signed-in employee; a foreign entry id is `404`.
    - **What:** either an own entry with the right time, or a missing punch (type, time; a missing Pause or Doctor also needs the return time, a Kommen missing on a past day while clocked out also needs its Gehen; both are booked together. A Kommen after a Pause or Doctor is the forgotten return and is requested alone), plus a reason. A missing punch that does not fit the history is refused when it is sent. One open request per entry (`409 ATTENDANCE_REQUEST_PENDING`).
    - **Where:** the punch sheet and queue head of the mechanic shell (mechanics have no access to `/hr/clock`), and `/hr/clock` for other roles. The employee sees the state of their last five requests.
    - **Decision (OWNER/ADMIN, tenant-scoped):** "Übernehmen" books through the append-only correction rules in one transaction with the status change (audit entry with the reason, the employee and the deciding user). If the run of entries would be invalid, nothing is booked and the request stays open. "Ablehnen" needs a reason. A decided request cannot be decided again (`409 ATTENDANCE_REQUEST_DECIDED`).
    - **Data:** `AttendanceCorrectionRequest` (`attendance_correction_requests`), no delete; employee hard delete is blocked while rows exist.
    - **API:** `GET /api/hr/me/attendance?day=`, `GET|POST /api/hr/me/attendance-requests`, `GET /api/hr/attendance-requests`, `POST /api/hr/attendance-requests/:id/approve|reject`.

25. **Home site and site filter (AUT-3027, product decision 2026-12-20: every employee has a home site).** The home site is the **site assignment** of the employee's work schedule (`EmployeeWorkSchedule.site_id`), the one the workshop board already checks (`WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE`); no second field, no site per punch. New employees get it with the seeded schedule; it is changed in the work schedule editor. `GET /api/hr/attendance/home-sites?day=` (report readers) returns the active sites and each employee's site from the version in force on that day (before the first version: that one). **Tag** and **Monat** (table, hints, both CSVs) filter by it, with **Alle**; preselected is the active site, kept in `?site=`. Tag uses the shown day, Monat the last day of the month (the running month: today). Someone without an assignment counts for every site, as on the board. Companies with one site see no filter and no column in the UI; the CSVs always end with **Standort**.

26. **HR data of the own sites only (AUT-4928, product decision 2026-12-31).** Lists of attendance, leave, leave notices, correction requests, hints, year-end leave and staff availability contain only employees of the caller's sites (active site membership); reading or changing one of another site answers `404`. This holds for every role, also OWNER, ADMIN and ACCOUNTING.
    - The work schedule in force **today** decides the site of an employee (before the first version: that one), not the one of the day looked at. After a move the new site also sees the older times and leave, the old site no longer does.
    - An employee without a schedule or without a site is visible to all managers. Everybody always sees their own data.
    - A caller with access to all active sites has no limit; only they still see staff of a closed site.
    - One shared check (`HrSiteScopeService`) is required in every HR service that reads or changes data of others.
    - The leave calendar, time tracking and working time limits load their names with `GET /api/employees?ownSites=true`, which applies the same check.
    - `PATCH /api/employees/:id` with `annualLeaveMinutes` answers `404` for another site; the other master data stays open.
    - Not part: the employee administration (`GET /api/employees` without `ownSites`) still lists every site with its remaining-leave figures.

---

## Database Impact

### Modified Tables

| Table | Phase 1 (shipped) | Phase 2 change | Migration Required? |
|-------|-------------------|----------------|---------------------|
| `employees` | `hired_on`, `annual_leave_days` | Replace `annual_leave_days` → `annual_leave_minutes Int @default(0)` (no `@default(25)`) | Yes |
| `employee_leave_balances` | `allowance_days`, `carryover_days` | → `allowance_minutes`, `carryover_minutes` | Yes |
| `leave_requests` | `days_charged` | → `minutes_charged` | Yes |
| `tenants` | Relations to HR tables | Add `EmployeeWorkSchedule` relations | Yes |

### New Tables (Phase 2)

#### `EmployeeWorkSchedule`

Versioned expected work pattern per employee.

| Column | Type | Nullable | Default | Notes |
|--------|------|----------|---------|-------|
| `id` | `String @id @default(uuid())` | No | UUID | |
| `tenant_id` | `String` | No | — | Tenant isolation |
| `employee_id` | `String` | No | — | Composite FK; `onDelete: Cascade` |
| `effective_from` | `DateTime @db.Date` | No | — | First day this version applies |
| `createdAt` | `DateTime` | No | `now()` | |
| `updatedAt` | `DateTime` | No | `@updatedAt` | Audited |

```prisma
model EmployeeWorkSchedule {
  id             String   @id @default(uuid())
  tenant_id      String
  tenant         Tenant   @relation(fields: [tenant_id], references: [id])
  employee_id    String
  employee       Employee @relation(fields: [tenant_id, employee_id], references: [tenant_id, id], onDelete: Cascade)
  effective_from DateTime @db.Date
  days           EmployeeWorkScheduleDay[]
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  @@unique([tenant_id, id])
  @@unique([tenant_id, employee_id, effective_from])
  @@index([tenant_id])
  @@map("employee_work_schedules")
}
```

#### `EmployeeWorkScheduleDay`

Seven rows per schedule version (ISO weekdays 1–7).

| Column | Type | Nullable | Default | Notes |
|--------|------|----------|---------|-------|
| `weekday` | `Int` | No | — | ISO 1–7, same as `WorkshopOpeningHour` |
| `is_working` | `Boolean` | No | — | |
| `start_time` | `String?` | Yes | — | `HH:MM`; required when `is_working` |
| `end_time` | `String?` | Yes | — | |
| `break_minutes` | `Int` | No | `0` | Door-to-door window minus break |

```prisma
model EmployeeWorkScheduleDay {
  id            String               @id @default(uuid())
  tenant_id     String
  tenant        Tenant               @relation(fields: [tenant_id], references: [id])
  schedule_id   String
  schedule      EmployeeWorkSchedule @relation(fields: [tenant_id, schedule_id], references: [tenant_id, id], onDelete: Cascade)
  weekday       Int
  is_working    Boolean
  start_time    String?
  end_time      String?
  break_minutes Int                  @default(0)

  @@unique([tenant_id, id])
  @@unique([tenant_id, schedule_id, weekday])
  @@index([tenant_id])
  @@map("employee_work_schedule_days")
}
```

**Seed on employee create:** copy tenant `WorkshopOpeningHour` (`is_working = !is_closed`, times copied, `break_minutes = 0`), `effective_from = hired_on` or tenant-local today. Set `annual_leave_minutes = 25 × avg` in same transaction.

**Migration backfill:** one schedule per existing employee from shop hours; convert all day columns with single `avg` factor per employee (`minutes = days × avg`) so remaining is invariant.

### Existing Tables (updated field names)

#### `EmployeeLeaveBalance`

| Column | Phase 2 |
|--------|---------|
| `allowance_minutes` | Copied from `Employee.annual_leave_minutes` on first upsert |
| `carryover_minutes` | Manager-edited; default `0` |

#### `LeaveRequest`

| Column | Phase 2 |
|--------|---------|
| `minutes_charged` | Snapshot of chargeable minutes at book/patch time |

#### `AttendanceEvent`

Unchanged from Phase 1 (see ADR-0020 §2).

On `Employee` (Phase 2 target):

```prisma
hired_on              DateTime? @db.Date
annual_leave_minutes  Int       @default(0)
workSchedules         EmployeeWorkSchedule[]
leaveBalances         EmployeeLeaveBalance[]
leaveRequests         LeaveRequest[]
attendanceEvents      AttendanceEvent[]
```

### Attendance state machine

Unchanged from Phase 1. See shipped implementation in `HrAttendanceService`.

### Workday / minute charging

Replace Phase 1 `countChargeableDays` with `countChargeableMinutes(employeeId, from, to)` in `HrWorkdayService`. Remove `countChargeableDays` after migration.

**`avg_expected_minutes_per_workday`:** Mean of `(end_time − start_time) − break_minutes` over `is_working` weekdays in the **current** schedule (greatest `effective_from <= tenant-local today`). Zero working days → `480` fallback.

**Algorithm** for `[start_on, end_on]` inclusive:

```
for each date D in range:
  schedule = latest EmployeeWorkSchedule where effective_from <= D
  weekday  = ISO weekday of D
  if !schedule.days[weekday].is_working → 0
  if shop fully closed on D
     (weekday WorkshopOpeningHour.is_closed, or matching WorkshopHoliday.is_closed)
     → 0
  else → (end_time − start_time) − break_minutes

minutes_charged = Σ charge for each D
```

- `end_time <= start_time` or `break_minutes` ≥ span → `400`. No overnight shifts.
- Short `WorkshopHoliday` (`is_closed = false`) charges **full employee minutes** for that date.
- If total is `0`, reject booking with `400`.
- Missing schedule version for any date in the range → `400` (do not charge 0 and proceed).
- Do **not** call OpenHolidays from HR. Reuse planner helpers from `HrWorkdayService`.

### Deletion Policy Impact

| Entity | Delete Allowed | Rule |
|--------|----------------|------|
| Employee | Soft-disable preferred | Hard delete blocked if `AttendanceEvent`, `LeaveRequest`, `EmployeeLeaveBalance`, or workshop refs exist. **Schedule rows cascade** — not a separate 409. |
| EmployeeWorkSchedule | No API delete | Cascade on employee/tenant purge. Parent PATCH audited. |
| EmployeeWorkScheduleDay | No API delete | Cascade with parent schedule. |
| EmployeeLeaveBalance | No API delete | PATCH allowance/carryover only. |
| LeaveRequest | Soft-cancel | `status = CANCELLED`. No hard delete. |
| AttendanceEvent | No | Immutable punch log. |

Update `docs/deletion-policy.md` when Phase 2 schema ships ([AUT-197](https://linear.app/auto-core-platform/issue/AUT-197)).

---

## API Contract Changes

Keep `/api/employees` as the employee CRUD surface. Clock, leave, and schedules live under `/api/hr`.

### Modified Endpoints (Phase 2 breaking renames)

| Method | Route | Change |
|--------|-------|--------|
| `GET/POST/PATCH /api/employees` | `hiredOn`, `annualLeaveMinutes` (not `annualLeaveDays`). List/detail return `remainingLeaveMinutes` (always a number) and optional `approxRemainingDays` (display). Write of `hiredOn` / `annualLeaveMinutes` is OWNER/ADMIN only. Setting `annualLeaveMinutes` updates current-year `allowance_minutes` when balance row exists. |
| `GET /api/workshop/planner` | Unchanged: `employeesAway` date-based overlay. |

**OpenAPI renames:**

| Phase 1 | Phase 2 |
|---------|---------|
| `annualLeaveDays` | `annualLeaveMinutes` |
| `remainingLeaveDays` | `remainingLeaveMinutes` |
| `allowanceDays` | `allowanceMinutes` |
| `carryoverDays` | `carryoverMinutes` |
| `remainingDays` | `remainingMinutes` |
| `daysCharged` | `minutesCharged` |

### Phase 1 Endpoints (field names updated to minutes)

| Method | Route | Response notes (Phase 2) |
|--------|-------|--------------------------|
| `GET` | `/api/hr/me/leave` | `{ year, allowanceMinutes, carryoverMinutes, remainingMinutes, approxRemainingDays?, bookings[] }` |
| `POST` | `/api/hr/me/leave` | Returns `minutesCharged` on `LeaveRequest` |
| `POST` | `/api/hr/leave` | `{ employeeId, startOn, endOn, note? }` — OWNER/ADMIN books for another employee; returns `minutesCharged` |
| `PATCH` | `/api/hr/leave/:id` | Recomputes `minutesCharged` for new range |
| `PATCH` | `/api/hr/employees/:id/leave-balance` | `{ year, allowanceMinutes?, carryoverMinutes? }` |

Leave create errors (minutes):

- Overlap → `409`
- `minutesCharged > remainingMinutes` → `409` (`Not enough remaining leave time`)
- `endOn < startOn` → `400`
- Cross-year range → `400`
- Zero chargeable minutes → `400`

### New Endpoints (Phase 2)

| Method | Route | Request | Response | Auth |
|--------|-------|---------|----------|------|
| `GET` | `/api/hr/employees/:id/work-schedule` | — | Current schedule + full version history | OWNER/ADMIN |
| `POST` | `/api/hr/employees/:id/work-schedule` | `{ effectiveFrom, days[7] }` | New schedule version | OWNER/ADMIN |
| `PATCH` | `/api/hr/employees/:id/work-schedule/:scheduleId` | `{ days[7] }` — `effectiveFrom` ignored | Updated version | OWNER/ADMIN |

**POST body example:**

```json
{
  "effectiveFrom": "2026-07-01",
  "days": [
    { "weekday": 1, "isWorking": true,  "startTime": "07:30", "endTime": "17:00", "breakMinutes": 0 },
    { "weekday": 2, "isWorking": true,  "startTime": "07:30", "endTime": "17:00", "breakMinutes": 0 },
    { "weekday": 3, "isWorking": true,  "startTime": "07:30", "endTime": "17:00", "breakMinutes": 0 },
    { "weekday": 4, "isWorking": true,  "startTime": "07:30", "endTime": "17:00", "breakMinutes": 0 },
    { "weekday": 5, "isWorking": true,  "startTime": "07:30", "endTime": "17:00", "breakMinutes": 0 },
    { "weekday": 6, "isWorking": false, "startTime": null,   "endTime": null,   "breakMinutes": 0 },
    { "weekday": 7, "isWorking": false, "startTime": null,   "endTime": null,   "breakMinutes": 0 }
  ]
}
```

Schedule errors:

- Duplicate `effectiveFrom` → `409`
- Fewer or more than 7 weekdays → `400`
- `isWorking: true` without both times → `400`
- `isWorking: false` with non-null `startTime` or `endTime` → `400`
- `endTime <= startTime` → `400`
- SALES GET/POST/PATCH → `403`
- Missing schedule version for a chargeable date `D` during leave booking → `400` (should not occur after seed/migration; do not silently charge 0)

### OpenAPI Regeneration

- [ ] `npm --prefix apps/core-api run openapi:generate`
- [ ] `npm --prefix apps/core-web run api:types:generate`

---

## UX Compliance

### Layout & Actions

- [ ] Page-level actions top-right.
- [ ] Top-left reserved for title / tabs / badges.

### List Pages

- [ ] Employees: `+ Employee`, row click opens sheet with hire date, **work schedule**, leave allowance (minutes with optional "≈ X days"), carryover, remaining, linked login. Schedule + allowance OWNER/ADMIN only.
- [ ] Leave list: `minutesCharged` on bookings; remaining chip in minutes.

### Form Handling

- [ ] Employee allowance: UI may accept "25 days" but persists `25 × avg` minutes.
- [ ] Work schedule: POST new version (effective date + 7 weekdays) or PATCH correction on existing version.
- [ ] Clock and leave booking: unchanged interaction patterns from Phase 1.

### Real-Time Sync

- [ ] Add `EMPLOYEE_WORK_SCHEDULE` to `DashboardEntityType`, `SUPPORTED_ENTITY_TYPES`, frontend entity map.
- [ ] Existing `ATTENDANCE_EVENT` and `LEAVE_REQUEST` keys unchanged.

---

## Component Design

| Component | Location | Phase 2 change |
|-----------|----------|----------------|
| `HrEmployeesPage` / employee sheet | `apps/core-web/src/pages/hr/` | Work schedule editor section |
| `EmployeeTable` | `apps/core-web/src/components/hr/` | `remainingLeaveMinutes` + optional approx days |
| `LeaveBookingSheet` | `apps/core-web/src/components/hr/` | Show `minutesCharged` after submit |
| `HrLeavePage` | `apps/core-web/src/pages/hr/` | Remaining minutes chip |

New query key:

```typescript
workSchedule: (employeeId: string) =>
  [...hrKeys.all, 'work-schedule', employeeId] as const,
```

---

## Testing Plan

### Backend (Phase 2 additions)

- [ ] `countChargeableMinutes`: closed Sunday + closed holiday → 0
- [ ] Short holiday (`is_closed = false`) charges full employee minutes
- [ ] Mid-year schedule change: same calendar week charges different minutes before/after `effective_from`
- [ ] POST schedule: 7 weekdays required; duplicate `effective_from` → `409`
- [ ] PATCH schedule: `effectiveFrom` ignored; times corrected
- [ ] `avg` uses current schedule (today), not future version
- [ ] Zero `is_working` days → `480` avg fallback
- [ ] Migration: remaining minutes invariant (`remaining_days × avg`)
- [ ] Employee hard-delete with only schedule rows succeeds (cascade)
- [ ] SALES `403` on schedule POST/PATCH and `annualLeaveMinutes`; SALES `403` on schedule GET
- [ ] No `hourly_rate` / wage fields on HR schema (grep test)
- [ ] All Phase 1 attendance/leave tests updated for minute field names

### Frontend (Phase 2)

- [ ] Vitest: schedule editor validates 7 weekdays
- [ ] Vitest: leave sheet uses minute fields
- [ ] Allowance input "25 days" converts to minutes at save

---

## Inventory Impact

None.

---

## Fiscal Impact

None. Attendance, schedules, and leave are not invoices and do not touch `lock_date`. No payroll or earnings.

---

## RBAC

| Role | Employees | Work schedule | Own clock | Team timesheet | Own leave | Team leave | Balance edit |
|------|-----------|---------------|-----------|----------------|-----------|------------|--------------|
| OWNER / ADMIN | Full | Read/write | Yes (if linked) | Full | Yes | Full | Yes |
| SALES | Name, role and status only; no write | No | Yes | No | Yes | Read (colleagues: booked only, shown as absent) | No |
| ACCOUNTING | No | No | Read only | Month report and CSV, read only | Own bookings | Absence types in the month report only | No |
| TECH | No (mechanic shell) | No | Yes | No | API only | No | No |

Decision 2026-12-20 (AUT-3057): SALES sees of a colleague only name, role and attendance (active status and team absences).

- Creating, changing, account linking, deactivating and deleting employees, productivity and the work schedule are OWNER/ADMIN (`403` for SALES). This includes SALES' own employee role, and the account list (`GET /api/tenant-members`).
- `GET /api/employees` and `/:id` stay open to SALES. Without `employee.details.read` (held by OWNER, ADMIN, DEMO) a colleague's account link, language, hire and service dates and leave figures are `null` (`sortOrder`, `leaveCountry`, `leaveBalanceYear` and timestamps stay); the caller's own record stays complete.
- `GET /api/hr/leave`: without leave-management rights a colleague's `minutesCharged` is `null`, like the type and notes (AUT-3096).

Decision 2026-12-20 (AUT-3018): ACCOUNTING reads the team month report and both of its CSVs for payroll (`hr.attendance.report.read`: `GET /api/hr/attendance`, `/attendance/day-totals`, `/attendance/calendar`, `/attendance/report-context`, `/attendance/hints`). Punching, correcting and the other team attendance reads stay OWNER/ADMIN.

- Visible and exported: times, work, break, doctor and night hours, holidays, and each employee's absence types per day, **including sick leave**. Absence notes are never loaded.
- Working time hints (AUT-3010): ACCOUNTING gets the break hints only, which set the "Pause zu kurz" days and CSV text. No other limit hints, no week totals, no hint list and no limit settings (those could tell that someone is a youth).
- Not returned to ACCOUNTING: entry notes, void reasons and the change history of punches (`note`, `voidReason`, `change` are `null`).
- Open: the decision names "Monatsauswertung und CSV"; product has not separately confirmed sick leave per person.

---

## Implementation sequence

### Phase 1 (shipped)

Delivery is tracked in AUT-180–AUT-185.

### Phase 2 (this amendment)

| Order | Issue | Work |
|-------|-------|------|
| 1 | [AUT-193](https://linear.app/auto-core-platform/issue/AUT-193) | Prisma: `EmployeeWorkSchedule` + days→minutes migration |
| 2 | [AUT-194](https://linear.app/auto-core-platform/issue/AUT-194) | `HrWorkdayService` + `HrLeaveService` minute logic |
| 2 | [AUT-195](https://linear.app/auto-core-platform/issue/AUT-195) | Work schedule REST API (parallel with AUT-194 after AUT-193) |
| 3 | [AUT-196](https://linear.app/auto-core-platform/issue/AUT-196) | Frontend schedule editor + minute leave UI |
| 4 | [AUT-197](https://linear.app/auto-core-platform/issue/AUT-197) | Deletion policy + public docs |

Spec amendment: [AUT-192](https://linear.app/auto-core-platform/issue/AUT-192) (this document).

---

## Open Questions

**Resolved 2026-08-22 (Phase 1 PO review).** Rulings 1–17 above (Phase 1 subset) are binding.

**Resolved 2026-08-24 (Phase 2 amendment).** Minutes-based leave, employee work schedules, no earnings scope. See ADR-0020 and rulings 6–7, 10, 15–16, 18–21.

---

## References

- [ADR-0020: HR Time and Leave](../../01-ADR/2026-08-22-hr-time-and-leave.md) (amended 2026-08-24)
- [ADR-0019: Workshop Planner Calendar](../../01-ADR/2026-08-21-workshop-planner-calendar.md)
- [ADR-0018: Workshop Planner Kanban Board](../../01-ADR/2026-04-18-workshop-planner-kanban-board.md)
- [ADR-0014: Mechanic tablet](../../01-ADR/2026-04-27-mechanic-digital-repair-order-tablet-rbac.md)
- [Feature Spec: Workshop Board Resources](../Workshop/workshop-board-resources.md)
- `apps/core-api/src/hr/hr-workday.service.ts`
- `apps/core-api/src/hr/hr-leave.service.ts`

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | [HR Time and Leave](https://linear.app/auto-core-platform/project/hr-time-and-leave-7e0299d12e1f) |
| Milestone | Minutes & schedules amendment |
| Issues | [AUT-192](https://linear.app/auto-core-platform/issue/AUT-192) (this spec), [AUT-193](https://linear.app/auto-core-platform/issue/AUT-193)–[AUT-197](https://linear.app/auto-core-platform/issue/AUT-197) (Phase 2 implementation) |
