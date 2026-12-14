import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SlotsState } from "./use-booking-slots";
import { groupSlotsByDay } from "./slot-helpers";
import type { SlotWindow } from "./slot-helpers";

type BookingSlotPickerProps = {
  state: SlotsState;
  window: SlotWindow;
  timezone: string;
  selected: string | null;
  onSelect: (startAt: string) => void;
  onPage: (delta: -1 | 1) => void;
};

/** Free start times grouped by day, with earlier/later paging. Only start times: no capacity or customer data. */
export function BookingSlotPicker({
  state,
  window,
  timezone,
  selected,
  onSelect,
  onPage,
}: BookingSlotPickerProps) {
  const { t } = useTranslation("workshop");

  if (state.status === "idle") {
    return (
      <p className="text-sm text-muted-foreground">
        {t("publicBooking.pickTypeFirst")}
      </p>
    );
  }
  if (state.status === "loading") {
    return (
      <p
        className="flex items-center gap-2 text-sm text-muted-foreground"
        role="status"
      >
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("publicBooking.slotsLoading")}
      </p>
    );
  }
  if (state.status !== "ready") {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("publicBooking.slotsFailed")}
      </p>
    );
  }

  const days = groupSlotsByDay(state.slots, timezone);
  return (
    <div className="space-y-3" data-testid="booking-slots">
      {days.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("publicBooking.noSlots")}
        </p>
      )}
      {days.map((day) => (
        <div key={day.key} className="space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {day.label}
          </h3>
          <div
            role="group"
            aria-label={t("publicBooking.slotsAria", { day: day.label })}
            className="flex flex-wrap gap-2"
          >
            {day.slots.map((slot) => (
              <button
                key={slot.startAt}
                type="button"
                aria-pressed={selected === slot.startAt}
                onClick={() => onSelect(slot.startAt)}
                className={cn(
                  "min-h-11 min-w-16 rounded-md border px-3 text-sm font-medium",
                  selected === slot.startAt
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-background text-foreground",
                )}
              >
                {slot.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex gap-2">
        <button
          type="button"
          className={buttonVariants({ variant: "outline" })}
          disabled={!window.hasPrevious}
          onClick={() => onPage(-1)}
        >
          {t("publicBooking.earlier")}
        </button>
        <button
          type="button"
          className={buttonVariants({ variant: "outline" })}
          disabled={!window.hasNext}
          onClick={() => onPage(1)}
        >
          {t("publicBooking.later")}
        </button>
      </div>
    </div>
  );
}
