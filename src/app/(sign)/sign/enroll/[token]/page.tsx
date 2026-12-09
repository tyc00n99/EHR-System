import type { Metadata } from "next";
import { EnrollFlow } from "../../sign-ui";

export const metadata: Metadata = { title: "Set up Face ID" };

export default async function EnrollPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <EnrollFlow token={token} />;
}
