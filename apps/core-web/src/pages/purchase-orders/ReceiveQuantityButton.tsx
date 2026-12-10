import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

/** Dialog-local quantity shortcut (fill remainder); a form helper, not an entity action. */
export function ReceiveQuantityButton(props: ComponentProps<typeof Button>) {
  return <Button type="button" className="min-h-11" {...props} />;
}
