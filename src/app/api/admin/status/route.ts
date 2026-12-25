import { refuseNonAdmin } from "@/lib/admin-auth";
import { getInvitationContent } from "@/lib/storage";
import { getSystemStatus } from "@/lib/system-status";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused) return refused;

  return Response.json(await getSystemStatus(await getInvitationContent()));
}
