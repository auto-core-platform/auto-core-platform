import type { Appointment } from './workshop-board-reassign.leave.js';

export interface ProposalOrder {
  orderId: string;
  /** Board day the order has to be worked on. */
  day: string;
  /** Open hours that move with the order. */
  hours: number;
  appointment?: Appointment;
}

export interface ProposalCandidate {
  id: string;
  /** Free hours on a day; null when unknown, undefined when the mechanic cannot take work then. */
  freeHoursOn: (
    day: string,
    appointment?: Appointment,
  ) => number | null | undefined;
}

interface Ranked {
  id: string;
  room: number;
  proposed: number;
}

function ranksBefore(next: Ranked, best: Ranked | null): boolean {
  if (best === null || next.room > best.room) return true;
  return next.room === best.room && next.proposed < best.proposed;
}

/** `room` of an unknown schedule ranks last; absent candidates are skipped. */
function pickCandidate(
  { day, appointment }: ProposalOrder,
  candidates: ProposalCandidate[],
  taken: Map<string, number>,
  count: Map<string, number>,
): Ranked | null {
  let best: Ranked | null = null;
  for (const candidate of candidates) {
    const free = candidate.freeHoursOn(day, appointment);
    if (free === undefined) continue;
    const room =
      free === null
        ? -Number.MAX_VALUE
        : free - (taken.get(`${candidate.id}:${day}`) ?? 0);
    const next = {
      id: candidate.id,
      room,
      proposed: count.get(candidate.id) ?? 0,
    };
    if (ranksBefore(next, best)) best = next;
  }
  return best;
}

/**
 * Spreads the orders over the candidates by free hours: biggest order first, each to whoever has the most
 * room left that day (ties go to the one with fewer proposed orders).
 */
export function proposeReassignment(
  orders: ProposalOrder[],
  candidates: ProposalCandidate[],
): Map<string, string | null> {
  const taken = new Map<string, number>();
  const count = new Map<string, number>();
  const proposal = new Map<string, string | null>();
  for (const order of [...orders].sort((a, b) => b.hours - a.hours)) {
    const best = pickCandidate(order, candidates, taken, count);
    proposal.set(order.orderId, best?.id ?? null);
    if (!best) continue;
    const key = `${best.id}:${order.day}`;
    taken.set(key, (taken.get(key) ?? 0) + order.hours);
    count.set(best.id, best.proposed + 1);
  }
  return proposal;
}
