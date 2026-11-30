import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import Calculator from "./Calculator";
import type { LoanPlanRequest, LoanPlanResponse, ScheduleRow } from "../types/loan";

function makeSchedule(months: number): ScheduleRow[] {
  return Array.from({ length: months }, (_, index) => ({
    month: index + 1,
    opening_balance: "600000",
    payment: "8000",
    interest: "4000.00",
    principal: "4000.00",
    lump_sum: "0",
    closing_balance: index === months - 1 ? "0.00" : "500000",
  }));
}

function makeResult(interestSaved: string, monthsSaved: number): LoanPlanResponse {
  const baseline = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: "200000",
    number_of_months: 89,
    schedule: makeSchedule(89),
  };
  return {
    baseline,
    strategy: {
      monthly_payment: "10000",
      total_payment: "632000",
      total_interest: "150000",
      number_of_months: 75,
      schedule: makeSchedule(75),
    },
    comparison: { interest_saved: interestSaved, months_saved: monthsSaved, payment_difference: "80000" },
    standard_monthly_instalment: "6607.54",
  };
}

function installFetchMock() {
  let calls = 0;
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    // The first call is the default plan; later calls are live slider updates.
    void (JSON.parse(String((init as RequestInit).body)) as LoanPlanRequest);
    const result =
      calls === 1 ? makeResult("1420000", 76) : makeResult("1000000", 60);
    return { ok: true, status: 200, json: async () => result } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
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

const mobileBar = () => screen.getByRole("group", { name: "Savings summary" });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = vi.fn();
});

describe("Calculator mobile savings summary", () => {
  it("appears with the revealed plan and stays hidden beforehand", async () => {
    installFetchMock();
    render(<Calculator />);

    expect(screen.queryByRole("group", { name: "Savings summary" })).toBeNull();

    fillLoanDetails();
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await screen.findByText("Potential interest saved");

    expect(mobileBar()).toHaveTextContent("₹14.2L");
    expect(mobileBar()).toHaveTextContent("6y 4m");
  });

  it("updates in place as the extra-payment slider changes", async () => {
    installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await screen.findByText("Potential interest saved");
    expect(mobileBar()).toHaveTextContent("₹14.2L");

    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "9000" },
    });

    await waitFor(() => expect(mobileBar()).toHaveTextContent("₹10L"));
    expect(mobileBar()).toHaveTextContent("5y");
  });
});
