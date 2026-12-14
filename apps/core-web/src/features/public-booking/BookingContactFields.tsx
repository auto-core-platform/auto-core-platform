import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ContactValues } from "./booking-validation";
import { Textarea } from "@/components/ui/textarea";

type BookingContactFieldsProps = {
  values: ContactValues;
  onChange: (next: ContactValues) => void;
};

type FieldSpec = {
  key: keyof ContactValues;
  labelKey: "name" | "email" | "plate" | "phone" | "vehicle";
  type?: string;
  autoComplete: string;
  inputMode?: "email" | "tel";
};

const FIELDS: FieldSpec[] = [
  { key: "name", labelKey: "name", autoComplete: "name" },
  {
    key: "email",
    labelKey: "email",
    type: "email",
    autoComplete: "email",
    inputMode: "email",
  },
  { key: "plate", labelKey: "plate", autoComplete: "off" },
  {
    key: "phone",
    labelKey: "phone",
    type: "tel",
    autoComplete: "tel",
    inputMode: "tel",
  },
  { key: "vehicleLabel", labelKey: "vehicle", autoComplete: "off" },
];

const MAX_LENGTH: Record<keyof ContactValues, number> = {
  name: 120,
  email: 254,
  plate: 20,
  phone: 40,
  vehicleLabel: 120,
  message: 500,
};

/** The only fields the ADR allows (§9.4): name, email, plate, and optional phone, vehicle and message. */
export function BookingContactFields({
  values,
  onChange,
}: BookingContactFieldsProps) {
  const { t } = useTranslation("workshop");
  const set = (key: keyof ContactValues, value: string) =>
    onChange({ ...values, [key]: value });
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {FIELDS.map((field) => (
        <div key={field.key} className="space-y-1">
          <Label htmlFor={`booking-${field.key}`}>
            {t(`publicBooking.fields.${field.labelKey}`)}
          </Label>
          <Input
            id={`booking-${field.key}`}
            type={field.type ?? "text"}
            inputMode={field.inputMode}
            autoComplete={field.autoComplete}
            maxLength={MAX_LENGTH[field.key]}
            value={values[field.key]}
            onChange={(event) => set(field.key, event.target.value)}
          />
        </div>
      ))}
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="booking-message">
          {t("publicBooking.fields.message")}
        </Label>
        <Textarea
          id="booking-message"
          rows={3}
          maxLength={MAX_LENGTH.message}
          value={values.message}
          onChange={(event) => set("message", event.target.value)}
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
        />
      </div>
    </div>
  );
}
