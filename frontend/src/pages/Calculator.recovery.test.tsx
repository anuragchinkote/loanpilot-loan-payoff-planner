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

function makeResult(withStrategy = false): LoanPlanResponse {
  const baseline = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: "200000",
    number_of_months: 89,
    schedule: makeSchedule(89, "8000"),
  };
  return {
    baseline,
    strategy: withStrategy
      ? {
          monthly_payment: "10000",
          total_payment: "632000",
          total_interest: "150000",
          number_of_months: 75,
          schedule: makeSchedule(75, "10000"),
        }
      : baseline,
    comparison: withStrategy
      ? { interest_saved: "50000", months_saved: 14, payment_difference: "80000" }
      : { interest_saved: "0.00", months_saved: 0, payment_difference: "0.00" },
    standard_monthly_instalment: "6607.54",
  };
}

function successResponse(withStrategy = false): Response {
  return { ok: true, status: 200, json: async () => makeResult(withStrategy) } as Response;
}

function failureResponse(): Response {
  return { ok: false, status: 500, json: async () => ({ detail: "boom" }) } as Response;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

const calculateButton = () => screen.getByRole("button", { name: "Calculate" });
const badgeText = () => document.querySelector("#update-badge")?.textContent ?? "";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = vi.fn();
});

describe("Calculator calculation recovery", () => {
  it("announces first-calculation loading and disables the Calculate action", async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => pending.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());

    await waitFor(() => expect(badgeText()).toMatch(/Calculating your loan/i));
    expect(document.querySelector("#update-badge")).toHaveAttribute("aria-busy", "true");
    expect(calculateButton()).toHaveAttribute("aria-busy", "true");
    expect(document.querySelector("#update-badge")).toHaveAttribute("role", "status");

    await act(async () => {
      pending.resolve(successResponse(true));
    });
    expect(await screen.findByText("Your Current Plan")).toBeInTheDocument();
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();
    expect(calculateButton()).toBeEnabled();
    expect(badgeText()).toMatch(/Updated with ₹5,000\/mo extra/i);

    const body = JSON.parse(
      String(fetchMock.mock.calls[0][1]?.body),
    ) as LoanPlanRequest;
    expect(body.strategy?.extra_monthly_payment).toBe("5000");
  });

  it("does not claim an old result is shown when the first calculation fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => failureResponse()));
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());

    expect(await screen.findByText("We could not calculate your loan")).toBeInTheDocument();
    expect(screen.queryByText(/showing your last result/i)).not.toBeInTheDocument();
    expect(badgeText()).toMatch(/couldn't calculate your loan/i);
    expect(screen.queryByText("Your Current Plan")).not.toBeInTheDocument();
  });

  it("offers and completes Retry after an initial failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failureResponse())
      .mockResolvedValueOnce(successResponse());
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());
    const retry = await screen.findByRole("button", { name: /try again/i });

    fireEvent.click(retry);
    expect(await screen.findByText("Your Current Plan")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not surface an aborted first request as success or failure", async () => {
    const pending = deferred<Response>();
    let signal: AbortSignal | null | undefined;
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return pending.promise;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
      target: { value: "700000" },
    });
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      pending.resolve(successResponse());
    });
    expect(screen.queryByText("Your Current Plan")).not.toBeInTheDocument();
    expect(screen.queryByText("We could not calculate your loan")).not.toBeInTheDocument();
    expect(badgeText()).toMatch(/Enter your loan details/i);
  });

  it("coalesces rapid first-calculation submissions into one request", async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn(() => pending.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());
    fireEvent.click(calculateButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(calculateButton()).toHaveAttribute("aria-busy", "true");

    // A duplicate global Calculate event (for example, the header action)
    // must not start another request while this one is in flight.
    window.dispatchEvent(new CustomEvent("loanpilot:calculate"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(successResponse());
    });
    expect(await screen.findByText("Your Current Plan")).toBeInTheDocument();
  });

  it("keeps a valid previous result and the last-result wording on refresh failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(successResponse(true))
      .mockResolvedValueOnce(failureResponse());
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
      target: { value: "700000" },
    });
    fireEvent.click(calculateButton());

    expect(await screen.findByText(/We couldn't complete that request/i)).toBeInTheDocument();
    expect(badgeText()).toMatch(/showing your last result/i);
    expect(screen.getByText("Your Current Plan")).toBeInTheDocument();
  });

  it("shows strategy loading and failure without replacing the last valid result", async () => {
    const pending = deferred<Response>();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(successResponse(true))
      .mockImplementationOnce(() => pending.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();

    // Switching payoff modes hides the revealed comparison, so the explicit
    // Compare action is available for another strategy submission.
    fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "2000" },
    });
    const compare = screen.getByRole("button", { name: /compare this plan/i });
    fireEvent.click(compare);

    await waitFor(() => expect(badgeText()).toMatch(/Updating your comparison/i));
    expect(compare).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      pending.resolve(failureResponse());
    });
    expect(await screen.findByText(/We couldn't complete that request/i)).toBeInTheDocument();
    expect(badgeText()).toMatch(/showing your last result/i);
    expect(screen.getByText("Your Current Plan")).toBeInTheDocument();
    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();
    expect(screen.queryByText("Potential interest saved")).not.toBeInTheDocument();
  });

  it("preserves an established strategy when the main Calculate refreshes the plan", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => successResponse(true),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<Calculator />);

    fillLoanDetails();
    fireEvent.click(calculateButton());
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();

    // The revealed comparison refreshes live as the slider changes.
    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "2000" },
    });
    await waitFor(() =>
      expect(document.getElementById("update-badge")).toHaveTextContent(
        /Updated with ₹2,000\/mo extra/,
      ),
    );

    fireEvent.click(calculateButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const body = JSON.parse(
      String(fetchMock.mock.calls[2][1]?.body),
    ) as LoanPlanRequest;
    expect(body.strategy?.extra_monthly_payment).toBe("2000");
    expect(await screen.findByText("Potential interest saved")).toBeInTheDocument();
  });
});
