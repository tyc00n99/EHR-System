"use client";

import { SectionError } from "@/components/directory/states";

export default function StaffDetailError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <SectionError
      title="Could not load team member"
      message={error.message}
      backHref="/staff"
      backLabel="Back to team"
      onRetry={reset}
    />
  );
}
