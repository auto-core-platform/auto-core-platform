/** Form value of "enthaltene NoVA": '' means none. */
export const containedNovaToPayload = (form: { contained_nova_amount: string }) =>
  // 0 means "no NoVA in the price"; the API takes positive amounts only.
  Number(form.contained_nova_amount) > 0 ? { contained_nova_amount: Number(form.contained_nova_amount) } : {}

export const containedNovaFromExisting = (existing: { contained_nova_amount?: string | number | null }) => ({
  contained_nova_amount: String(existing.contained_nova_amount ?? ''),
})

/**
 * The amount of an update. An unchanged one is left out, so a draft whose field is hidden (German active
 * site) can still be saved. `lastSaved` is the serialized payload that is stored.
 */
export function containedNovaPatch(amount: number | null | undefined, lastSaved: string | null) {
  const stored = (JSON.parse(lastSaved ?? 'null') as { contained_nova_amount?: number } | null)?.contained_nova_amount
  return amount != null && amount === stored ? {} : { contained_nova_amount: amount ?? null }
}
