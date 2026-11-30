import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Calculator from "./Calculator";
import type { LoanPlanRequest, LoanPlanResponse, ScheduleRow } from "../types/loan";

function makeSchedule(months: number, payment: string): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (let i = 1; i <= months; i += 1) {
    rows.push({
      month: i,
      opening_balance: "800000",
      payment,
      interest: "4000.00",
      principal: "4000.00",
      lump_sum: "0",
      closing_balance: i === months ? "0.00" : "500000",
    });
  }
  return rows;
}

function makeResult(plan?: "extra" | "lump" | "target"): LoanPlanResponse {
  const baseline = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: "200000",
    number_of_months: 89,
    schedule: makeSchedule(89, "8000"),
  };
  if (!plan) {
    return {
      baseline,
      strategy: baseline,
      comparison: { interest_saved: "0.00", months_saved: 0, payment_difference: "0.00" },
      standard_monthly_instalment: "6607.54",
    };
  }
  const strategy = {
    monthly_payment: plan === "lump" ? "8000" : "10000",
    total_payment: "632000",
    total_interest: "150000",
    number_of_months: 75,
    schedule: makeSchedule(75, plan === "lump" ? "8000" : "10000"),
  };
  return {
    baseline,
    strategy,
    comparison: { interest_saved: "50000", months_saved: 14, payment_difference: "80000" },
    standard_monthly_instalment: "6607.54",
  };
}

function installFetchMock() {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String((init as RequestInit).body)) as LoanPlanRequest;
    const requested =
      body.strategy !== null &&
      body.strategy !== undefined &&
      (Number(body.strategy.extra_monthly_payment) > 0 ||
        (body.strategy.lump_sum_events?.length ?? 0) > 0 ||
        body.strategy.target_months != null);
    const result = makeResult(requested ? "extra" : undefined);
    return { ok: true, status: 200, json: async () => result } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function installFailingFetchMock() {
  const fetchMock = vi.fn(
    async () =>
      ({ ok: false, status: 500, json: async () => ({ detail: "boom" }) }) as Response,
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function stubScrollIntoView() {
  const spy = vi.fn();
  (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = spy;
  return spy;
}

const setInstalment = (value: string) =>
  fireEvent.change(screen.getByLabelText("Current required monthly instalment"), {
    target: { value },
  });

const fillLoanDetails = () => {
  setInstalment("8000");
  fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
    target: { value: "600000" },
  });
  fireEvent.change(screen.getByLabelText("Annual interest rate"), {
    target: { value: "8.5" },
  });
  fireEvent.change(screen.getByLabelText("Tenure"), {
    target: { value: "180" },
  });
};

const clickCalculate = () => {
  fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
};

const clickCalculateSavings = () => {
  fireEvent.click(screen.getByRole("button", { name: "Compare this plan" }));
};

const requestBodyOf = (fetchMock: ReturnType<typeof vi.fn>, index: number): LoanPlanRequest =>
  JSON.parse(String((fetchMock.mock.calls[index][1] as RequestInit).body)) as LoanPlanRequest;

const setExtra = (value: string) => {
  fireEvent.change(screen.getByLabelText("Extra monthly payment"), { target: { value } });
};

// Switching payoff modes hides an already revealed comparison, which brings
// the explicit "Compare this plan" action back for a fresh submission.
const showCompareAction = () => {
  fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
  fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
};

// The first Calculate now submits the example strategy and reveals the
// comparison immediately.
const revealPlan = async () => {
  fillLoanDetails();
  clickCalculate();
  await screen.findByText("Potential interest saved");
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Calculator two-stage flow", () => {
  it("does not run a comparison before the user calculates", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Your Current Plan")).not.toBeInTheDocument();
  });

  it("requires the current monthly instalment before calculating", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    await clickCalculate();
    expect(await screen.findByText("Enter your current monthly instalment.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts with empty inputs and placeholders for the tenure-moths entry", () => {
    installFetchMock();
    render(<Calculator />);

    expect(screen.getByLabelText("Outstanding loan balance")).toHaveValue("");
    expect(screen.getByLabelText("Annual interest rate")).toHaveValue("");
    expect(screen.getByLabelText("Tenure")).toHaveValue("");
    expect(screen.getByLabelText("Current required monthly instalment")).toHaveValue("");
    expect(screen.getByPlaceholderText("e.g. 144")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("e.g. 600000")).toBeInTheDocument();
  });

  it("calculates the example extra-payment plan on the first Calculate", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();

    await screen.findByText("Your Current Plan");
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();
    expect(screen.getByText("Starting point")).toBeInTheDocument();
    expect(screen.getByText("Your new plan")).toBeInTheDocument();
    expect(
      screen.getByText(
        "We've started with ₹5,000 extra a month as an example. Adjust it or choose a payoff month.",
      ),
    ).toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = requestBodyOf(fetchMock, 0);
    expect(body.current_monthly_instalment).toBe("8000");
    expect(body.strategy?.extra_monthly_payment).toBe("5000");

    expect(screen.getByLabelText("Extra monthly payment")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
  });

  it("offers nearby assumptions and disclosure links from the results card", async () => {
    installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Your Current Plan");

    const results = document.getElementById("plan-card");
    expect(results).not.toBeNull();
    expect(screen.getByRole("link", { name: "how these results are calculated" })).toHaveAttribute(
      "href",
      "/assumptions",
    );
    expect(screen.getByRole("link", { name: "full disclaimer" })).toHaveAttribute(
      "href",
      "/disclaimer",
    );
  });

  it("shows the comparison on the first Calculate and updates it as the slider changes", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");

    // The comparison row adds a second "Amount paid" line besides the current-plan card.
    expect(screen.getAllByText("Amount paid").length).toBeGreaterThan(1);
    expect(screen.getAllByText("₹10,000").length).toBeGreaterThan(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestBodyOf(fetchMock, 0).strategy?.extra_monthly_payment).toBe("5000");

    setExtra("2000");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const body = requestBodyOf(fetchMock, 1);
    expect(body.strategy?.extra_monthly_payment).toBe("2000");
    expect(body.current_monthly_instalment).toBe("8000");
  });

  it("updates the comparison live once the plan is revealed", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    await revealPlan();

    setExtra("2000");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = requestBodyOf(fetchMock, 1);
    expect(body.strategy?.extra_monthly_payment).toBe("2000");
  });

  it("marks the comparison out of date when the user switches strategy mode", async () => {
    installFetchMock();
    render(<Calculator />);

    await revealPlan();

    fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
    expect(screen.getByLabelText("Target payoff term in months")).toBeInTheDocument();
    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();
    expect(screen.queryByText("Potential interest saved")).toBeNull();
    expect(screen.getByRole("button", { name: "Compare this plan" })).toBeInTheDocument();

    // Switching back to the extra tab keeps the compare action available.
    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    expect(screen.getByRole("button", { name: "Compare this plan" })).toBeInTheDocument();
    expect(screen.queryByText("Potential interest saved")).toBeNull();
  });

  it("flags stale results when loan inputs change after calculating", async () => {
    installFetchMock();
    render(<Calculator />);

    await revealPlan();

    fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
      target: { value: "550000" },
    });
    expect(
      await screen.findByText(/Your loan details changed/),
    ).toBeInTheDocument();
  });
});

describe("Calculator lump sums", () => {
  it("adds a lump sum through the Add button and refreshes the revealed comparison", async () => {
    const user = userEvent.setup();
    const fetchMock = installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");

    fireEvent.click(screen.getByRole("button", { name: /add one-time payment/i }));

    await user.type(screen.getByLabelText("Month"), "12");
    await user.type(screen.getByLabelText("Amount"), "100000");
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const body = requestBodyOf(fetchMock, 1);
    expect(body.strategy?.lump_sum_events).toEqual([{ month: 12, amount: "100000" }]);
    expect(screen.getByText(/in month 12 of your remaining term/i)).toBeInTheDocument();
  });
});

describe("EMI guidance and auto-scroll", () => {
  it("shows the calculated EMI beside the instalment field after the baseline calculates", async () => {
    installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Your Current Plan");

    expect(screen.getByText(/^Standard instalment: ₹6,607\.54$/)).toBeInTheDocument();
  });

  it("shows a highlighted EMI hint when Calculate is pressed without an instalment", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/loan/emi")) {
        return { ok: true, status: 200, json: async () => ({ emi: "6607.54" }) } as Response;
      }
      const body = JSON.parse(String((init as RequestInit).body)) as LoanPlanRequest;
      const requested =
        body.strategy !== null &&
        body.strategy !== undefined &&
        (Number(body.strategy.extra_monthly_payment) > 0 ||
          (body.strategy.lump_sum_events?.length ?? 0) > 0 ||
          body.strategy.target_months != null);
      return { ok: true, status: 200, json: async () => makeResult(requested ? "extra" : undefined) } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
      target: { value: "500000" },
    });
    fireEvent.change(screen.getByLabelText("Annual interest rate"), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Tenure"), {
      target: { value: "120" },
    });
    clickCalculate();

    expect(await screen.findByText("Enter your current monthly instalment.")).toBeInTheDocument();
    expect(await screen.findByText(/^Standard instalment: ₹6,607\.54$/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/loan/emi"))).toBe(true);
  });

  it("keeps the compare button and guides to the slider when no extra is configured", async () => {
    const fetchMock = installFetchMock();
    const scrollSpy = stubScrollIntoView();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");
    scrollSpy.mockClear();

    showCompareAction();
    setExtra("0");
    clickCalculateSavings();

    expect(
      await screen.findByText(/Drag the slider to choose an extra monthly amount/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compare this plan" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect((scrollSpy.mock.instances[0] as HTMLElement).id).toBe("extra-slider");
  });

  it("reveals the comparison again after Compare this plan with a real extra amount", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    await revealPlan();
    showCompareAction();
    setExtra("2000");
    clickCalculateSavings();
    await screen.findByText("Potential interest saved");

    expect(screen.getByText("Potential interest saved")).toBeInTheDocument();
    expect(
      screen.queryByText(/Drag the slider to choose an extra monthly amount/),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects an instalment below the calculated EMI without calling the server", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    await revealPlan();

    setInstalment("5000");
    expect(
      await screen.findByText(/at least the standard instalment/),
    ).toBeInTheDocument();

    clickCalculate();
    await screen.findByText(/Check the highlighted fields and try again/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("accepts an instalment above the calculated EMI", async () => {
    const fetchMock = installFetchMock();
    render(<Calculator />);

    await revealPlan();

    setInstalment("6608");
    expect(screen.queryByText(/at least the standard instalment/)).not.toBeInTheDocument();

    clickCalculate();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = requestBodyOf(fetchMock, 1);
    expect(body.current_monthly_instalment).toBe("6608");
  });

  it("accepts an instalment equal to the calculated EMI", async () => {
    const wholeEmiResult = { ...makeResult(), standard_monthly_instalment: "6607" };
    const fetchMock = vi.fn(
      async () => ({ ok: true, status: 200, json: async () => wholeEmiResult }) as Response,
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Your Current Plan");
    expect(screen.getByText(/^Standard instalment: ₹6,607\.00$/)).toBeInTheDocument();

    setInstalment("6607");
    expect(screen.queryByText(/at least the standard instalment/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("scrolls to the result summary after the first successful Calculate", async () => {
    const scrollSpy = stubScrollIntoView();
    installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect((scrollSpy.mock.instances[0] as HTMLElement).id).toBe("result-summary");
    expect(scrollSpy).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" }),
    );
  });

  it("does not scroll when the first calculation fails", async () => {
    const scrollSpy = stubScrollIntoView();
    installFailingFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("We could not calculate your loan");

    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("scrolls to the result summary after Calculate Savings succeeds", async () => {
    const scrollSpy = stubScrollIntoView();
    installFetchMock();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");
    scrollSpy.mockClear();

    showCompareAction();
    setExtra("2000");
    clickCalculateSavings();
    await screen.findByText("Potential interest saved");

    await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(1));
    expect((scrollSpy.mock.instances[0] as HTMLElement).id).toBe("result-summary");
  });

  it("scrolls to the result summary when main Calculate refreshes a strategy", async () => {
    const fetchMock = installFetchMock();
    const scrollSpy = stubScrollIntoView();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");

    setExtra("2000");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    scrollSpy.mockClear();

    clickCalculate();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(1));
    expect((scrollSpy.mock.instances[0] as HTMLElement).id).toBe("result-summary");
  });

  it("does not scroll when Calculate Savings fails", async () => {
    const fetchMock = installFetchMock();
    const scrollSpy = stubScrollIntoView();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Potential interest saved");
    scrollSpy.mockClear();

    fetchMock.mockImplementation(
      async () => ({ ok: false, status: 500, json: async () => ({ detail: "boom" }) }) as Response,
    );
    showCompareAction();
    setExtra("2000");
    clickCalculateSavings();
    await screen.findByText(/couldn't complete that request/i);

    expect(scrollSpy).not.toHaveBeenCalled();
  });
});