import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { BoardCompletedOrder } from "@/api/workshop";
import de from "../../../../../locales/de/workshop.json";
import en from "../../../../../locales/en/workshop.json";
import { WorkshopBoardCompletedSection } from "./WorkshopBoardCompletedSection";

describe("WorkshopBoardCompletedSection", () => {
  it("names a written-off invoice instead of an open one (AUT-4237)", () => {
    const order: BoardCompletedOrder = {
      id: "wo-1",
      orderNumber: "WO-2026-0005",
      completedAt: new Date().toISOString(),
      status: "INVOICED",
      invoiceState: "WRITTEN_OFF",
      customer: null,
      informedAt: null,
      vehicle: {
        id: "v-1",
        make: "Skoda",
        model: "Fabia",
        year: 2019,
        plate: "MD-100AB",
      },
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <WorkshopBoardCompletedSection orders={[order]} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(
      screen.getByTestId("board-completed-invoice-wo-1"),
    ).toHaveTextContent(de.board.completed.invoice.WRITTEN_OFF);
    expect(en.board.completed.invoice.WRITTEN_OFF).toBe("Written off");
  });
});
