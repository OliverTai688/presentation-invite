import { refuseNonAdmin } from "@/lib/admin-auth";
import { getInvitationContent, saveInvitationContent, getStorageMode } from "@/lib/storage";
import { parseJsonRequest, validateInvitationContent } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused) return refused;

  return Response.json({
    content: await getInvitationContent(),
    storageMode: getStorageMode(),
  });
}

export async function PUT(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused) return refused;

  const validation = validateInvitationContent(await parseJsonRequest(request));
  if (!validation.ok) {
    return Response.json({ error: validation.error }, { status: 400 });
  }

  await saveInvitationContent(validation.value);
  return Response.json({
    content: validation.value,
    storageMode: getStorageMode(),
  });
}
