import { randomInt } from "node:crypto";
import { isFromElsewhere } from "@/lib/admin-auth";
import { callerIp } from "@/lib/caller";
import { count, DAY, MINUTE, waitText } from "@/lib/counter";
import type { Registration } from "@/lib/invitation-content";
import { logProblem } from "@/lib/log";
import { claimInbox, releaseInbox, reserveMails } from "@/lib/mail-quota";
import { getEmailConfigStatus, mailsNeeded, sendRegistrationEmails, type MailResult } from "@/lib/mailer";
import { getInvitationContent, getRegistrations, saveRegistration } from "@/lib/storage";
import { parseJsonRequest, validateRegistrationInput } from "@/lib/validation";

export const runtime = "nodejs";

const PER_10_MINUTES = 5;
const PER_DAY = 20;

/** BNI + event month/day, e.g. BNI1203-ABC123. */
function makeCouponCode(startAt: string) {
  const letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const code = Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join("");
  return `BNI${startAt.slice(5, 7)}${startAt.slice(8, 10)}-${code}`;
}

/** 同一個來源報太多次時，回傳還要等幾秒。 */
async function mustWait(request: Request) {
  const who = callerIp(request);
  const soon = await count("register-10m", who, 10 * MINUTE);
  if (soon.used > PER_10_MINUTES) return soon.wait;
  const day = await count("register-day", who, DAY);
  return day.used > PER_DAY ? day.wait : 0;
}

/** 同一個人（信箱和姓名都一樣）再報一次，就是更新原本那一筆。 */
async function findEarlier(email: string, name: string) {
  const all = await getRegistrations();
  return all.find((entry) => entry.email === email && entry.name === name);
}

const TRY_LATER = "報名暫時無法送出，請稍後再試或直接聯繫邀請人。";

export async function POST(request: Request) {
  try {
    if (isFromElsewhere(request)) {
      return Response.json({ error: "請從邀請函頁面報名。" }, { status: 403 });
    }

    const payload = await parseJsonRequest(request, 16 * 1024);

    // 這一欄畫面上看不到，只有自動填表的程式會填
    if (payload && typeof payload === "object" && "extra" in payload && payload.extra) {
      return Response.json(
        { error: "沒有送出成功，請重新整理頁面再填一次。" },
        { status: 400 },
      );
    }

    const validation = validateRegistrationInput(payload);
    if (!validation.ok) {
      return Response.json({ error: validation.error }, { status: 400 });
    }

    const wait = await mustWait(request);
    if (wait) {
      return Response.json(
        { error: `這個網路的報名次數比較多，請 ${waitText(wait)}後再試，或改用手機行動網路。` },
        { status: 429, headers: { "Retry-After": String(wait) } },
      );
    }

    const content = await getInvitationContent();
    const input = validation.value;
    const now = new Date().toISOString();
    const earlier = await findEarlier(input.email, input.name);
    const registration: Registration = {
      id: earlier?.id ?? crypto.randomUUID(),
      createdAt: earlier?.createdAt ?? now,
      ...input,
      couponCode: earlier?.couponCode ?? makeCouponCode(content.startAt),
      ...(earlier && { updatedAt: now }),
    };

    // 先決定寄不寄，再存，名單上才看得到沒寄的原因
    const configured = getEmailConfigStatus().gmailConfigured;
    const firstForInbox = configured && (await claimInbox(input.email));
    const needed = earlier && !firstForInbox ? 0 : mailsNeeded(content, firstForInbox);
    const allowed = !configured || needed === 0 || (await reserveMails(needed));
    if (!allowed) registration.mail = "limit";
    else if (configured && !firstForInbox) registration.mail = earlier ? earlier.mail : "repeat";
    if (!allowed && firstForInbox) await releaseInbox(input.email);

    // A storage outage must not cost us the guest: if saving fails the
    // organizer email is the record, and we only error out without either.
    let saved = true;
    try {
      await saveRegistration(registration);
    } catch (error) {
      saved = false;
      logProblem("Failed to save registration", error);
    }

    let email: MailResult = { configured, organizerEmailSent: false, attendeeEmailSent: false };
    if (allowed && needed > 0) {
      email = await sendRegistrationEmails(content, registration, firstForInbox);
      if (firstForInbox && !email.attendeeEmailSent) {
        await releaseInbox(input.email);
        if (saved) {
          await saveRegistration({ ...registration, mail: "failed" }).catch((error) =>
            logProblem("Failed to note the unsent email", error),
          );
        }
      }
    }

    if (!saved && !email.organizerEmailSent) {
      return Response.json({ error: TRY_LATER }, { status: 500 });
    }

    return Response.json({
      registration: { name: registration.name },
      updated: Boolean(earlier),
      coupon: {
        title: content.couponTitle,
        description: content.couponDescription,
        code: registration.couponCode,
      },
      email: { attendeeEmailSent: email.attendeeEmailSent },
    });
  } catch (error) {
    logProblem("Unexpected error in /api/register", error);
    return Response.json({ error: TRY_LATER }, { status: 500 });
  }
}
