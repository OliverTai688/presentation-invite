import { openLetter, startFakeMail } from "./fakes/mail.mjs";
import { startFakeRedis } from "./fakes/redis.mjs";

export const PASSWORD = "just-for-tests-only";
export const HOST = "invite.test";

export const redis = await startFakeRedis();
export const mail = await startFakeMail();

Object.assign(process.env, {
  FAKE_MAIL_PORT: String(mail.port),
  UPSTASH_REDIS_REST_URL: redis.url,
  UPSTASH_REDIS_REST_TOKEN: "fake",
  GMAIL_USER: "site@example.test",
  GMAIL_APP_PASSWORD: "fake",
  ORGANIZER_EMAIL: "host@example.test",
  INVITATION_ADMIN_PASSWORD: PASSWORD,
});

// 測試途中印出來的錯誤都收起來，最後可以檢查有沒有印到個人資料
export const printed = [];
for (const kind of ["log", "warn", "error", "info"]) {
  console[kind] = (...args) => printed.push(args.map(String).join(" "));
}

export function reset() {
  redis.store.clear();
  redis.state.down = false;
  mail.letters.length = 0;
  mail.state.reject = false;
  process.env.INVITATION_ADMIN_PASSWORD = PASSWORD;
}

export const letters = () => mail.letters.map(openLetter);

const load = (path) => import(`../src/app/api/${path}/route.ts`);
export const routes = {
  content: await load("admin/content"),
  invitation: await load("admin/invitation"),
  registrations: await load("admin/registrations"),
  status: await load("admin/status"),
  system: await load("admin/system"),
  session: await load("admin/session"),
  register: await load("register"),
  public: await load("invitation"),
};

/** 像從自己的網站按下去一樣送一個請求；ip 是 Vercel 填的那一個。 */
export function call(name, method = "GET", { body, cookie, ip = "203.0.113.7", headers = {}, query = "" } = {}) {
  return routes[name][method](
    new Request(`https://${HOST}/api/${name}${query}`, {
      method,
      headers: {
        host: HOST,
        "x-real-ip": ip,
        "sec-fetch-site": "same-origin",
        ...(cookie && { cookie }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export const cookiesOf = (response) =>
  response.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");

export async function login(options = {}) {
  const response = await call("session", "POST", { body: { password: PASSWORD }, ...options });
  if (!response.ok) throw new Error(`登入失敗 ${response.status}`);
  return cookiesOf(response);
}

export const guest = (extra = {}) => ({
  name: "測試來賓",
  lineId: "test.guest",
  email: "guest@example.test",
  referrerName: "",
  ...extra,
});
