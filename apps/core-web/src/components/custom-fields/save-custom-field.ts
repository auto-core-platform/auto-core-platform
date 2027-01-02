import type { QueryClient, QueryKey } from '@tanstack/react-query'

type WithCustomFields = { custom_fields?: Record<string, unknown> | null }

/**
 * AUT-4283: the sent value is shown at once, so a second edit does not compare against the old one and
 * conflict with itself. A refused save takes it back, so a retry is sent again; a newer edit's value stays.
 */
export function saveCustomFieldValue<TRecord extends WithCustomFields>({
  client,
  queryKey,
  key,
  value,
  send,
}: {
  client: QueryClient
  queryKey: QueryKey
  key: string
  value: string | number | boolean | null
  send: () => Promise<unknown>
}) {
  void client.cancelQueries({ queryKey, exact: true })
  const read = () => client.getQueryData<TRecord>(queryKey)?.custom_fields?.[key] ?? null
  const show = (shown: unknown) =>
    client.setQueryData<TRecord>(queryKey, (cached) =>
      cached && { ...cached, custom_fields: { ...cached.custom_fields, [key]: shown } },
    )
  const previous = read()
  show(value)
  return send().catch((error: unknown) => {
    if (read() === value) show(previous)
    void client.invalidateQueries({ queryKey, exact: true })
    throw error
  })
}
