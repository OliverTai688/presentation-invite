import { refuseNonAdmin } from "@/lib/admin-auth";
import { getInvitationContent, saveInvitationContent } from "@/lib/storage";
import { parseJsonRequest, validateInvitationContent } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused) return refused;

  return Response.json(await getInvitationContent());
}

export async function POST(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused) return refused;

  const result = validateInvitationContent(await parseJsonRequest(request));
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: 400 });
  }

  await saveInvitationContent(result.value);
  return Response.json({ ok: true });
}
