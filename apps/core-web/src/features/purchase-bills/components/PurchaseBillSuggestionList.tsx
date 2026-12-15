import { useTranslation } from "react-i18next";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn, formatCurrency } from "@/lib/utils";
import { purchaseCostOf } from "../bill-utils";
import { FREE_TEXT_OPTION } from "../hooks/useSuggestionKeyboard";
import type { PurchaseBillFormModel } from "../form-model";

function FreeTextOffer({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation("finance");
  const text = form.freeTextCandidate;
  if (!text) return null;
  return (
    <>
      <div className="px-2 py-1.5 text-xs text-muted-foreground">
        {t("purchaseBills.form.noMatchingItems")}
      </div>
      <CommandGroup>
        <CommandItem
          value={FREE_TEXT_OPTION}
          className="max-sm:min-h-11"
          onSelect={() => form.addFreeTextLine(text)}
        >
          {t("purchaseBills.form.addFreeLine", { text })}
        </CommandItem>
      </CommandGroup>
    </>
  );
}

function PartsGroup({
  form,
  items,
  heading,
  onStaged,
}: {
  form: PurchaseBillFormModel;
  items: PurchaseBillFormModel["filteredInventory"];
  heading: string;
  onStaged: () => void;
}) {
  const { t } = useTranslation("finance");
  if (items.length === 0) return null;
  return (
    <CommandGroup heading={heading}>
      {items.map((item) => (
        <CommandItem
          className="max-sm:min-h-11"
          key={item.id}
          value={item.id}
          onSelect={() => {
            form.stagePart(item);
            onStaged();
          }}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium">{item.sku}</div>
              <div className="truncate text-xs text-muted-foreground">
                {item.name}
              </div>
            </div>
            <div className="shrink-0 text-right text-xs text-muted-foreground">
              <div>
                {purchaseCostOf(item) > 0
                  ? t("purchaseBills.form.suggestionCost", {
                      amount: formatCurrency(purchaseCostOf(item)),
                    })
                  : t("purchaseBills.form.suggestionCostUnknown")}
              </div>
              <div>{t("shared.stock", { count: item.quantity_available })}</div>
            </div>
          </div>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

/** Article suggestions of the quick entry; opens upward on phones so the fixed bottom nav never covers it. */
export function PurchaseBillSuggestionList({
  form,
  onStaged,
  active,
  onActiveChange,
}: {
  form: PurchaseBillFormModel;
  onStaged: () => void;
  active: string;
  onActiveChange: (value: string) => void;
}) {
  const { t } = useTranslation("finance");
  // Without article matches the list stays in the flow (pushes the quick cost buttons down instead of covering them).
  const noMatches =
    form.filteredInventory.length === 0 && form.otherInventory.length === 0;
  return (
    <div
      className={cn(
        "absolute left-0 right-0 top-full z-[5] mt-1 rounded-md border bg-popover shadow-md max-sm:bottom-full max-sm:top-auto max-sm:mb-1 max-sm:mt-0",
        noMatches && "sm:static",
      )}
    >
      <Command
        shouldFilter={false}
        value={active}
        onValueChange={onActiveChange}
      >
        <CommandList className="max-h-64">
          <FreeTextOffer form={form} />
          <PartsGroup
            form={form}
            items={form.filteredInventory}
            heading={t("purchaseBills.form.vendorBrandGroup")}
            onStaged={onStaged}
          />
          <PartsGroup
            form={form}
            items={form.otherInventory}
            heading={t("purchaseBills.form.otherPartsGroup")}
            onStaged={onStaged}
          />
        </CommandList>
      </Command>
    </div>
  );
}
