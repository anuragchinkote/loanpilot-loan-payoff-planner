import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MobileSavingsBar } from "./MobileSavingsBar";

describe("MobileSavingsBar", () => {
  it("shows compact interest and duration values", () => {
    render(
      <MobileSavingsBar
        comparison={{ interest_saved: "1420000", months_saved: 76, payment_difference: "80000" }}
      />,
    );

    const bar = screen.getByRole("group", { name: "Savings summary" });
    expect(bar).toHaveTextContent("Interest saved");
    expect(bar).toHaveTextContent("₹14.2L");
    expect(bar).toHaveTextContent("Time saved");
    expect(bar).toHaveTextContent("6y 4m");
    expect(bar).toHaveAttribute("aria-label", "Savings summary");
  });

  it("shows neutral placeholders when the comparison is unavailable", () => {
    render(
      <MobileSavingsBar
        comparison={{ interest_saved: "n/a", months_saved: Number.NaN, payment_difference: "0" }}
      />,
    );

    const bar = screen.getByRole("group", { name: "Savings summary" });
    expect(bar).toHaveTextContent("—");
  });
});
