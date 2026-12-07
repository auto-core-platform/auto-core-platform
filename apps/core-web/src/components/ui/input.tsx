import * as React from "react"

import { cn } from "@/lib/utils"
import { resolveNumberInputMode } from "@/lib/number-input-mode"

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, step, inputMode, ...props }, ref) => {
    const resolvedInputMode = resolveNumberInputMode(type, step, inputMode)

    return (
      <input
        type={type}
        step={step}
        inputMode={resolvedInputMode}
        className={cn(
          // 44px touch target below sm and on every coarse pointer (AUT-1262), with text-base so iOS does not zoom on focus. `max-sm:min-h-0` only narrows a mouse-driven narrow window; on any coarse pointer the floor wins, so there is no touch opt-out.
          "flex h-9 max-sm:min-h-11 pointer-coarse:min-h-11 pointer-coarse:text-base w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
