import * as React from "react"

import { CardPlaceContext, cn, type CardPlace } from "@/lib/utils"

type CardPart = "card" | "header" | "title" | "content" | "footer"

/** The place wins over the classes of the caller, so a card looks the same as its neighbours. */
const PLACE: Record<CardPlace, Record<CardPart, string>> = {
  page: { card: "", header: "", title: "", content: "", footer: "" },
  main: {
    card: "shadow-xs",
    header: "flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 space-y-0 px-4 pt-3 pb-2",
    title: "text-base leading-6",
    content: "px-4 pb-4",
    footer: "px-4 pb-4",
  },
  side: {
    card: "rounded-none border-0 bg-transparent shadow-none",
    header: "min-h-11 flex-row flex-nowrap items-center justify-between gap-2 space-y-0 px-4 py-1",
    title: "text-sm leading-5 font-semibold",
    // Without a title line the content is the line.
    content: "px-4 pt-0 pb-3 text-sm first:py-1",
    footer: "px-4 pt-0 pb-3",
  },
}

const usePlaceClass = (part: CardPart) => PLACE[React.useContext(CardPlaceContext)][part]

const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "rounded-xl border bg-card text-card-foreground shadow-sm",
      className,
      usePlaceClass("card")
    )}
    {...props}
  />
))
Card.displayName = "Card"

const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-1.5 p-6", className, usePlaceClass("header"))}
    {...props}
  />
))
CardHeader.displayName = "CardHeader"

type CardTitleLevel = "h1" | "h2" | "h3" | "h4" | "h5" | "h6"

interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  /**
   * Heading level. Defaults to h2, the level for a card directly under the page h1.
   * Pass a deeper level when the card sits under another section heading, e.g. `as="h3"`.
   */
  as?: CardTitleLevel
}

const CardTitle = React.forwardRef<HTMLHeadingElement, CardTitleProps>(
  ({ as: Heading = "h2", className, children, ...props }, ref) => (
    <Heading
      ref={ref}
      className={cn(
        "text-2xl font-semibold leading-none tracking-tight",
        className,
        usePlaceClass("title")
      )}
      {...props}
    >
      {children}
    </Heading>
  )
)
CardTitle.displayName = "CardTitle"

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
CardDescription.displayName = "CardDescription"

const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    /** Content up to the edge of the card, e.g. a table. */
    flush?: boolean
  }
>(({ className, flush = false, ...props }, ref) => {
  const place = usePlaceClass("content")
  return <div ref={ref} className={cn("p-6 pt-0", className, flush ? "p-0" : place)} {...props} />
})
CardContent.displayName = "CardContent"

const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center p-6 pt-0", className, usePlaceClass("footer"))}
    {...props}
  />
))
CardFooter.displayName = "CardFooter"

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent }
