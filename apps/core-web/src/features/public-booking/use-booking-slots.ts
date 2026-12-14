import { useEffect, useMemo, useState } from "react";
import { fetchBookingSlots } from "@/api/public-online-booking";
import type {
  PublicBookingProfile,
  PublicBookingSlot,
} from "@/api/public-online-booking";
import { slotWindow } from "./slot-helpers";

export type SlotsState =
  | { status: "idle" | "loading" | "error" }
  | { status: "ready"; slots: PublicBookingSlot[] };

/**
 * Free slots of one appointment type for one 7-day page. `now` is owned by the caller: a new `now` moves the window
 * and so refetches (after a 409 the caller passes a fresh one).
 */
export function useBookingSlots(
  slug: string,
  profile: PublicBookingProfile,
  appointmentTypeId: string | null,
  page: number,
  now: Date,
) {
  const [state, setState] = useState<SlotsState>({ status: "idle" });
  const window = useMemo(
    () => slotWindow(now, profile.minLeadHours, profile.maxDaysAhead, page),
    [now, profile.minLeadHours, profile.maxDaysAhead, page],
  );

  useEffect(() => {
    if (!appointmentTypeId) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    fetchBookingSlots(
      slug,
      { appointmentTypeId, from: window.from, to: window.to },
      controller.signal,
    ).then(
      (result) => {
        if (!controller.signal.aborted)
          setState({ status: "ready", slots: result.slots });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [slug, appointmentTypeId, window.from, window.to]);

  return {
    state: appointmentTypeId ? state : ({ status: "idle" } as SlotsState),
    window,
  };
}
