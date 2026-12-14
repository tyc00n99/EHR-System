"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/arc/button/button";
import { useDemoDialog } from "./demo-dialog";

export function OpenDemoButton({
  note,
  children,
  variant = "primary",
  size = "lg",
  className,
}: {
  note?: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "surface";
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const { openDemo } = useDemoDialog();

  const styleClass =
    variant === "primary"
      ? "!rounded-full !bg-[#050505] !border-[#050505] !text-white hover:!bg-[#232323]"
      : variant === "surface"
        ? "!rounded-full !bg-white !border-[#E6E5E3] !text-[#111111] hover:!bg-[#FBFBFB]"
        : "!rounded-full !bg-[#F3F3F2] !border-transparent !text-[#111111] hover:!bg-[#E7E6E4]";

  return (
    <Button
      type="button"
      variant={variant === "primary" ? "primary" : "secondary"}
      size={size}
      onClick={() => openDemo(note)}
      className={`!px-5 !font-medium ${styleClass} ${className ?? ""}`}
    >
      {children}
    </Button>
  );
}
