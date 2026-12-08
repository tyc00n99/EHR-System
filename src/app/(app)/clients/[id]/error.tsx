"use client";

import { SectionError } from "@/components/directory/states";

export default function ClientDetailError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <SectionError
      title="Could not load client record"
      message={error.message}
      backHref="/clients"
      backLabel="Back to clients"
      onRetry={reset}
    />
  );
}
