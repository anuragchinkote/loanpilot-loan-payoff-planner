import * as React from "react";
import { cn } from "../../lib/utils";

type TabsContextValue = {
  value: string;
  tabbableValue: string;
  onValueChange: (value: string) => void;
};

const TabsContext = React.createContext<TabsContextValue | null>(null);

function useTabs(): TabsContextValue {
  const ctx = React.useContext(TabsContext);
  if (!ctx) throw new Error("Tabs components must be used within <Tabs>");
  return ctx;
}

function Tabs({
  value,
  onValueChange,
  defaultValue,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}) {
  const [internal, setInternal] = React.useState(defaultValue ?? "");
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  // Keep one tab in the tab sequence before a selection exists. The fallback
  // is not treated as selected; it only supplies the initial Tab stop.
  const tabbableValue = current || defaultValue || "";

  const setValue = React.useCallback(
    (next: string) => {
      if (!controlled) setInternal(next);
      onValueChange?.(next);
    },
    [controlled, onValueChange],
  );

  const context = React.useMemo(
    () => ({ value: current, tabbableValue, onValueChange: setValue }),
    [current, tabbableValue, setValue],
  );

  return (
    <TabsContext.Provider value={context}>
      <div className={cn(className)} {...props} />
    </TabsContext.Provider>
  );
}

function TabsList({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const { value } = useTabs();
  return (
    <div
      role="tablist"
      aria-orientation="horizontal"
      data-state={value}
      className={cn(className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  value: triggerValue,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { value: string }) {
  const { value, tabbableValue, onValueChange } = useTabs();
  const selected = value === triggerValue;
  const tabbable = selected || (!value && triggerValue === tabbableValue);

  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      data-state={selected ? "active" : "inactive"}
      aria-controls={`tabpanel-${triggerValue}`}
      id={`tab-${triggerValue}`}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => onValueChange(triggerValue)}
      onKeyDown={(event) => {
        let next: string | null = null;
        if (event.key === "ArrowRight") {
          next = "next";
        } else if (event.key === "ArrowLeft") {
          next = "prev";
        }
        if (next) {
          event.preventDefault();
          const siblings = Array.from(
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
              '[role="tab"]',
            ) ?? [],
          );
          const idx = siblings.indexOf(event.currentTarget);
          const targetIdx =
            next === "next"
              ? (idx + 1) % siblings.length
              : (idx - 1 + siblings.length) % siblings.length;
          siblings[targetIdx]?.focus();
          siblings[targetIdx]?.click();
        }
      }}
      className={cn(
        "flex min-h-12 cursor-pointer items-center justify-center border px-3 py-2.5 text-center font-body-md text-body-md leading-tight text-on-surface-variant transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-low",
        selected
          ? "border-primary bg-primary text-white hover:bg-secondary"
          : "border-outline bg-surface-container-lowest shadow-[0_1px_0_rgba(10,31,30,0.06)] hover:border-primary hover:bg-surface-container hover:text-primary",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({
  className,
  value: contentValue,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { value: string }) {
  const { value } = useTabs();
  const active = value === contentValue;
  return (
    <div
      role="tabpanel"
      id={`tabpanel-${contentValue}`}
      aria-labelledby={`tab-${contentValue}`}
      aria-hidden={!active}
      hidden={!active}
      data-state={active ? "active" : "inactive"}
      className={cn(className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };