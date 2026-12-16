/** Inline error under a field (German via i18n), linked to the control by `aria-describedby` (`fieldInvalidProps`). */
function FieldError({ id, message }: { id?: string; message?: string | null }) {
    if (!message) return null
    return (
        <p id={id} role="alert" data-testid="field-error" className="text-sm text-destructive">
            {message}
        </p>
    )
}

/** `aria-invalid` + `aria-describedby` for a control whose inline error is shown. Empty while valid. */
function fieldInvalidProps(errorId: string, message?: string | null) {
    return message ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {}
}

/** Marker props for a required control: native `required` is replaced by `aria-required` (forms use `noValidate`). */
const REQUIRED_CONTROL_PROPS = { 'aria-required': true as const }

export { FieldError, fieldInvalidProps, REQUIRED_CONTROL_PROPS }
