import nodemailer from "nodemailer";
import { plainTitle, type InvitationContent, type Registration } from "./invitation-content";
import { logProblem } from "./log";

export type EmailConfigStatus = {
  gmailConfigured: boolean;
};

export function getEmailConfigStatus(): EmailConfigStatus {
  return {
    gmailConfigured: Boolean(
      process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD,
    ),
  };
}

/** Everything typed by a person is escaped before it goes into HTML. */
function esc(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 報名的人填的字只當純文字：收信軟體看到像網址的字會自己加上連結，
 * 所以在標點後面放一個看不見的空格，看起來一樣，但按不了。
 */
function plain(value: string) {
  return value.replace(/[.:/@．。：／＠]/g, "$&\u200b");
}

/** 主辦方會複製去加好友，正常的 LINE ID 不插字，只用沒有網址的標籤包住。 */
function lineIdHtml(value: string) {
  return /^@?[\w.-]+$/.test(value) && !/^www\./i.test(value)
    ? `<a style="color:inherit;text-decoration:none">${esc(value).replace(/\./g, "<span>.</span>")}</a>`
    : esc(plain(value));
}

function createTransport() {
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });
}

function buildAttendeeHtml(
  content: InvitationContent,
  registration: Registration,
): string {
  const highlights = content.highlights
    .map(
      (item) =>
        `<tr><td style="padding:3px 0;color:#5d5651;font-size:13px;line-height:1.6">・${esc(item)}</td></tr>`,
    )
    .join("");

  const speakers = content.speakers
    .map(
      (s) =>
        `<strong>${esc(s.name)}</strong>　${esc(s.role)}<br><span style="font-size:13px;color:#5d5651">${esc(s.company)}</span>`,
    )
    .join('<div style="height:8px"></div>');

  const notes = content.notes
    .map(
      (note) =>
        `<tr><td style="padding:3px 0;color:#5d5651;font-size:13px;line-height:1.6">・${esc(note)}</td></tr>`,
    )
    .join("");

  return `
<!DOCTYPE html>
<html lang="zh-TW">
<head><meta charset="utf-8" /><title>報名確認</title></head>
<body style="font-family:'PingFang TC','Noto Sans TC',system-ui,sans-serif;background:#efeae4;margin:0;padding:24px">
  <div style="max-width:560px;margin:0 auto;background:#fffdfa;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(48,38,30,.14)">
    <div style="background:#c8102e;padding:30px 32px">
      <p style="color:rgba(255,255,255,.8);margin:0 0 10px;font-size:12px;letter-spacing:.08em;font-weight:700">${esc(content.chapterName)}</p>
      <h1 style="color:#fff;margin:0;font-size:24px;line-height:1.3;letter-spacing:.02em">${esc(content.eventTitle)}</h1>
      <p style="color:rgba(255,255,255,.9);margin:10px 0 0;font-size:14px;line-height:1.6">${esc(content.topic)}</p>
    </div>

    <div style="padding:30px 32px">
      <p style="margin:0 0 18px;color:#24201e;font-size:15px">親愛的 <strong>${esc(plain(registration.name))}</strong>，您好！</p>
      <p style="margin:0 0 24px;color:#5d5651;line-height:1.8;font-size:14px">感謝您報名本場例會。以下是活動資訊與您的專屬邀請序號，敬請於報到時出示。</p>

      ${
        content.tagline
          ? `<p style="margin:0 0 24px;padding:14px 18px;border-left:3px solid #8c6a43;background:#f8f4ee;color:#6b4f30;font-size:14px;line-height:1.8">${esc(content.tagline)}</p>`
          : ""
      }

      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">
        <tr><td style="padding:10px 0;border-top:1px solid #eae3da;color:#9c0f24;font-size:12px;font-weight:700;width:64px;vertical-align:top">日期</td><td style="padding:10px 0;border-top:1px solid #eae3da;color:#24201e;font-size:14px">${esc(content.eventDate)}</td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #eae3da;color:#9c0f24;font-size:12px;font-weight:700;vertical-align:top">時間</td><td style="padding:10px 0;border-top:1px solid #eae3da;color:#24201e;font-size:14px">${esc(content.eventTime)}</td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #eae3da;color:#9c0f24;font-size:12px;font-weight:700;vertical-align:top">地點</td><td style="padding:10px 0;border-top:1px solid #eae3da;color:#24201e;font-size:14px">${esc(content.locationName)}<br><span style="font-size:13px;color:#5d5651">${esc(content.locationAddress)}</span></td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #eae3da;color:#9c0f24;font-size:12px;font-weight:700;vertical-align:top">講者</td><td style="padding:10px 0;border-top:1px solid #eae3da;color:#24201e;font-size:14px">${speakers}</td></tr>
        <tr><td style="padding:10px 0;border-top:1px solid #eae3da;color:#9c0f24;font-size:12px;font-weight:700;vertical-align:top">費用</td><td style="padding:10px 0;border-top:1px solid #eae3da;color:#24201e;font-size:14px">${esc(content.fee)}</td></tr>
      </table>

      ${
        highlights
          ? `<p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#6b4f30;letter-spacing:.06em">分享重點</p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">${highlights}</table>`
          : ""
      }

      <div style="background:#f8f4ee;border:1px solid #e3d8c9;border-radius:8px;padding:18px 20px;margin-bottom:24px">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#6b4f30;letter-spacing:.06em">${esc(content.couponTitle)}</p>
        <p style="margin:0 0 12px;font-size:13px;color:#5d5651;line-height:1.7">${esc(content.couponDescription)}</p>
        <div style="background:#24201e;border-radius:6px;padding:11px 16px;display:inline-block">
          <span style="font-family:'SF Mono',Menlo,monospace;font-size:16px;font-weight:700;color:#fff;letter-spacing:.08em">${esc(registration.couponCode)}</span>
        </div>
      </div>

      ${
        notes
          ? `<p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#9c0f24;letter-spacing:.06em">注意事項</p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">${notes}</table>`
          : ""
      }

      <p style="margin:0;font-size:13px;color:#837a73;line-height:1.7">如有任何問題，請聯繫 ${esc(content.organizerEmail || process.env.ORGANIZER_EMAIL || "主辦單位")}。</p>
    </div>
  </div>
</body>
</html>`;
}

function buildOrganizerHtml(
  content: InvitationContent,
  registration: Registration,
): string {
  return `
<!DOCTYPE html>
<html lang="zh-TW">
<head><meta charset="utf-8" /><title>新報名通知</title></head>
<body style="font-family:system-ui,sans-serif;background:#efeae4;margin:0;padding:24px">
  <div style="max-width:480px;margin:0 auto;background:#fffdfa;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(48,38,30,.14)">
    <div style="background:#24201e;padding:20px 24px">
      <h1 style="color:#fff;margin:0;font-size:16px">新報名通知 — ${esc(content.eventTitle)}</h1>
    </div>
    <div style="padding:24px">
      <table style="width:100%;border-collapse:collapse">
        <tr><td style="padding:8px 0;border-top:1px solid #eae3da;color:#5d5651;font-size:12px;font-weight:700;width:72px">姓名</td><td style="padding:8px 0;border-top:1px solid #eae3da;color:#24201e;font-weight:700">${esc(plain(registration.name))}</td></tr>
        <tr><td style="padding:8px 0;border-top:1px solid #eae3da;color:#5d5651;font-size:12px;font-weight:700">LINE ID</td><td style="padding:8px 0;border-top:1px solid #eae3da;color:#24201e">${lineIdHtml(registration.lineId)}</td></tr>
        <tr><td style="padding:8px 0;border-top:1px solid #eae3da;color:#5d5651;font-size:12px;font-weight:700">Email</td><td style="padding:8px 0;border-top:1px solid #eae3da;color:#24201e">${esc(registration.email)}</td></tr>
        <tr><td style="padding:8px 0;border-top:1px solid #eae3da;color:#5d5651;font-size:12px;font-weight:700">邀請序號</td><td style="padding:8px 0;border-top:1px solid #eae3da;font-family:monospace;font-weight:700;color:#c8102e">${esc(registration.couponCode)}</td></tr>
        ${registration.referrerName ? `<tr><td style="padding:8px 0;border-top:1px solid #eae3da;color:#5d5651;font-size:12px;font-weight:700">推薦人</td><td style="padding:8px 0;border-top:1px solid #eae3da;color:#24201e">${esc(plain(registration.referrerName))}</td></tr>` : ""}
        <tr><td style="padding:8px 0;border-top:1px solid #eae3da;color:#5d5651;font-size:12px;font-weight:700">時間</td><td style="padding:8px 0;border-top:1px solid #eae3da;color:#24201e">${new Date(registration.createdAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</td></tr>
      </table>
    </div>
  </div>
</body>
</html>`;
}

export type MailResult = {
  configured: boolean;
  organizerEmailSent: boolean;
  attendeeEmailSent: boolean;
};

function organizerRecipient(content: InvitationContent) {
  return content.organizerEmail || process.env.ORGANIZER_EMAIL;
}

/** 這次會寄幾封，寄之前先拿來佔名額。 */
export function mailsNeeded(content: InvitationContent, toAttendee: boolean) {
  return (organizerRecipient(content) ? 1 : 0) + (toAttendee ? 1 : 0);
}

/** 兩封分開寄，其中一封失敗不影響另一封。 */
export async function sendRegistrationEmails(
  content: InvitationContent,
  registration: Registration,
  toAttendee: boolean,
): Promise<MailResult> {
  const result: MailResult = {
    configured: getEmailConfigStatus().gmailConfigured,
    organizerEmailSent: false,
    attendeeEmailSent: false,
  };
  if (!result.configured) return result;

  const transporter = createTransport();
  const from = process.env.MAIL_FROM || {
    name: content.chapterName,
    address: process.env.GMAIL_USER!,
  };
  const organizer = organizerRecipient(content);

  if (organizer) {
    try {
      await transporter.sendMail({
        from,
        to: organizer,
        subject: `【新報名】${plain(registration.name)} — ${plainTitle(content)}`,
        html: buildOrganizerHtml(content, registration),
      });
      result.organizerEmailSent = true;
    } catch (error) {
      logProblem("Organizer email failed", error);
    }
  }

  if (toAttendee) {
    try {
      await transporter.sendMail({
        from,
        to: { name: "", address: registration.email },
        subject: `報名確認｜${plainTitle(content)}・${content.eventDate}`,
        html: buildAttendeeHtml(content, registration),
      });
      result.attendeeEmailSent = true;
    } catch (error) {
      logProblem("Confirmation email failed", error);
    }
  }

  return result;
}
