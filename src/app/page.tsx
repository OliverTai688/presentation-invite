import { connection } from "next/server";
import { InvitationExperience } from "@/components/InvitationExperience";
import { getPublicInvitationContent } from "@/lib/storage";

export default async function Home() {
  await connection();
  const content = await getPublicInvitationContent();

  return <InvitationExperience content={content} />;
}
