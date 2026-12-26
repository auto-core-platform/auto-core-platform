import deSettings from "../../../../../locales/de/settings.json";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MarginRulePreview } from "@/api/types";
import * as marginRulesApi from "@/api/margin-rules";
import { MarginRulePreviewCard } from "./MarginRulePreviewCard";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/api/margin-rules", () => ({ usePreviewMarginRule: vi.fn() }));

const copy = deSettings.marginRules.preview;
const mutate = vi.fn();

function mockPreview(data?: MarginRulePreview) {
  (
    marginRulesApi.usePreviewMarginRule as ReturnType<typeof vi.fn>
  ).mockReturnValue({
    mutate,
    isPending: false,
    data,
  });
}

function renderCard() {
  return render(
    <MarginRulePreviewCard
      brands={[{ id: 1, name: "Bosch" }]}
      revenueGroups={[]}
    />,
  );
}

describe("MarginRulePreviewCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPreview();
  });
  afterEach(cleanup);

  it("reads thousand dots in cost and RRP (AUT-3494)", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText(copy.cost), {
      target: { value: "1.200" },
    });
    fireEvent.change(screen.getByLabelText(copy.rrp), {
      target: { value: "1.200,50" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    expect(mutate).toHaveBeenCalledWith(
      { cost: 1200, rrp: 1200.5 },
      expect.any(Object),
    );
  });

  it("drops the empty-cost message once the cost is edited", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    fireEvent.change(screen.getByLabelText(copy.cost), {
      target: { value: "abc" },
    });
    expect(screen.queryByText(copy.costInvalid)).not.toBeInTheDocument();
  });

  it("keeps the empty-cost message when the field is only left", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    fireEvent.blur(screen.getByLabelText(copy.cost));
    expect(screen.getByText(copy.costInvalid)).toBeInTheDocument();
  });

  it("flags an unreadable RRP instead of dropping it", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText(copy.cost), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText(copy.rrp), {
      target: { value: "abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    expect(screen.getByLabelText(copy.rrp)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(mutate).not.toHaveBeenCalled();
  });

  it("sends the sample cost to the server", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText(copy.cost), {
      target: { value: "12,35" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    expect(mutate).toHaveBeenCalledWith({ cost: 12.35 }, expect.any(Object));
  });

  it("rejects an empty cost without calling the server", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    expect(screen.getByText(copy.costInvalid)).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("shows rule, calculation and rounded retail price", () => {
    mockPreview({
      matched: true,
      cost: 12.35,
      rule_id: "r1",
      rule_name: "Kleinteile",
      basis: "COST",
      markup_percent: 60,
      raw_price: 19.76,
      raw_price_gross: 23.71,
      tax_rate: 20,
      rounding: "ROUND_90",
      retail_price: 19.92,
      retail_price_gross: 23.9,
    });
    renderCard();
    const result = screen.getByRole("status");
    expect(result).toHaveTextContent("Kleinteile");
    expect(result).toHaveTextContent("1,60");
    expect(result).toHaveTextContent("12,35");
    expect(result).toHaveTextContent("19,76");
    expect(result).toHaveTextContent("23,71");
    expect(result).toHaveTextContent("20 % USt");
    expect(result).toHaveTextContent("€ 23,90 brutto · VK € 19,92 netto");
  });

  it("shows the UVP calculation with gross and net price (AUT-3495)", () => {
    mockPreview({
      matched: true,
      cost: 10,
      rule_id: "r2",
      rule_name: "UVP",
      basis: "RRP",
      markup_percent: null,
      raw_price: 20.75,
      raw_price_gross: 24.9,
      tax_rate: 20,
      rounding: "NONE",
      retail_price: 20.75,
      retail_price_gross: 24.9,
    });
    renderCard();
    const result = screen.getByRole("status");
    expect(result).toHaveTextContent("UVP € 24,90 brutto");
    expect(result).toHaveTextContent("VK € 20,75 netto");
  });

  it("shows the empty state when no rule applies", () => {
    mockPreview({
      matched: false,
      cost: 99,
      rule_id: null,
      rule_name: null,
      basis: null,
      markup_percent: null,
      raw_price: null,
      raw_price_gross: null,
      tax_rate: 20,
      rounding: null,
      retail_price: null,
      retail_price_gross: null,
    });
    renderCard();
    expect(screen.getByRole("status")).toHaveTextContent(copy.resultNoRule);
  });
});
