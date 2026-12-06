import { viennaDate, viennaDateTime } from './ui-audit-dates.js';

/**
 * AUT-2087: pure plan of recorded labor time for the workshop KPI report. For every active
 * mechanic it lays out the working days (Mon–Fri) from the first day of the previous month up to
 * today: tasks with a standard time (sold hours) and the clocked labor entries, grouped into
 * invoiced jobs. Nothing ends after `now`; today keeps only tasks finished 10 minutes ago.
 */

export type LaborPlanMechanic = { id: string; site: 'main' | 'graz' };

export type PlannedLaborEntry = { startedAt: Date; endedAt: Date };

export type PlannedLaborTask = {
  title: string;
  labor: string;
  /** Standard time (Vorgabezeit) in hours: the invoiced labor quantity. */
  standardHours: number;
  entries: PlannedLaborEntry[];
};

export type PlannedLaborJob = {
  key: string;
  mechanicId: string;
  site: LaborPlanMechanic['site'];
  /** Vienna days of the first and last worked day, as offsets from today. */
  firstDay: number;
  lastDay: number;
  tasks: PlannedLaborTask[];
  /** 5 minutes after the last labor entry: after the work it bills, never after `now`. */
  invoiceDate: Date;
};

const TEMPLATES = [
  { title: 'Ölservice', labor: 'Motoröl und Ölfilter wechseln', hours: 0.8 },
  {
    title: 'Inspektion',
    labor: 'Inspektion nach Herstellervorgabe',
    hours: 1.5,
  },
  {
    title: 'Bremsen vorne',
    labor: 'Bremsbeläge und Bremsscheiben vorne erneuern',
    hours: 1.6,
  },
  {
    title: 'Räderwechsel',
    labor: 'Kompletträder umstecken und auswuchten',
    hours: 0.7,
  },
  {
    title: 'Zahnriemen',
    labor: 'Zahnriemen und Wasserpumpe tauschen',
    hours: 3.2,
  },
  {
    title: 'Klimaservice',
    labor: 'Klimaservice mit Dichtheitsprüfung',
    hours: 0.9,
  },
  {
    title: '§57a-Begutachtung',
    labor: 'Wiederkehrende Begutachtung nach §57a KFG',
    hours: 0.8,
  },
  {
    title: 'Stoßdämpfer hinten',
    labor: 'Stoßdämpfer hinten aus- und einbauen',
    hours: 1.8,
  },
  {
    title: 'Diagnose',
    labor: 'Fehlerspeicher auslesen und Fehlersuche',
    hours: 0.6,
  },
  {
    title: 'Auspuff',
    labor: 'Mittelschalldämpfer erneuern',
    hours: 1.1,
  },
  { title: 'Achsvermessung', labor: 'Achsvermessung mit Protokoll', hours: 1 },
  { title: 'Kupplung', labor: 'Kupplung aus- und einbauen', hours: 2.6 },
] as const;

/** Clocked time / standard time per mechanic: below 1 is faster than standard (efficiency > 100 %). */
const PACES = [0.85, 1.15, 0.95, 1.1];
/** Spread per task, so every mechanic has tasks over and under standard time. */
const SPREAD = [1, 1.2, 0.85, 1.1, 0.9];

const DAY_START = 8 * 60;
const LUNCH_START = 12 * 60;
const LUNCH_END = 12 * 60 + 30;
const DAY_END = 16 * 60;
const FINISHED_BEFORE_NOW_MS = 10 * 60_000;
const INVOICE_DELAY_MS = 5 * 60_000;

/** Offset from today (Vienna) of the first day of the previous month. */
export function firstDayOfPreviousMonthOffset(now: Date): number {
  const [y, m, d] = viennaDate(0, now).split('-').map(Number);
  return Math.round(
    (Date.UTC(y, m - 2, 1) - Date.UTC(y, m - 1, d)) / 86_400_000,
  );
}

/** ISO weekday (1 = Monday … 7 = Sunday) of the Vienna day `offset` away from `now`. */
function weekday(offset: number, now: Date): number {
  const day = new Date(`${viennaDate(offset, now)}T00:00:00.000Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

type MinuteRange = [start: number, end: number];

/** Back-to-back tasks of one working day as wall-clock minute ranges; lunch splits a task. */
function dayTasks(mechanicIndex: number, dayIndex: number) {
  const pace = PACES[mechanicIndex % PACES.length];
  const tasks: {
    template: (typeof TEMPLATES)[number];
    ranges: MinuteRange[];
  }[] = [];
  let cursor = DAY_START;
  for (let k = 0; k < TEMPLATES.length; k += 1) {
    const template =
      TEMPLATES[(mechanicIndex * 5 + dayIndex * 3 + k) % TEMPLATES.length];
    const spread = SPREAD[(mechanicIndex + dayIndex + k) % SPREAD.length];
    const minutes = Math.max(
      15,
      Math.round((template.hours * 60 * pace * spread) / 5) * 5,
    );
    const start = cursor === LUNCH_START ? LUNCH_END : cursor;
    let end = start + minutes;
    const ranges: MinuteRange[] = [];
    if (start < LUNCH_START && end > LUNCH_START) {
      end += LUNCH_END - LUNCH_START;
      ranges.push([start, LUNCH_START], [LUNCH_END, end]);
    } else {
      ranges.push([start, end]);
    }
    if (end > DAY_END) break;
    tasks.push({ template, ranges });
    cursor = end;
  }
  return tasks;
}

function instant(offset: number, minute: number, now: Date): Date {
  return viennaDateTime(offset, Math.floor(minute / 60), minute % 60, now);
}

/**
 * Today is its own job (so the current week has an invoice); other days split Mon–Wed / Thu–Fri,
 * and a month boundary always starts a new job (sold hours stay in the month they were worked).
 */
function jobGroup(offset: number, now: Date): string {
  if (offset === 0) return 'today';
  const day = weekday(offset, now);
  const monday = offset - (day - 1);
  const month = viennaDate(offset, now).slice(0, 7);
  return `${month}:${monday}:${day <= 3 ? 'A' : 'B'}`;
}

export function planUiAuditLaborJobs(
  mechanics: LaborPlanMechanic[],
  now = new Date(),
): PlannedLaborJob[] {
  const latestEnd = now.getTime() - FINISHED_BEFORE_NOW_MS;
  const firstOffset = firstDayOfPreviousMonthOffset(now);
  const jobs: PlannedLaborJob[] = [];
  for (const [mechanicIndex, mechanic] of mechanics.entries()) {
    let current: PlannedLaborJob | null = null;
    let currentGroup = '';
    let dayIndex = 0;
    for (let offset = firstOffset; offset <= 0; offset += 1) {
      if (weekday(offset, now) > 5) continue;
      const tasks = dayTasks(mechanicIndex, dayIndex)
        .map(({ template, ranges }) => ({
          title: template.title,
          labor: template.labor,
          standardHours: template.hours,
          entries: ranges.map(([start, end]) => ({
            startedAt: instant(offset, start, now),
            endedAt: instant(offset, end, now),
          })),
        }))
        .filter((task) =>
          task.entries.every((entry) => entry.endedAt.getTime() <= latestEnd),
        );
      dayIndex += 1;
      if (tasks.length === 0) continue;
      const group = jobGroup(offset, now);
      if (!current || group !== currentGroup) {
        current = {
          key: `UIA-KPI-${String(mechanicIndex + 1).padStart(2, '0')}-${viennaDate(offset, now)}`,
          mechanicId: mechanic.id,
          site: mechanic.site,
          firstDay: offset,
          lastDay: offset,
          tasks: [],
          invoiceDate: now,
        };
        currentGroup = group;
        jobs.push(current);
      }
      current.lastDay = offset;
      current.tasks.push(...tasks);
      const lastEntries = tasks[tasks.length - 1].entries;
      current.invoiceDate = new Date(
        lastEntries[lastEntries.length - 1].endedAt.getTime() +
          INVOICE_DELAY_MS,
      );
    }
  }
  return jobs;
}
