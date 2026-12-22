import { useTheme } from "@/components/theme/useTheme"
import { Toaster as Sonner } from "sonner"
import {
    TOAST_STACK_OFFSET_DESKTOP,
    TOAST_STACK_OFFSET_MOBILE,
} from "./toast-stack-offset"

type ToasterProps = React.ComponentProps<typeof Sonner>

const Toaster = ({ ...props }: ToasterProps) => {
    const { theme = "system" } = useTheme()

    return (
        <Sonner
            theme={theme as ToasterProps["theme"]}
            className="toaster group"
            // Sonner switches to its mobile offset at 600px, the bar shows up to 767px, so both reserve its height.
            offset={{ bottom: TOAST_STACK_OFFSET_DESKTOP }}
            mobileOffset={{ bottom: TOAST_STACK_OFFSET_MOBILE }}
            toastOptions={{
                classNames: {
                    toast:
                        "group toast motion-reduce:!transition-none motion-reduce:!animate-none group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
                    description: "group-[.toast]:text-muted-foreground",
                    // Sonner draws a 20px "×"; on phones the invisible area around it makes the 44px touch target.
                    closeButton:
                        "max-sm:after:absolute max-sm:after:content-[''] max-sm:after:-top-2.5 max-sm:after:-left-2.5 max-sm:after:-right-4 max-sm:after:-bottom-4",
                    actionButton:
                        "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground max-sm:min-h-11 max-sm:min-w-11 max-sm:px-3",
                    cancelButton:
                        "group-[.toast]:bg-background group-[.toast]:text-foreground group-[.toast]:border group-[.toast]:border-border max-sm:min-h-11 max-sm:min-w-11 max-sm:px-3",
                },
            }}
            {...props}
        />
    )
}

export { Toaster }
