import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { PublicBookingProfile } from "@/api/public-online-booking";

type BookingTypePickerProps = {
  types: PublicBookingProfile["appointmentTypes"];
  value: string | null;
  onChange: (typeId: string) => void;
};

/** One radio per bookable type; every row is a 44px target. */
export function BookingTypePicker({
  types,
  value,
  onChange,
}: BookingTypePickerProps) {
  const { t } = useTranslation("workshop");
  return (
    <div
      role="radiogroup"
      aria-label={t("publicBooking.typeGroup")}
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
    >
      {types.map((type) => (
        <label
          key={type.id}
          className={cn(
            "flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm",
            value === type.id
              ? "border-primary ring-1 ring-primary"
              : "border-input",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <input
              type="radio"
              name="appointment-type"
              className="h-4 w-4 shrink-0"
              checked={value === type.id}
              onChange={() => onChange(type.id)}
            />
            <span className="break-words font-medium">{type.name}</span>
          </span>
          <span className="shrink-0 text-muted-foreground">
            {t("publicBooking.duration", { minutes: type.durationMinutes })}
          </span>
        </label>
      ))}
    </div>
  );
}
