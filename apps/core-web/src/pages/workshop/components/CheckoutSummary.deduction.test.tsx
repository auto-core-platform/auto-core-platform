import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerGermanUiForTests } from "@/test/german-ui";
import {
  CheckoutSummary,
  type CheckoutActionBindingProps,
  type CheckoutSummaryProps,
} from "./CheckoutSummary";

registerGermanUiForTests();

afterEach(cleanup);

const row = (rowKey: string, unitPrice: number) => ({
  rowKey,
  taskId: "t",
  lineItem: {
    id: rowKey,
    type: "FEE",
    itemNo: rowKey,
    description: rowKey,
    qty: 1,
    unitPrice,
  },
  discount: { type: null, value: "" },
  baseAmount: unitPrice,
  discountAmount: 0,
  lineNet: unitPrice,
  lineTaxRate: 19,
  taxAmount: 0,
});

function renderCheckout(lines: ReturnType<typeof row>[]) {
  const props = {
    isLocked: false,
    groupedCheckoutTasks: [
      { task: { id: "t", title: "Service" }, lines, netTotal: 0 },
    ],
    expandedTaskGroups: { t: true },
    taskDiscountOverrides: {},
    totals: {
      subtotal: 0,
      discountTotal: 0,
      net: 0,
      tax: 0,
      gross: 0,
      shopSupplies: null,
    },
    actionBinding: {
      definitions: [],
      record: { id: "wo-1", status: "COMPLETED", invoice: null },
    },
  } as unknown as CheckoutSummaryProps & CheckoutActionBindingProps;
  render(
    <MemoryRouter>
      <CheckoutSummary {...props} onClose={vi.fn()} />
    </MemoryRouter>,
  );
}

const discountInputs = () =>
  screen.getAllByPlaceholderText("0") as HTMLInputElement[];

describe("checkout discount fields and a deduction (AUT-4378)", () => {
  it("WHEN a task has a normal line and a deduction THEN only the deduction row takes no discount", () => {
    renderCheckout([row("normal", 200), row("deduction", -20)]);
    expect(discountInputs().map((input) => input.disabled)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("WHEN a task has only a deduction THEN the task discount is off too", () => {
    renderCheckout([row("deduction", -20)]);
    expect(discountInputs().map((input) => input.disabled)).toEqual([
      true,
      true,
    ]);
  });
});
