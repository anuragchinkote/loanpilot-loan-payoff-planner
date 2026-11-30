import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RepaymentMode } from "./RepaymentMode";
import { TabsContent } from "./ui/tabs";

function renderModes(mode: "extra" | "target" | null = null, onModeChange = vi.fn()) {
  const view = render(
    <RepaymentMode mode={mode} onModeChange={onModeChange}>
      <TabsContent value="extra">Extra controls</TabsContent>
      <TabsContent value="target">Target controls</TabsContent>
    </RepaymentMode>,
  );
  return {
    ...view,
    extra: screen.getByRole("tab", { name: /add extra payments/i }),
    target: screen.getByRole("tab", { name: /choose payoff month/i }),
    onModeChange,
  };
}

describe("RepaymentMode", () => {
  it("renders both strategy options as tabs", () => {
    const { extra, target } = renderModes();

    expect(extra).toBeInTheDocument();
    expect(target).toBeInTheDocument();
  });

  it("renders strategy options with clear interactive affordance", () => {
    const { extra, target } = renderModes();
    for (const tab of [extra, target]) {
      expect(tab).toHaveClass("cursor-pointer");
      expect(tab).toHaveClass("border");
      expect(tab).toHaveClass("transition-colors");
      expect(tab.className).toContain("focus-visible:ring-2");
    }
    expect(extra).toHaveClass("border-outline");
  });

  it("keeps one strategy tab reachable before a mode is selected", () => {
    const { extra, target } = renderModes();

    expect(extra).toHaveAttribute("tabindex", "0");
    expect(target).toHaveAttribute("tabindex", "-1");
    expect(extra).toHaveAttribute("aria-selected", "false");
    expect(target).toHaveAttribute("aria-selected", "false");
  });

  it("uses roving tabindex after a mode is selected", () => {
    const { extra, target, rerender, onModeChange } = renderModes();
    fireEvent.click(extra);
    expect(onModeChange).toHaveBeenCalledWith("extra");

    rerender(
      <RepaymentMode mode="extra" onModeChange={onModeChange}>
        <TabsContent value="extra">Extra controls</TabsContent>
        <TabsContent value="target">Target controls</TabsContent>
      </RepaymentMode>,
    );
    expect(extra).toHaveAttribute("aria-selected", "true");
    expect(extra).toHaveAttribute("tabindex", "0");
    expect(target).toHaveAttribute("tabindex", "-1");
    expect(extra).toHaveClass("bg-primary");
    expect(extra).toHaveClass("border-primary");
  });

  it("supports arrow-key navigation and selection of both modes", () => {
    const { extra, target, rerender, onModeChange } = renderModes();

    extra.focus();
    fireEvent.keyDown(extra, { key: "ArrowRight" });
    expect(onModeChange).toHaveBeenLastCalledWith("target");
    expect(document.activeElement).toBe(target);

    rerender(
      <RepaymentMode mode="target" onModeChange={onModeChange}>
        <TabsContent value="extra">Extra controls</TabsContent>
        <TabsContent value="target">Target controls</TabsContent>
      </RepaymentMode>,
    );
    expect(target).toHaveAttribute("aria-selected", "true");
    expect(target).toHaveAttribute("tabindex", "0");
    expect(extra).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(target, { key: "ArrowLeft" });
    expect(onModeChange).toHaveBeenLastCalledWith("extra");
    expect(document.activeElement).toBe(extra);
  });

  it("points every tab at a rendered panel with the correct relationship", () => {
    const { extra, target } = renderModes();

    for (const tab of [extra, target]) {
      const panelId = tab.getAttribute("aria-controls");
      expect(panelId).toBeTruthy();
      const panel = document.getElementById(panelId!);
      expect(panel).toBeInTheDocument();
      expect(panel).toHaveAttribute("role", "tabpanel");
      expect(panel).toHaveAttribute("aria-labelledby", tab.id);
    }
  });

  it("keeps both panels in the DOM while hiding the inactive one", () => {
    renderModes("extra");

    const extraPanel = document.getElementById("tabpanel-extra");
    const targetPanel = document.getElementById("tabpanel-target");
    expect(extraPanel).toBeVisible();
    expect(targetPanel).not.toBeVisible();
    expect(targetPanel).toHaveAttribute("hidden");
  });
});
