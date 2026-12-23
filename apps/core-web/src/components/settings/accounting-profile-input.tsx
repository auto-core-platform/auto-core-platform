import * as React from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { ProfileFieldErrors } from './accounting-profile-field-validation'

/** An accounting profile input that explains its own error below the field (AUT-2896). */
export function ProfileInput({
  id,
  errors,
  className,
  ...props
}: React.ComponentProps<typeof Input> & { id: string; errors: ProfileFieldErrors }) {
  const error = errors[id]
  return (
    <>
      <Input
        {...props}
        id={id}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn(className, error && 'border-destructive')}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}
