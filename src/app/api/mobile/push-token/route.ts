import { getDb } from "@/db";
import { json, problem, readBody, withCaregiver } from "@/lib/mobile/http";
import { pushTokenInput, registerPushToken } from "@/lib/mobile/push";

/** POST /api/mobile/push-token — `{ expoPushToken, platform }`; registers or refreshes this phone. */
export async function POST(req: Request) {
  return withCaregiver(req, async (user) => {
    const body = await readBody(req);
    if (!pushTokenInput.safeParse(body).success) return problem(400, "BAD_REQUEST", "Send an Expo push token and the platform.");
    await registerPushToken(await getDb(), user, body);
    return json({ ok: true });
  });
}
