import {
  defaultInvitationContent,
  registrationLimits,
  type InvitationContent,
  type Speaker,
} from "./invitation-content";

export type RegistrationInput = {
  name: string;
  lineId: string;
  email: string;
  referrerName: string;
  source: string;
};

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

// 只收單一個普通的信箱：逗號、角括號會被寄信程式當成很多個收件人。
const emailPattern =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/i;

function cleanText(value: unknown, maxLength: number) {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function cleanMultiline(value: unknown, maxLength: number) {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\r\n/g, "\n").trim().slice(0, maxLength);
}

export function cleanUrl(value: unknown, maxLength = 300) {
  const text = cleanText(value, maxLength);

  if (!text) {
    return "";
  }

  try {
    const url = new URL(text);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

// Keeps a parseable timestamp; falls back to the configured default otherwise.
function cleanIsoDateTime(value: unknown, fallback: string) {
  const text = cleanText(value, 40);
  return text && !Number.isNaN(Date.parse(text)) ? text : fallback;
}

/** 讀 JSON；太大、格式不對或不是 JSON 都當作沒有內容。 */
export async function parseJsonRequest(request: Request, maxBytes = 64 * 1024) {
  if (!request.headers.get("content-type")?.includes("application/json")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

/** 一行純文字：看不見的控制字元拿掉，太長就回傳 null。 */
function shortText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  return text.length <= maxLength ? text : null;
}

export function validateRegistrationInput(
  input: unknown,
): ValidationResult<RegistrationInput> {
  const payload =
    input && typeof input === "object" ? (input as Record<string, unknown>) : {};

  const name = shortText(payload.name, registrationLimits.name);
  const lineId = shortText(payload.lineId, registrationLimits.lineId);
  const email = shortText(payload.email, registrationLimits.email)?.toLowerCase() ?? null;
  const referrerName = shortText(
    payload.referrerName ?? payload.referrer,
    registrationLimits.referrerName,
  );
  const source = cleanText(payload.source, 80) || "public-invitation";

  if (name === null) {
    return { ok: false, error: `姓名請在 ${registrationLimits.name} 個字以內。` };
  }

  if (lineId === null) {
    return { ok: false, error: `LINE ID 請在 ${registrationLimits.lineId} 個字以內。` };
  }

  if (email === null) {
    return { ok: false, error: `Email 請在 ${registrationLimits.email} 個字以內。` };
  }

  if (referrerName === null) {
    return { ok: false, error: `推薦人請在 ${registrationLimits.referrerName} 個字以內。` };
  }

  if (name.length < 2) {
    return { ok: false, error: "請填寫報名姓名。" };
  }

  if (lineId.length < 2) {
    return { ok: false, error: "請填寫 LINE ID。" };
  }

  if (!emailPattern.test(email)) {
    return { ok: false, error: "請填寫可接收確認信的 Email。" };
  }

  return {
    ok: true,
    value: {
      name,
      lineId,
      email,
      referrerName,
      source,
    },
  };
}

// Accepts either an array or a newline-separated textarea value (admin editor).
function toLineList(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  return cleanMultiline(value, 600)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

// Only same-origin asset paths, so admin edits cannot point images off-site.
export function cleanAssetPath(value: unknown, maxLength = 220) {
  const text = cleanText(value, maxLength);
  return /^\/(?!\/)[^\\?#<>"]*$/.test(text) && !text.includes("..") ? text : "";
}

const filled = (value: unknown) => typeof value === "string" && value.trim() !== "";

function cleanSpeakers(value: unknown): Speaker[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => {
      const raw =
        item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      return {
        name: cleanText(raw.name, 80),
        role: cleanText(raw.role, 80),
        company: cleanText(raw.company, 120),
        bio: cleanMultiline(raw.bio, 800),
        photo: cleanAssetPath(raw.photo),
      };
    })
    .filter((speaker) => speaker.name)
    .slice(0, 4);
}

export function validateInvitationContent(
  input: unknown,
): ValidationResult<InvitationContent> {
  const payload =
    input && typeof input === "object" ? (input as Record<string, unknown>) : {};

  const notesValue = toLineList(payload.notes);
  const highlightsValue = toLineList(payload.highlights);

  const content: InvitationContent = {
    eventTitle: cleanText(payload.eventTitle, 120),
    chapterName: cleanText(payload.chapterName, 120),
    eventDate: cleanText(payload.eventDate, 40),
    eventTime: cleanText(payload.eventTime, 60),
    startAt: cleanIsoDateTime(payload.startAt, defaultInvitationContent.startAt),
    endAt: cleanIsoDateTime(payload.endAt, defaultInvitationContent.endAt),
    speakers: cleanSpeakers(payload.speakers),
    topic: cleanText(payload.topic, 80),
    tagline: cleanText(payload.tagline, 120),
    description: cleanText(payload.description, 300),
    highlights: highlightsValue
      .map((item) => cleanText(item, 60))
      .filter(Boolean)
      .slice(0, 6),
    locationName: cleanText(payload.locationName, 120),
    locationAddress: cleanText(payload.locationAddress, 180),
    fee: cleanText(payload.fee, 40),
    notes: notesValue
      .map((note) => cleanText(note, 80))
      .filter(Boolean)
      .slice(0, 8),
    referralAudience: cleanText(payload.referralAudience, 160),
    posterImagePath:
      cleanAssetPath(payload.posterImagePath) ||
      defaultInvitationContent.posterImagePath,
    linkedinUrl: cleanUrl(payload.linkedinUrl),
    meetNuvaUrl: cleanUrl(payload.meetNuvaUrl),
    couponTitle: cleanText(payload.couponTitle, 100),
    couponDescription: cleanText(payload.couponDescription, 260),
    organizerEmail: cleanText(payload.organizerEmail, 160).toLowerCase(),
  };

  if (!content.eventTitle || content.speakers.length === 0 || !content.topic) {
    return { ok: false, error: "活動標題、講者姓名與主題為必填。" };
  }

  const photoRefused = (Array.isArray(payload.speakers) ? payload.speakers : []).some(
    (speaker) => filled(speaker?.name) && filled(speaker?.photo) && !cleanAssetPath(speaker.photo),
  );
  if (photoRefused || (filled(payload.posterImagePath) && !cleanAssetPath(payload.posterImagePath))) {
    return { ok: false, error: "圖片只收站內的路徑，例如 /speakers/xxx.jpg。" };
  }

  if (
    (filled(payload.linkedinUrl) && !content.linkedinUrl) ||
    (filled(payload.meetNuvaUrl) && !content.meetNuvaUrl)
  ) {
    return { ok: false, error: "連結要用 https:// 或 http:// 開頭。" };
  }

  if (content.organizerEmail && !emailPattern.test(content.organizerEmail)) {
    return { ok: false, error: "主辦方 Email 格式不正確。" };
  }

  if (content.notes.length === 0) {
    content.notes = defaultInvitationContent.notes;
  }

  if (content.highlights.length === 0) {
    content.highlights = defaultInvitationContent.highlights;
  }

  return { ok: true, value: content };
}
