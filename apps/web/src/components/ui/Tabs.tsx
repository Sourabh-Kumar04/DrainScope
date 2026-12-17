"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/cn";

export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <TabsPrimitive.List
      className={cn(
        "inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-800/80 bg-slate-950/85 p-1",
        className,
      )}
    >
      {children}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className={cn(
        "rounded-lg px-3 py-1.5 text-xs font-medium text-slate-400 transition-all hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 data-[state=active]:bg-slate-800 data-[state=active]:text-sky-200 data-[state=active]:shadow-sm data-[state=active]:ring-1 data-[state=active]:ring-sky-500/35",
        className,
      )}
    >
      {children}
    </TabsPrimitive.Trigger>
  );
}
