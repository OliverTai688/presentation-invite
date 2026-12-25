// 後台登入：一組密碼（INVITATION_ADMIN_PASSWORD），登入後給一個有簽章、會過期的記號。
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { callerIp } from "./caller";
import { clearCount, count, HOUR, MINUTE, readCount, uncount, waitText } from "./counter";

export const adminCookieName = "invitation-admin-session";
const deviceCookieName = "invitation-admin-device";

const SESSION_SECONDS = 12 * HOUR;
const DEVICE_SECONDS = 180 * 24 * HOUR;
const TRY_WINDOW = 15 * MINUTE;
const TRIES_PER_SOURCE = 5;
const TRIES_IN_TOTAL = 60;
const SHORT_PASSWORD = 12;

export const NOT_SET = "後台密碼還沒設定";
const SIGN_IN = "請先登入後台。";

function adminPassword() {
  return (process.env.INVITATION_ADMIN_PASSWORD ?? "").trim();
}

export function isAdminConfigured() {
  return adminPassword() !== "";
}

export function isAdminPasswordShort() {
  return adminPassword().length < SHORT_PASSWORD;
}

// ---------------------------------------------------------------------------
// 記號
// ---------------------------------------------------------------------------

// 簽章的鑰匙從密碼慢慢算出來：換密碼就全部登出，也不用另外設定一把鑰匙。
let cachedKey: { password: string; key: Buffer } | null = null;
function signingKey(password: string) {
  if (cachedKey?.password !== password) {
    cachedKey = {
      password,
      key: scryptSync(password, "presentation-invite/admin/v1", 32),
    };
  }
  return cachedKey.key;
}

type Purpose = "session" | "device";

function sign(purpose: Purpose, body: string) {
  return createHmac("sha256", signingKey(adminPassword()))
    .update(`${purpose}:${body}`)
    .digest();
}

export function makeToken(purpose: Purpose, seconds: number) {
  const body = `${Date.now() + seconds * 1000}.${randomBytes(12).toString("base64url")}`;
  return `${body}.${sign(purpose, body).toString("base64url")}`;
}

/** 記號有效就回傳它的編號，否則 null。 */
function readToken(purpose: Purpose, token: string | undefined, seconds: number) {
  if (!isAdminConfigured() || !token) return null;
  const match = /^(\d{13})\.([\w-]{16})\.([\w-]{43})$/.exec(token);
  if (!match) return null;
  const [, until, id, mark] = match;
  const expected = sign(purpose, `${until}.${id}`);
  const given = Buffer.from(mark, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const left = Number(until) - Date.now();
  return left > 0 && left <= seconds * 1000 ? id : null;
}

function cookieOf(request: Request, name: string) {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

function cookie(name: string, value: string, seconds: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`;
}

/** 記號有效，而且沒有按過登出。 */
export async function isSignedIn(token: string | undefined) {
  const id = readToken("session", token, SESSION_SECONDS);
  return id !== null && (await readCount("signed-out", id)) === 0;
}

// ---------------------------------------------------------------------------
// 介面的檢查
// ---------------------------------------------------------------------------

const refuse = (error: string, status: number, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers });

/** 瀏覽器說這個請求是從別的網站來的。 */
export function isFromElsewhere(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin";
  const origin = request.headers.get("origin");
  return Boolean(origin) && !matchesHost(origin!, request);
}

function matchesHost(origin: string, request: Request) {
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

// 會改東西的請求：瀏覽器要明確說是從自己的網站送出，什麼都沒說也不收。
function isFromHere(request: Request) {
  const says = request.headers.get("sec-fetch-site") || request.headers.get("origin");
  return Boolean(says) && !isFromElsewhere(request);
}

const FROM_ELSEWHERE = "請從本站的後台操作。";

/** 所有後台介面的第一行：沒過就回傳要給對方的拒絕，過了回傳 null。 */
export async function refuseNonAdmin(request: Request) {
  if (!isAdminConfigured()) return refuse(NOT_SET, 401);
  if (!(await isSignedIn(cookieOf(request, adminCookieName)))) return refuse(SIGN_IN, 401);
  const reading = request.method === "GET" || request.method === "HEAD";
  if (!reading && !isFromHere(request)) return refuse(FROM_ELSEWHERE, 403);
  return null;
}

// ---------------------------------------------------------------------------
// 登入、登出
// ---------------------------------------------------------------------------

function samePassword(given: string) {
  const key = signingKey(adminPassword());
  const digest = (text: string) => createHmac("sha256", key).update(text).digest();
  return timingSafeEqual(digest(given.trim()), digest(adminPassword()));
}

const tooMany = (wait: number) =>
  refuse(`試太多次了，請 ${waitText(wait)}後再試。`, 429, { "Retry-After": String(wait) });

export async function signIn(request: Request, password: string) {
  if (!isAdminConfigured()) return refuse(NOT_SET, 401);
  if (!isFromHere(request)) return refuse(FROM_ELSEWHERE, 403);

  // 登入成功過的裝置自己算次數，別人猜到全站上限時，本人還是進得來。
  const device = readToken("device", cookieOf(request, deviceCookieName), DEVICE_SECONDS);
  const source = device ? `device:${device}` : `ip:${callerIp(request)}`;

  // 先記再比對，同時送很多個也一樣算得到；對了再退回來。
  const mine = await count("sign-in", source, TRY_WINDOW);
  if (mine.used > TRIES_PER_SOURCE) return tooMany(mine.wait);
  if (!device) {
    const all = await count("sign-in", "everyone", TRY_WINDOW);
    if (all.used > TRIES_IN_TOTAL) return tooMany(all.wait);
  }

  if (!samePassword(password)) {
    const left = TRIES_PER_SOURCE - mine.used;
    return left > 0
      ? refuse(`密碼不正確，還可以試 ${left} 次。`, 401)
      : refuse(`密碼不正確。錯太多次了，請 ${waitText(mine.wait)}後再試。`, 401);
  }

  await clearCount("sign-in", source);
  if (!device) await uncount("sign-in", "everyone", TRY_WINDOW);

  const response = Response.json({ authenticated: true });
  response.headers.append(
    "Set-Cookie",
    cookie(adminCookieName, makeToken("session", SESSION_SECONDS), SESSION_SECONDS),
  );
  response.headers.append(
    "Set-Cookie",
    cookie(deviceCookieName, makeToken("device", DEVICE_SECONDS), DEVICE_SECONDS),
  );
  return response;
}

export async function signOut(request: Request) {
  const refused = await refuseNonAdmin(request);
  if (refused?.status === 403) return refused;
  const id = readToken("session", cookieOf(request, adminCookieName), SESSION_SECONDS);
  if (id) await count("signed-out", id, SESSION_SECONDS);
  const response = refused ?? Response.json({ authenticated: false });
  response.headers.append("Set-Cookie", cookie(adminCookieName, "", 0));
  return response;
}
