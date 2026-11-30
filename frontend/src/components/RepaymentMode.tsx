import type { ReactNode } from "react";
import type { RepaymentMode } from "../types/loan";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";

type SelectedMode = RepaymentMode | null;

interface RepaymentModeProps {
  mode: SelectedMode;
  onModeChange: (mode: RepaymentMode) => void;
  children?: ReactNode;
}

export function RepaymentMode({ mode, onModeChange, children }: RepaymentModeProps) {
  return (
    <Tabs
      value={mode ?? ""}
      defaultValue="extra"
      onValueChange={(v) => onModeChange(v as RepaymentMode)}
    >
      <TabsList className="mb-5 grid grid-cols-2 gap-2">
        <TabsTrigger value="extra">Add extra payments</TabsTrigger>
        <TabsTrigger value="target">Choose payoff month</TabsTrigger>
      </TabsList>
      {children}
    </Tabs>
  );
}
