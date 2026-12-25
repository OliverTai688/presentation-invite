import { refuseNonAdmin, signIn, signOut } from "@/lib/admin-auth";
import { parseJsonRequest } from "@/lib/validation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return (await refuseNonAdmin(request)) ?? Response.json({ authenticated: true });
}

export async function POST(request: Request) {
  const payload = await parseJsonRequest(request, 4 * 1024);
  const password =
    payload && typeof payload === "object" && "password" in payload
      ? String(payload.password)
      : "";

  return signIn(request, password);
}

export async function DELETE(request: Request) {
  return signOut(request);
}
