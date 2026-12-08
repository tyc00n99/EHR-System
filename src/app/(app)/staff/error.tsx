"use client";

import { SectionError } from "@/components/directory/states";

export default function TeamError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <SectionError
      title="Could not load team"
      message={error.message}
      backHref="/"
      backLabel="Back to home"
      onRetry={reset}
    />
  );
}
