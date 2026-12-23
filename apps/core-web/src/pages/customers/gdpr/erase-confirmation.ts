const normalise = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()

/** The typed name confirms the erasure; case and extra spaces do not matter. */
export function matchesCustomerName(typed: string, name: string): boolean {
  return normalise(name) !== '' && normalise(typed) === normalise(name)
}
