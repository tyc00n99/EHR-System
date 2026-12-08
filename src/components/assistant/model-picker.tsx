"use client";

import { Check, ChevronDown } from "lucide-react";
import { cx } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ASSISTANT_MODELS, assistantModel } from "@/lib/ai/assistant/models";

/** Which Claude model answers. Shown by name, never as a bare "Claude" (user, Dec 7, 2026). */
export function ModelPicker({ value, onChange, disabled, className }: { value: string; onChange: (id: string) => void; disabled?: boolean; className?: string }) {
  const current = assistantModel(value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<button type="button" aria-label={`Model: ${current.name}. Change model`} className={cx("inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-text-strong hover:bg-hover disabled:opacity-50", className)} />}
      >
        <span className="size-1.5 rounded-full bg-ok" aria-hidden />
        {current.name}
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[300px] p-1">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2.5 pb-1 pt-1.5 text-[13px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Model · Anthropic API</DropdownMenuLabel>
          {ASSISTANT_MODELS.map((m) => (
            <DropdownMenuItem key={m.id} onClick={() => onChange(m.id)} className="flex items-start gap-2.5 rounded-md px-2.5 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-text-strong">{m.name}</span>
                <span className="block text-[13px] leading-[18px] text-muted-foreground">{m.note}</span>
              </span>
              {m.id === current.id && <Check className="mt-0.5 size-4 shrink-0 text-text-strong" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
