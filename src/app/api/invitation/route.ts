import { getPublicInvitationContent } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET() {
  return Response.json({ content: await getPublicInvitationContent() });
}
