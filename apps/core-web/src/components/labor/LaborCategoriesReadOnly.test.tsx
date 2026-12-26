import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import deSettings from "../../../../../locales/de/settings.json";
import { LaborCategoriesReadOnly } from "./LaborCategoriesReadOnly";

const state = vi.hoisted(() => ({ data: undefined as unknown, isLoading: false }));

vi.mock("@/api/labor", () => ({
  useLaborCategories: () => ({ data: state.data, isLoading: state.isLoading }),
}));

describe("LaborCategoriesReadOnly", () => {
  it("WHEN categories exist THEN names, rates and children show without edit or add controls", () => {
    state.isLoading = false;
    state.data = {
      data: [
        {
          id: "c1",
          name: "Engine",
          default_hourly_rate: 90,
          is_active: true,
          children: [{ id: "c2", name: "Brakes", default_hourly_rate: null, is_active: false, children: [] }],
        },
      ],
    };
    render(<LaborCategoriesReadOnly />);
    const list = screen.getByTestId("labor-categories-read-only");
    expect(list).toHaveTextContent("Engine");
    expect(list).toHaveTextContent("Brakes");
    expect(list).toHaveTextContent(deSettings.labor.categories.notSet);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(deSettings.labor.categories.addDialog.title)).not.toBeInTheDocument();
  });

  it("WHEN there are no categories THEN the empty text shows", () => {
    state.isLoading = false;
    state.data = { data: [] };
    render(<LaborCategoriesReadOnly />);
    expect(screen.getByText(deSettings.labor.categories.emptyReadOnly)).toBeInTheDocument();
  });
});
