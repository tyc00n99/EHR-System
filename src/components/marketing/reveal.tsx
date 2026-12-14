"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";

const REVEAL_EASE = [0.23, 1, 0.32, 1] as const;

export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduced = useReducedMotion() ?? false;

  return (
    <motion.div
      className={className}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
      whileInView={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{
        duration: reduced ? 0.18 : 0.38,
        delay: reduced ? 0 : delay,
        ease: REVEAL_EASE,
      }}
    >
      {children}
    </motion.div>
  );
}
