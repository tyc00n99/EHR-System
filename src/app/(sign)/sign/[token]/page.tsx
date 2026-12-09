import { SignFlow } from "../sign-ui";

export default async function SignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SignFlow token={token} />;
}
