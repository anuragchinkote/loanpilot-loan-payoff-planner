import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Calculator from "./Calculator";
import type { LoanPlanRequest, LoanPlanResponse, ScheduleRow } from "../types/loan";

function makeSchedule(months: number, payment: string): ScheduleRow[] {
  return Array.from({ length: months }, (_, index) => ({
    month: index + 1,
    opening_balance: "800000",
    payment,
    interest: "4000.00",
    principal: "4000.00",
    lump_sum: "0",
    closing_balance: index === months - 1 ? "0.00" : "500000",
  }));
}

function makeResult(): LoanPlanResponse {
  const baseline = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: "200000",
    number_of_months: 89,
    schedule: makeSchedule(89, "8000"),
  };
  return {
    baseline,
    strategy: {
      monthly_payment: "9234",
      total_payment: "632000",
      total_interest: "150000",
      number_of_months: 75,
      schedule: makeSchedule(75, "9234"),
    },
    comparison: { interest_saved: "50000", months_saved: 14, payment_difference: "9234" },
    standard_monthly_instalment: "6607.54",
  };
}

const fillLoanDetails = () => {
  fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
    target: { value: "600000" },
  });
  fireEvent.change(screen.getByLabelText("Annual interest rate"), {
    target: { value: "8.5" },
  });
  fireEvent.change(screen.getByLabelText("Tenure"), {
    target: { value: "180" },
  });
  fireEvent.change(screen.getByLabelText("Current required monthly instalment"), {
    target: { value: "8000" },
  });
};

const exactInput = () => screen.getByLabelText("Exact extra monthly payment");
const slider = () => screen.getByLabelText("Extra monthly payment");
const bodyOf = (fetchMock: ReturnType<typeof vi.fn>, index: number): LoanPlanRequest =>
  JSON.parse(String(fetchMock.mock.calls[index][1]?.body)) as LoanPlanRequest;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = vi.fn();
});

describe("Calculator exact monthly extra payment", () => {
  it("calculates with the exact entered amount, not a slider-step value", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => makeResult() }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("Your Current Plan")).toBeInTheDocument();
    // The first Calculate already submits the ₹5,000 example and reveals the comparison.
    expect(bodyOf(fetchMock, 0).strategy?.extra_monthly_payment).toBe("5000");

    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    fireEvent.change(exactInput(), { target: { value: "1234" } });
    expect(exactInput()).toHaveValue("1,234");
    expect(slider()).toHaveValue("1234");

    // A revealed strategy recalculates live instead of needing "Compare this plan".
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(bodyOf(fetchMock, 1).strategy?.extra_monthly_payment).toBe("1234");
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();
    expect(document.getElementById("update-badge")).toHaveTextContent("Updated with ₹1,234/mo extra");
  });

  it("preserves and recalculates the exact amount after switching strategy modes", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => makeResult() }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("Your Current Plan")).toBeInTheDocument();
    expect(bodyOf(fetchMock, 0).strategy?.extra_monthly_payment).toBe("5000");

    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    fireEvent.change(exactInput(), { target: { value: "1234" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(bodyOf(fetchMock, 1).strategy?.extra_monthly_payment).toBe("1234");
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();

    // Switching modes clears the reveal, so the exact value must survive a fresh compare.
    fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
    expect(screen.queryByLabelText("Exact extra monthly payment")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /compare this plan/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    expect(exactInput()).toHaveValue("1,234");
    expect(slider()).toHaveValue("1234");

    fireEvent.click(screen.getByRole("button", { name: /compare this plan/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(bodyOf(fetchMock, 2).strategy?.extra_monthly_payment).toBe("1234");
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();
  });

  it("does not submit an empty or invalid draft as a financial scenario", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => makeResult() }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("Your Current Plan")).toBeInTheDocument();
    expect(bodyOf(fetchMock, 0).strategy?.extra_monthly_payment).toBe("5000");

    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    fireEvent.change(exactInput(), { target: { value: "-500" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter ₹0 or more.");
    // An invalid draft never commits, so it cannot trigger a live calculation.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(exactInput(), { target: { value: "1234" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(bodyOf(fetchMock, 1).strategy?.extra_monthly_payment).toBe("1234");
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();

    fireEvent.change(exactInput(), { target: { value: "" } });
    expect(exactInput()).toHaveValue("");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fireEvent.blur(exactInput());
    expect(exactInput()).toHaveValue("1,234");
    expect(bodyOf(fetchMock, 1).strategy?.extra_monthly_payment).toBe("1234");
  });
});
