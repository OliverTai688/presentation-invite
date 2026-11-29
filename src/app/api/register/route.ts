import { getInvitationContent, saveRegistration, getStorageMode } from "@/lib/storage";
import { sendRegistrationEmails } from "@/lib/mailer";
import { parseJsonRequest, validateRegistrationInput } from "@/lib/validation";
import type { Registration } from "@/lib/invitation-content";

export const runtime = "nodejs";

/** BNI + event month/day, e.g. BNI1203-ABC123. */
function makeCouponCode(name: string, lineId: string, startAt: string) {
  const prefix = `BNI${startAt.slice(5, 7)}${startAt.slice(8, 10)}`;
  const seed = `${name}:${lineId}:${Date.now()}`;
  let hash = 0;

  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash << 5) - hash + seed.charCodeAt(index);
    hash |= 0;
  }

  return `${prefix}-${Math.abs(hash).toString(36).toUpperCase().slice(0, 6).padEnd(6, "0")}`;
}

export async function POST(request: Request) {
  try {
    const payload = await parseJsonRequest(request);
    const validation = validateRegistrationInput(payload);

    if (!validation.ok) {
      return Response.json({ error: validation.error }, { status: 400 });
    }

    const content = await getInvitationContent();
    const input = validation.value;
    const registration: Registration = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      name: input.name,
      lineId: input.lineId,
      email: input.email,
      referrerName: input.referrerName,
      couponCode: makeCouponCode(input.name, input.lineId, content.startAt),
      source: input.source,
    };

    // A storage outage must not cost us the guest: if saving fails we still
    // send the emails (the organizer copy is a record) and only error out
    // when neither the save nor the emails went through.
    let saved = true;
    try {
      await saveRegistration(registration);
    } catch (error) {
      saved = false;
      console.error("Failed to save registration", error);
    }

    try {
      const emailResult = await sendRegistrationEmails(content, registration);
      if (!saved) {
        console.error(
          "Registration not stored; organizer email is the only record",
          JSON.stringify(registration),
        );
      }

      return Response.json({
        registration,
        coupon: {
          title: content.couponTitle,
          description: content.couponDescription,
          code: registration.couponCode,
        },
        email: emailResult,
        storageMode: getStorageMode(),
      });
    } catch (error) {
      console.error("Failed to send registration email", error);

      if (!saved) {
        return Response.json(
          { error: "報名暫時無法送出，請稍後再試或直接聯繫邀請人。" },
          { status: 500 },
        );
      }

      return Response.json(
        {
          registration,
          coupon: {
            title: content.couponTitle,
            description: content.couponDescription,
            code: registration.couponCode,
          },
          email: {
            configured: true,
            organizerEmailSent: false,
            attendeeEmailSent: false,
          },
          storageMode: getStorageMode(),
          warning:
            "報名已儲存，但 Email 寄送失敗。請檢查 Gmail 應用程式密碼與環境變數。",
        },
        { status: 202 },
      );
    }
  } catch (error) {
    console.error("Unexpected error in /api/register", error);
    return Response.json(
      { error: "發生未預期的錯誤，請確認伺服器儲存空間或環境變數設定是否正確。" },
      { status: 500 }
    );
  }
}
