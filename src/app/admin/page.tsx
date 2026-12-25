import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AdminEditor } from "@/components/AdminEditor";
import styles from "@/components/AdminEditor.module.css";
import { adminCookieName, isAdminConfigured, isSignedIn, NOT_SET } from "@/lib/admin-auth";

export const metadata: Metadata = {
  title: "後台",
};

export default async function AdminPage() {
  const token = (await cookies()).get(adminCookieName)?.value;

  if (!isAdminConfigured()) {
    return (
      <div className={styles.centerShell}>
        <div className={styles.loginPanel}>
          <div>
            <h1>後台管理</h1>
            <p>{NOT_SET}</p>
          </div>
        </div>
      </div>
    );
  }

  return <AdminEditor signedInAtFirst={await isSignedIn(token)} />;
}
