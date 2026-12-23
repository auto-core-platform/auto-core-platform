import { useMemo, useState } from 'react'

/** Which of a page's date fields hold a text that cannot be saved, for pages without a `<form>` around them. */
export function useInvalidDateFields<TField extends string>(fields: readonly TField[]) {
  const [invalid, setInvalid] = useState<Partial<Record<TField, boolean>>>({})
  // The field names are fixed per page; the callbacks must keep their identity, because DateField reports from an effect.
  const [names] = useState(fields)
  const report = useMemo(
    () =>
      Object.fromEntries(
        names.map((field) => [
          field,
          (isInvalid: boolean) =>
            setInvalid((current) => (Boolean(current[field]) === isInvalid ? current : { ...current, [field]: isInvalid })),
        ]),
      ) as Record<TField, (isInvalid: boolean) => void>,
    [names],
  )
  return { invalid, report, hasInvalid: Object.values(invalid).some(Boolean) }
}
