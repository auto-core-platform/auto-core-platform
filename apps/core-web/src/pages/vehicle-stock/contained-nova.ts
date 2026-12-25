/** Form value of "enthaltene NoVA": '' means none. */
export const containedNovaToPayload = (form: { contained_nova_amount: string }) =>
  form.contained_nova_amount ? { contained_nova_amount: Number(form.contained_nova_amount) } : {}

export const containedNovaFromExisting = (existing: { contained_nova_amount?: string | number | null }) => ({
  contained_nova_amount: String(existing.contained_nova_amount ?? ''),
})
