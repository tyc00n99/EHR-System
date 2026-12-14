"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Plus } from "lucide-react";

export interface FaqItem {
  title: string;
  content: ReactNode;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

export function NotionFaq({
  items,
  defaultOpen = 0,
  className,
}: {
  items: FaqItem[];
  defaultOpen?: number;
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const [openIndex, setOpenIndex] = useState<number | null>(
    defaultOpen >= 0 && defaultOpen < items.length ? defaultOpen : null,
  );

  return (
    <div className={`border-t border-[#E6E5E3] ${className ?? ""}`}>
      {items.map((item, index) => {
        const isOpen = openIndex === index;
        const panelId = `notion-faq-panel-${index}`;
        const triggerId = `notion-faq-btn-${index}`;

        return (
          <div key={`${item.title}-${index}`} className="border-b border-[#E6E5E3]">
            <button
              id={triggerId}
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => setOpenIndex((prev) => (prev === index ? null : index))}
              className="flex w-full items-center justify-between gap-6 py-5 text-left text-base font-semibold tracking-[-0.01em] text-[#050505] transition-colors hover:text-[#555555]"
            >
              <span>{item.title}</span>
              <span
                className={`inline-flex shrink-0 text-[#050505] transition-transform duration-200 ${
                  isOpen ? "rotate-45" : "rotate-0"
                }`}
                aria-hidden="true"
              >
                <Plus className="size-4" strokeWidth={2} />
              </span>
            </button>

            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  animate={reduced ? { opacity: 1 } : { height: "auto", opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  transition={
                    reduced
                      ? { duration: 0.14 }
                      : { height: { duration: 0.24, ease: EASE_OUT }, opacity: { duration: 0.18, ease: EASE_OUT } }
                  }
                  className="overflow-hidden"
                >
                  <div className="notion-prose pb-6 pr-8 text-[15px] leading-[1.6] text-[#555555]">
                    {item.content}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
