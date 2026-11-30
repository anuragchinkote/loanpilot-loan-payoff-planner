import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrepaymentWorkedExamples from "./PrepaymentWorkedExamples";

function renderPage() {
  return render(
    <MemoryRouter>
      <PrepaymentWorkedExamples />
    </MemoryRouter>,
  );
}

describe("PrepaymentWorkedExamples", () => {
  it("sets SEO metadata for the page", () => {
    renderPage();

    expect(document.title).toContain("Worked Loan Prepayment Examples");
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toContain(
      "₹50 lakh",
    );
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toMatch(
      /^https?:\/\//,
    );
  });

  it("shows the shared loan setup and accessible comparison tables", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Worked Loan Prepayment Examples" }),
    ).toBeInTheDocument();

    const setup = screen.getByRole("region", {
      name: "Shared loan setup for every example",
    });
    expect(within(setup).getByText(/₹50,00,000/)).toBeInTheDocument();
    expect(within(setup).getByText("8.5%")).toBeInTheDocument();
    expect(within(setup).getByText("240 months (20 years)")).toBeInTheDocument();
    expect(within(setup).getByText("₹43,392/mo")).toBeInTheDocument();
    expect(within(setup).getByText(/Fixed-rate monthly calculation/)).toBeInTheDocument();
    expect(screen.getByText(/not the exact mathematical EMI/)).toBeInTheDocument();
    expect(screen.getByText(/₹43,391\.16/)).toBeInTheDocument();

    const extra = screen.getByRole("region", {
      name: "Current loan versus paying ₹5,000 extra each month",
    });
    expect(within(extra).getByRole("table", { name: /₹5,000 extra/i })).toBeInTheDocument();
    expect(within(extra).getByText("₹40,24,461.23")).toBeInTheDocument();
    expect(within(extra).getByText("15 years 7 months")).toBeInTheDocument();
  });

  it("documents lump-sum timing, target payoff and combined strategies", () => {
    renderPage();
    const body = document.body.textContent ?? "";

    const timing = screen.getByRole("region", {
      name: "Interest saved by a ₹5 lakh lump sum at month 24, 60 or 180",
    });
    expect(within(timing).getByText("₹14,57,163.09")).toBeInTheDocument();
    expect(within(timing).getByText("₹2,22,126.24")).toBeInTheDocument();

    const target = screen.getByRole("region", {
      name: "Current loan versus a 180-month payoff target",
    });
    expect(within(target).getByText("₹49,236.98/mo")).toBeInTheDocument();

    expect(body).toContain("₹17,93,589.25");
    expect(body).toContain("before prepayment charges");
    expect(body).toContain("not financial advice");
    expect(screen.getAllByRole("link", { name: /assumptions/i }).length).toBeGreaterThan(0);
  });

  it("repeats the gross-savings note and calculator action after every example", () => {
    renderPage();

    expect(
      screen.getAllByText("Interest saved is gross, before any prepayment charge."),
    ).toHaveLength(5);
    expect(
      screen.getAllByRole("link", {
        name: "Try this scenario with your own loan details.",
      }),
    ).toHaveLength(5);
  });
});
