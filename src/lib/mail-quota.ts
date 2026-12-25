// 報名信的上限：同一個信箱一天一封確認信，全站一天最多寄幾封。
import { clearCount, count, DAY, readCount, uncount } from "./counter";
import { EVENT_KEY } from "./invitation-content";

export const MAILS_PER_DAY = 200;

const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });

export const mailsSentToday = () => readCount("mails", today());

/** 先佔名額再寄；不夠就整批不寄，名額退回。 */
export async function reserveMails(amount: number) {
  const day = today();
  const { used } = await count("mails", day, 2 * DAY, amount);
  if (used <= MAILS_PER_DAY) return true;
  await uncount("mails", day, 2 * DAY, amount);
  return false;
}

// a.b+1@gmail.com 和 ab@gmail.com 收信的是同一個人
function inboxOf(email: string) {
  const [name, domain] = email.toLowerCase().split("@");
  const plain = name.split("+")[0];
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  return gmail ? `${plain.replace(/\./g, "")}@gmail.com` : `${plain}@${domain}`;
}

const inboxKey = (email: string) => `${EVENT_KEY}:${inboxOf(email)}`;

/** 這場活動 24 小時內第一次寄給這個信箱才是 true。 */
export async function claimInbox(email: string) {
  return (await count("confirm", inboxKey(email), DAY)).used === 1;
}

/** 信沒寄成，下次報名可以再寄。 */
export const releaseInbox = (email: string) => clearCount("confirm", inboxKey(email));
