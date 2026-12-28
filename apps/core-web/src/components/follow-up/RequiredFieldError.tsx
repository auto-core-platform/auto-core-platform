/** Message at a required field; the field points to it with `aria-describedby`. */
export function RequiredFieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}
