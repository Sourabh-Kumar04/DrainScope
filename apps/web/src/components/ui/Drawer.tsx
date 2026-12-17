"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";

export const Drawer = DialogPrimitive.Root;
export const DrawerTitle = DialogPrimitive.Title;
export const DrawerDescription = DialogPrimitive.Description;
export const DrawerClose = DialogPrimitive.Close;

export function DrawerContent({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay asChild>
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[1px]"
        />
      </DialogPrimitive.Overlay>
      <DialogPrimitive.Content asChild>
        <motion.aside
          initial={{ x: "100%", opacity: 0.6 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: "100%", opacity: 0.6 }}
          transition={{ type: "spring", stiffness: 420, damping: 38 }}
          className={cn(
            "fixed bottom-0 right-0 top-12 z-50 flex w-full max-w-[420px] flex-col border-l border-slate-800/90 bg-[#070B12]/96 text-slate-100 shadow-2xl shadow-black/70 backdrop-blur-xl focus:outline-none",
            className,
          )}
        >
          {children}
        </motion.aside>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
