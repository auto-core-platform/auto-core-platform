/**
 * AUT-1882: `vehicles.year` is NOT NULL, so a vehicle created from a booking
 * request without verified data stores 0 (with empty make/model) instead of an
 * invented value. Clients treat make/model empty or year 0 as "incomplete".
 */
export const UNKNOWN_VEHICLE_YEAR = 0;
