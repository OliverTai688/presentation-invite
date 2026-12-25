import fs from "fs";
import path from "path";
import type { InvitationContent, Registration } from "./invitation-content";
import { defaultInvitationContent, EVENT_KEY } from "./invitation-content";
import { logProblem } from "./log";
import { getRedis, getRedisConfig } from "./redis";
import { cleanAssetPath, cleanUrl } from "./validation";

// ---------------------------------------------------------------------------
// Storage mode detection
// ---------------------------------------------------------------------------

export function getStorageMode(): "upstash" | "local" {
  return getRedisConfig() ? "upstash" : "local";
}

export function hasPersistentStorageConfig(): boolean {
  return getStorageMode() === "upstash";
}

// Namespaced per event so a new event starts clean (see EVENT_KEY).
const CONTENT_KEY = `invitation:${EVENT_KEY}:content`;
const REGISTRATIONS_KEY = `invitation:${EVENT_KEY}:registrations`;

// ---------------------------------------------------------------------------
// Local file helpers
// ---------------------------------------------------------------------------

const DATA_DIR = path.join(process.cwd(), "data");
const CONTENT_FILE = path.join(DATA_DIR, `content-${EVENT_KEY}.json`);
const REGISTRATIONS_FILE = path.join(DATA_DIR, `registrations-${EVENT_KEY}.jsonl`);

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readLocalContent(): InvitationContent {
  try {
    if (fs.existsSync(CONTENT_FILE)) {
      const raw = fs.readFileSync(CONTENT_FILE, "utf-8");
      return { ...defaultInvitationContent, ...JSON.parse(raw) };
    }
  } catch {
    // fall through to default
  }
  return { ...defaultInvitationContent };
}

function writeLocalContent(content: InvitationContent) {
  ensureDataDir();
  fs.writeFileSync(CONTENT_FILE, JSON.stringify(content, null, 2), "utf-8");
}

function readLocalRegistrations(): Registration[] {
  try {
    if (fs.existsSync(REGISTRATIONS_FILE)) {
      return fs
        .readFileSync(REGISTRATIONS_FILE, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Registration);
    }
  } catch {
    // fall through
  }
  return [];
}

function appendLocalRegistration(registration: Registration) {
  ensureDataDir();
  fs.appendFileSync(
    REGISTRATIONS_FILE,
    JSON.stringify(registration) + "\n",
    "utf-8",
  );
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** 存著的圖片和連結，讀出來時再檢查一次才拿去顯示。 */
function safeToShow(content: InvitationContent): InvitationContent {
  return {
    ...content,
    speakers: content.speakers.map((speaker) => ({
      ...speaker,
      photo: cleanAssetPath(speaker.photo),
    })),
    posterImagePath: cleanAssetPath(content.posterImagePath),
    linkedinUrl: cleanUrl(content.linkedinUrl),
    meetNuvaUrl: cleanUrl(content.meetNuvaUrl),
  };
}

export async function getInvitationContent(): Promise<InvitationContent> {
  return safeToShow(await readContent());
}

/** 公開頁用的內容：不帶主辦方的收件信箱。 */
export async function getPublicInvitationContent(): Promise<InvitationContent> {
  return { ...(await getInvitationContent()), organizerEmail: "" };
}

async function readContent(): Promise<InvitationContent> {
  if (getStorageMode() === "upstash") {
    try {
      const redis = getRedis();
      const stored = await redis.get<InvitationContent>(CONTENT_KEY);
      if (stored) {
        return { ...defaultInvitationContent, ...stored };
      }
    } catch (err) {
      logProblem("Failed to read from Upstash, falling back to local", err);
    }
  }
  return readLocalContent();
}

export async function saveInvitationContent(
  content: InvitationContent,
): Promise<void> {
  if (getStorageMode() === "upstash") {
    try {
      const redis = getRedis();
      await redis.set(CONTENT_KEY, content);
      return;
    } catch (err) {
      logProblem("Failed to write to Upstash, falling back to local", err);
    }
  }
  writeLocalContent(content);
}

export async function saveRegistration(
  registration: Registration,
): Promise<void> {
  if (getStorageMode() === "upstash") {
    try {
      const redis = getRedis();
      await redis.lpush(REGISTRATIONS_KEY, JSON.stringify(registration));
      return;
    } catch (err) {
      logProblem("Failed to write to Upstash, falling back to local", err);
    }
  }
  appendLocalRegistration(registration);
}

/** 名單只往後加，不改舊的：同一筆報名後來更新過，就用最後一次的內容。 */
function latestOnly(newestFirst: Registration[]) {
  const latest = new Map<string, Registration>();
  for (const entry of [...newestFirst].reverse()) {
    // Map 換掉內容時位置不變，所以名單的順序還是第一次報名的順序
    latest.set(entry.id, entry);
  }
  return [...latest.values()].reverse();
}

export async function getRegistrations(): Promise<Registration[]> {
  if (getStorageMode() === "upstash") {
    try {
      const redis = getRedis();
      const items = await redis.lrange<string>(REGISTRATIONS_KEY, 0, -1);
      return latestOnly(
        items.map((item) =>
          typeof item === "string" ? JSON.parse(item) : item,
        ) as Registration[],
      );
    } catch (err) {
      logProblem("Failed to read from Upstash, falling back to local", err);
    }
  }
  return latestOnly(readLocalRegistrations().reverse()).reverse();
}
