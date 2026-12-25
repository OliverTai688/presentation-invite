import assert from "node:assert/strict";
import { createHmac, scryptSync } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { call, cookiesOf, login, mail, PASSWORD, printed, redis, reset } from "./helpers.mjs";
import { defaultInvitationContent as content } from "../src/lib/invitation-content.ts";
import { adminCookieName, isSignedIn } from "../src/lib/admin-auth.ts";

beforeEach(reset);
after(() => {
  redis.close();
  mail.close();
});

const DOORS = [
  ["content", "GET"],
  ["content", "POST"],
  ["invitation", "GET"],
  ["invitation", "PUT"],
  ["registrations", "GET"],
  ["status", "GET"],
  ["system", "GET"],
  ["session", "GET"],
];
const bodyFor = (method) => (method === "GET" ? undefined : content);

function token({ password = PASSWORD, purpose = "session", until = Date.now() + 3_600_000 } = {}) {
  const key = scryptSync(password, "presentation-invite/admin/v1", 32);
  const body = `${until}.${"a".repeat(16)}`;
  return `${body}.${createHmac("sha256", key).update(`${purpose}:${body}`).digest("base64url")}`;
}
const tampered = () => {
  const good = token();
  return good.slice(0, -2) + (good.at(-2) === "A" ? "B" : "A") + good.at(-1);
};

const visitors = {
  沒登入: () => undefined,
  沒有簽章的記號: () => Buffer.from(`admin:${PASSWORD}`).toString("base64"),
  亂改簽章: tampered,
  改到期時間: () => token().replace(/^\d{13}/, String(Date.now() + 9_000_000)),
  過期: () => token({ until: Date.now() - 1000 }),
  期限長得不合理: () => token({ until: Date.now() + 40 * 3_600_000 }),
  別組密碼簽的: () => token({ password: "another-password" }),
  拿裝置記號來用: () => token({ purpose: "device" }),
};

for (const [who, make] of Object.entries(visitors)) {
  test(`後台介面 × ${who}：全部 401`, async () => {
    const value = make();
    for (const [name, method] of DOORS) {
      const response = await call(name, method, {
        cookie: value && `${adminCookieName}=${value}`,
        body: bodyFor(method),
      });
      assert.equal(response.status, 401, `${method} ${name}`);
      assert.deepEqual(Object.keys(await response.json()), ["error"]);
    }
    assert.equal(redis.store.has("invitation:2026-12-03:content"), false);
  });
}

test("真的登入：每一支都能用", async () => {
  const cookie = await login();
  for (const [name, method] of DOORS) {
    const response = await call(name, method, { cookie, body: bodyFor(method) });
    assert.equal(response.status, 200, `${method} ${name}`);
  }
});

test("只認登入記號，網址和標頭裡的字都不看", async () => {
  for (const [name, method] of DOORS) {
    const response = await call(name, method, {
      query: `?password=${PASSWORD}`,
      headers: { "x-admin-password": PASSWORD },
      body: bodyFor(method),
    });
    assert.equal(response.status, 401, `${method} ${name}`);
  }
});

test("登入記號：httpOnly、lax、12 小時、正式環境 secure，不含密碼", async () => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const response = await call("session", "POST", { body: { password: PASSWORD } });
  process.env.NODE_ENV = before;
  const [session] = response.headers.getSetCookie();
  for (const part of ["HttpOnly", "SameSite=Lax", "Secure", "Max-Age=43200", "Path=/"]) {
    assert.ok(session.includes(part), part);
  }
  assert.ok(!session.includes(PASSWORD));
  assert.ok(!session.includes(Buffer.from(PASSWORD).toString("base64").slice(0, 12)));
});

test("前後多打的空白不算錯；換密碼後舊的記號失效", async () => {
  const response = await call("session", "POST", { body: { password: ` ${PASSWORD} ` } });
  assert.equal(response.status, 200);
  const cookie = cookiesOf(response);
  process.env.INVITATION_ADMIN_PASSWORD = "changed-to-another";
  assert.equal((await call("content", "GET", { cookie })).status, 401);
});

test("很短的密碼照樣能登入，系統狀態給一句提醒", async () => {
  process.env.INVITATION_ADMIN_PASSWORD = "abc";
  const response = await call("session", "POST", { body: { password: "abc" } });
  assert.equal(response.status, 200);
  const { checks } = await (await call("status", "GET", { cookie: cookiesOf(response) })).json();
  assert.match(checks.find(({ key }) => key === "adminPassword").detail, /建議換長一點/);
});

test("登出以後，留著的記號也不能用", async () => {
  const cookie = await login();
  const response = await call("session", "DELETE", { cookie });
  assert.equal(response.status, 200);
  assert.match(response.headers.getSetCookie()[0], /Max-Age=0/);
  assert.equal((await call("content", "GET", { cookie })).status, 401);
});

test("沒設密碼：猜什麼都進不去，介面全部拒絕", async () => {
  for (const unset of [undefined, "", "   "]) {
    if (unset === undefined) delete process.env.INVITATION_ADMIN_PASSWORD;
    else process.env.INVITATION_ADMIN_PASSWORD = unset;
    for (const password of ["", " ", "password", "undefined"]) {
      const response = await call("session", "POST", { body: { password } });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error, "後台密碼還沒設定");
    }
    for (const [name, method] of DOORS) {
      for (const cookie of [undefined, `${adminCookieName}=${token({ password: "" })}`]) {
        const response = await call(name, method, { cookie, body: bodyFor(method) });
        assert.equal(response.status, 401, `${method} ${name}`);
      }
    }
    assert.equal(await isSignedIn(token({ password: "" })), false);
  }
});

const wrong = (options) => call("session", "POST", { body: { password: "wrong" }, ...options });
const right = (options) => call("session", "POST", { body: { password: PASSWORD }, ...options });

test("同一個來源錯 5 次要等，對的密碼也要等，別的來源不受影響", async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await wrong()).status, 401);
  const blocked = await right();
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /請 1[45] 分鐘後再試/);
  assert.ok(Number(blocked.headers.get("retry-after")) <= 900);
  assert.equal((await right({ ip: "203.0.113.8" })).status, 200);
});

test("自己填的來源標頭騙不過；站在 Cloudflare 後面認得出真正的人", async () => {
  for (let i = 0; i < 5; i += 1) {
    await wrong({ headers: { "x-forwarded-for": `198.51.100.${i}`, "cf-connecting-ip": `198.51.100.${i}` } });
  }
  assert.equal((await wrong({ headers: { "x-forwarded-for": "198.51.100.99" } })).status, 429);

  reset();
  const viaCloudflare = (person, edge) => ({ ip: `104.16.0.${edge}`, headers: { "cf-connecting-ip": person } });
  for (let i = 0; i < 5; i += 1) await wrong(viaCloudflare("198.51.100.1", i));
  assert.equal((await wrong(viaCloudflare("198.51.100.1", 9))).status, 429);
  assert.equal((await wrong(viaCloudflare("198.51.100.2", 9))).status, 401);
});

test("同一段 IPv6 算同一個來源", async () => {
  for (let i = 1; i <= 5; i += 1) await wrong({ ip: `2001:db8:1:2::${i}` });
  assert.equal((await wrong({ ip: "2001:db8:1:2:ffff::1" })).status, 429);
  assert.equal((await wrong({ ip: "2001:db8:1:3::1" })).status, 401);
});

test("同時送 30 個也只算 5 次", async () => {
  const answers = await Promise.all(Array.from({ length: 30 }, () => wrong()));
  assert.equal(answers.filter(({ status }) => status === 401).length, 5);
});

test("換很多來源猜：全站 60 次先擋；登入過的裝置照樣進得來；單一來源灌不爆", async () => {
  const known = await login({ ip: "192.0.2.200" });
  for (let i = 0; i < 100; i += 1) await wrong({ ip: "192.0.2.1" });
  assert.equal((await right({ ip: "192.0.2.2" })).status, 200);
  for (let i = 0; i < 60; i += 1) await wrong({ ip: `198.51.100.${i}` });
  assert.equal((await right({ ip: "192.0.2.3" })).status, 429);
  const device = known.split("; ").find((part) => part.startsWith("invitation-admin-device"));
  assert.equal((await right({ ip: "192.0.2.3", cookie: device })).status, 200);
});

test("Redis 連不上：還是會擋，本人也還是進得來", async () => {
  redis.state.down = true;
  assert.equal((await right({ ip: "192.0.2.50" })).status, 200);
  for (let i = 0; i < 5; i += 1) assert.equal((await wrong({ ip: "192.0.2.51" })).status, 401);
  assert.equal((await right({ ip: "192.0.2.51" })).status, 429);
});

test("時間到就重新開始算，被擋的時候再試不會越等越久", async () => {
  for (let i = 0; i < 9; i += 1) await wrong();
  const until = [...redis.store.values()].map((entry) => entry.until);
  assert.ok(until.every((time) => time <= Date.now() + 900_000));
  for (const entry of redis.store.values()) entry.until = Date.now() - 1;
  assert.equal((await right()).status, 200);
});

test("別的網站送來的修改、登入、登出都不收", async () => {
  const cookie = await login();
  const outside = [
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
    { "sec-fetch-site": "", origin: "https://other.test" },
    { "sec-fetch-site": "", origin: "null" },
    { "sec-fetch-site": "" },
  ];
  for (const headers of outside) {
    for (const [name, method] of [["content", "POST"], ["invitation", "PUT"], ["session", "DELETE"]]) {
      const response = await call(name, method, { cookie, headers, body: content });
      assert.equal(response.status, 403, `${name} ${JSON.stringify(headers)}`);
    }
    assert.equal((await right({ headers })).status, 403);
  }
  const older = { "sec-fetch-site": "", origin: "https://invite.test" };
  assert.equal((await call("content", "POST", { cookie, headers: older, body: content })).status, 200);
});

test("圖片只收站內路徑、連結只收 http/https；存著的舊資料也再檢查一次", async () => {
  const cookie = await login();
  const save = (change) => call("content", "POST", { cookie, body: { ...content, ...change } });
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "example.test/me"]) {
    assert.equal((await save({ linkedinUrl: bad })).status, 400, bad);
    assert.equal((await save({ meetNuvaUrl: bad })).status, 400, bad);
  }
  for (const bad of ["//other.test/a.png", "/\\other.test/a.png", "javascript:alert(1)", "http://other.test/a.png", "/../a.png"]) {
    assert.equal((await save({ posterImagePath: bad })).status, 400, bad);
    assert.equal((await save({ speakers: [{ name: "講者甲", photo: bad }] })).status, 400, bad);
  }
  assert.equal((await save({ linkedinUrl: "https://example.test/me", posterImagePath: "/海報.jpg" })).status, 200);

  redis.store.set("invitation:2026-12-03:content", {
    until: 0,
    value: JSON.stringify({
      linkedinUrl: "javascript:alert(1)",
      posterImagePath: "//other.test/a.png",
      speakers: [{ name: "講者甲", photo: "data:text/html,x" }],
      organizerEmail: "host@example.test",
    }),
  });
  const shown = (await (await call("public")).json()).content;
  assert.deepEqual([shown.linkedinUrl, shown.posterImagePath, shown.speakers[0].photo], ["", "", ""]);
  assert.equal(shown.organizerEmail, "");
});

test("系統狀態不印設定的值、信箱和主機", async () => {
  process.env.SITE_URL = "https://site-address.test";
  const text = await (await call("status", "GET", { cookie: await login() })).text();
  for (const secret of [PASSWORD, "example.test", "site-address", "127.0.0.1"]) {
    assert.ok(!text.includes(secret), secret);
  }
});

test("紀錄裡沒有密碼", () => {
  assert.ok(printed.length > 0);
  assert.ok(!printed.join("\n").includes(PASSWORD));
});
