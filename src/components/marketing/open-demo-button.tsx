"use client";

import type { ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/arc/button/button";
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
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const { openDemo } = useDemoDialog();

  const defaultVariantStyles =
    variant === "primary"
      ? "!rounded-[11px] !bg-[#231F1D] !border-[#231F1D] !text-white"
      : "!rounded-[11px] !border-[#ECEBE9] !bg-white !text-[#1A1816]";

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={() => openDemo(note)}
      className={`${defaultVariantStyles} ${className ?? ""}`}
    >
      {children}
    </Button>
  );
}
