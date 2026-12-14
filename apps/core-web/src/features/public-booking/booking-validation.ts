export type ContactValues = {
  name: string;
  email: string;
  plate: string;
  phone: string;
  vehicleLabel: string;
  message: string;
};

export const EMPTY_CONTACT: ContactValues = {
  name: "",
  email: "",
  plate: "",
  phone: "",
  vehicleLabel: "",
  message: "",
};

export type ValidationKey =
  "type" | "slot" | "name" | "email" | "plate" | "code";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** First missing or malformed field of the booking form, or null when it can be submitted. */
export function firstFormIssue(
  typeId: string | null,
  slotStart: string | null,
  contact: ContactValues,
): ValidationKey | null {
  if (!typeId) return "type";
  if (!slotStart) return "slot";
  if (!contact.name.trim()) return "name";
  if (!EMAIL_SHAPE.test(contact.email.trim())) return "email";
  if (!contact.plate.trim()) return "plate";
  return null;
}

export function isValidCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}
