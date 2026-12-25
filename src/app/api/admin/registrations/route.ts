import { refuseNonAdmin } from "@/lib/admin-auth";
import { getRegistrations } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused) return refused;

  return Response.json({ registrations: await getRegistrations() });
}
