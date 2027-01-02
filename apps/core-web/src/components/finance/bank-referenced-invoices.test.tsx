import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { BankReferencedInvoice } from "@/api/useBankReconciliation";
import de from "../../../../../locales/de/finance.json";
import en from "../../../../../locales/en/finance.json";
import { ReferencedInvoicesNotice } from "./bank-referenced-invoices";

describe("ReferencedInvoicesNotice", () => {
  it("asks to record a transfer for a written-off invoice and suggests no refund (AUT-4237)", () => {
    const invoice: BankReferencedInvoice = {
      invoiceId: "i1",
      invoiceNumber: "RE-2026-0009",
      reason: "WRITTEN_OFF",
      creditNoteNumbers: [],
    };
    render(
      <MemoryRouter>
        <ReferencedInvoicesNotice invoices={[invoice]} />
      </MemoryRouter>,
    );
    const { referenced } = de.bankReconciliation;
    expect(screen.getByRole("status")).toHaveTextContent(
      referenced.reasons.WRITTEN_OFF.replace("{{number}}", "RE-2026-0009"),
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(
      referenced.refundHint,
    );
    expect(en.bankReconciliation.referenced.reasons.WRITTEN_OFF).toContain(
      "written off",
    );
  });
});
