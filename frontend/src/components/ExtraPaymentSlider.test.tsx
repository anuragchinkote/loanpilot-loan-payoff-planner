import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExtraPaymentSlider } from "./ExtraPaymentSlider";

function Harness({
  initial = 0,
  baseInstalment = "8000",
  onChange = vi.fn(),
}: {
  initial?: number;
  baseInstalment?: string;
  onChange?: (value: number) => void;
}) {
  const [value, setValue] = useState(initial);
  const handleChange = (next: number) => {
    onChange(next);
    setValue(next);
  };
  return (
    <>
      <ExtraPaymentSlider
        value={value}
        baseInstalment={baseInstalment}
        onChange={handleChange}
      />
      <output data-testid="committed">{value}</output>
    </>
  );
}

const amountInput = () => screen.getByLabelText("Exact extra monthly payment");
const slider = () => screen.getByLabelText("Extra monthly payment");
const committed = () => screen.getByTestId("committed");

describe("ExtraPaymentSlider exact amount input", () => {
  it("shows one numeric view of the current value alongside the slider", () => {
    render(<Harness initial={1234} />);

    expect(amountInput()).toHaveValue("1,234");
    expect(slider()).toHaveValue("1234");
    expect(slider()).toHaveAttribute("step", "1");
    expect(document.getElementById("slider-display-badge")).toHaveTextContent("₹1,234");
  });

  it("commits an exact rupee amount without rounding it to the slider step", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    fireEvent.change(amountInput(), { target: { value: "1234" } });

    expect(onChange).toHaveBeenLastCalledWith(1234);
    expect(committed()).toHaveTextContent("1234");
    expect(slider()).toHaveValue("1234");
    expect(slider()).toHaveAttribute("step", "1");
    expect(amountInput()).toHaveValue("1,234");
    expect(document.getElementById("slider-display-badge")).toHaveTextContent("₹1,234");
  });

  it("supports amounts not divisible by ₹500", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    fireEvent.change(amountInput(), { target: { value: "1750" } });

    expect(onChange).toHaveBeenLastCalledWith(1750);
    expect(slider()).toHaveValue("1750");
    expect(slider()).toHaveAttribute("step", "1");
    expect(amountInput()).toHaveValue("1,750");
  });

  it("updates the numeric input when the slider moves", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    fireEvent.change(slider(), { target: { value: "2000" } });

    expect(onChange).toHaveBeenLastCalledWith(2000);
    expect(committed()).toHaveTextContent("2000");
    expect(slider()).toHaveAttribute("step", "500");
    expect(amountInput()).toHaveValue("2,000");
  });

  it("keeps the last committed value while the input is empty and restores it on blur", () => {
    const onChange = vi.fn();
    render(<Harness initial={2000} onChange={onChange} />);

    fireEvent.focus(amountInput());
    fireEvent.change(amountInput(), { target: { value: "" } });

    expect(amountInput()).toHaveValue("");
    expect(committed()).toHaveTextContent("2000");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(amountInput());
    expect(amountInput()).toHaveValue("2,000");
    expect(committed()).toHaveTextContent("2000");
  });

  it("rejects negative, fractional and non-numeric drafts without committing them", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    fireEvent.change(amountInput(), { target: { value: "-500" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter ₹0 or more.");

    fireEvent.change(amountInput(), { target: { value: "Infinity" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole amount in rupees.");

    fireEvent.change(amountInput(), { target: { value: "1.5" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole amount in rupees.");

    expect(onChange).not.toHaveBeenCalled();
    expect(committed()).toHaveTextContent("0");

    fireEvent.change(amountInput(), { target: { value: "1234" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(1234);
  });

  it("keeps the existing minimum and expands the dynamic ceiling for larger amounts", () => {
    render(<Harness initial={2000} />);

    expect(slider()).toHaveAttribute("min", "0");
    expect(slider()).toHaveAttribute("max", "25000");

    fireEvent.change(amountInput(), { target: { value: "50000" } });

    expect(committed()).toHaveTextContent("50000");
    expect(slider()).toHaveAttribute("max", "50000");
    expect(slider()).toHaveAttribute("step", "1000");
    expect(slider()).toHaveValue("50000");
  });

  it("rejects amounts beyond the safe numeric range", () => {
    const onChange = vi.fn();
    render(<Harness initial={2000} onChange={onChange} />);

    fireEvent.change(amountInput(), { target: { value: "9007199254740992" } });

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a smaller whole-rupee amount.");
    expect(onChange).not.toHaveBeenCalled();
    expect(committed()).toHaveTextContent("2000");
  });

  it("keeps both controls keyboard reachable and typeable", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.tab();
    expect(document.activeElement).toBe(amountInput());
    await user.tab();
    expect(document.activeElement).toBe(slider());

    await user.clear(amountInput());
    await user.type(amountInput(), "1234");
    expect(committed()).toHaveTextContent("1234");
    expect(slider()).toHaveValue("1234");
  });
});
