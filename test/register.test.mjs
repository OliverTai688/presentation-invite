import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { call, guest, letters, login, mail, printed, redis, reset } from "./helpers.mjs";

beforeEach(reset);
after(() => {
  redis.close();
  mail.close();
});

const register = (body = {}, options = {}) => call("register", "POST", { body: guest(body), ...options });
const list = async () =>
  (await (await call("registrations", "GET", { cookie: await login({ ip: "192.0.2.254" }) })).json()).registrations;
const to = (address) => letters().filter((letter) => letter.to.includes(address));

test("一般報名：存起來、兩封信、回傳序號，不回傳別的資料", async () => {
  const response = await register();
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.match(json.coupon.code, /^BNI1203-[0-9A-Z]{6}$/);
  assert.equal(json.email.attendeeEmailSent, true);
  assert.deepEqual(json.registration, { name: "測試來賓" });
  assert.deepEqual(letters().map((letter) => letter.to[0]).sort(), ["guest@example.test", "host@example.test"]);
  assert.equal((await list()).length, 1);
});

test("同一個人再報一次：更新資料、序號不變、不再寄信", async () => {
  const first = await (await register()).json();
  const second = await (await register({ lineId: "new.id" })).json();
  assert.equal(second.coupon.code, first.coupon.code);
  assert.equal(second.updated, true);
  assert.deepEqual(second.email, { attendeeEmailSent: false });
  assert.equal(letters().length, 2);
  const [entry, ...more] = await list();
  assert.equal(more.length, 0);
  assert.equal(entry.lineId, "new.id");
  assert.ok(entry.updatedAt);
  assert.equal(entry.mail, undefined);
});

test("一家人共用一個信箱：每個人都留著，確認信只寄一封，主辦方每位都收到", async () => {
  for (const name of ["家人甲", "家人乙", "家人丙", "家人丁"]) {
    assert.equal((await register({ name })).status, 200);
  }
  assert.equal(to("guest@example.test").length, 1);
  assert.equal(to("host@example.test").length, 4);
  assert.deepEqual((await list()).map(({ mail: note }) => note), ["repeat", "repeat", "repeat", undefined]);
});

test("加號和 Gmail 的點都算同一個信箱", async () => {
  await register({ email: "a.b@gmail.com" });
  await register({ email: "ab+1@gmail.com" });
  await register({ email: "A.B+2@googlemail.com" });
  assert.equal(letters().filter((letter) => !letter.to.includes("host@example.test")).length, 1);
});

test("一次塞很多收件人的信箱不收", async () => {
  for (const email of ["a,b@example.test", "x<b@example.test>", "a@example.test,b@example.test", "a b@example.test", "\"a\"@example.test", "a@b", "a@example.test\r\nBcc: b@example.test"]) {
    assert.equal((await register({ email })).status, 400, email);
  }
  assert.equal(letters().length, 0);
});

test("同一個來源 10 分鐘 5 次、一天 20 次，畫面說要等多久", async () => {
  const one = (i) => register({ name: `來賓${i}`, email: `g${i}@example.test` }, { headers: { "x-forwarded-for": `198.51.100.${i}` } });
  for (let i = 0; i < 5; i += 1) assert.equal((await one(i)).status, 200);
  const blocked = await one(5);
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /請 (9|10) 分鐘後再試/);
  assert.equal((await register({}, { ip: "203.0.113.99" })).status, 200);

  const forgetTenMinutes = () => {
    for (const key of redis.store.keys()) if (key.includes("register-10m")) redis.store.delete(key);
  };
  for (let i = 5; i < 20; i += 1) {
    if (i % 5 === 0) forgetTenMinutes();
    assert.equal((await one(i)).status, 200, String(i));
  }
  forgetTenMinutes();
  const day = await one(20);
  assert.equal(day.status, 429);
  assert.match((await day.json()).error, /24 小時後再試/);
});

test("填錯不算次數", async () => {
  for (let i = 0; i < 8; i += 1) assert.equal((await register({ email: "not-an-email" })).status, 400);
  assert.equal((await register()).status, 200);
});

test("全站一天 200 封：滿了照收報名、不寄信，後台看得到，明天可以再寄", async () => {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
  const { count } = await import("../src/lib/counter.ts");
  await count("mails", day, 3600, 199);
  const response = await register();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).email.attendeeEmailSent, false);
  assert.equal(letters().length, 0);
  assert.equal((await list())[0].mail, "limit");
  await count("mails", day, 3600, -199);
  await register();
  assert.equal(to("guest@example.test").length, 1);
  assert.equal((await list())[0].mail, undefined);
});

test("欄位太長、內容太大、不是 JSON 都不收", async () => {
  for (const [field, size] of [["name", 41], ["lineId", 61], ["referrerName", 41], ["email", 161]]) {
    const value = field === "email" ? `${"a".repeat(size)}@example.test` : "字".repeat(size);
    const response = await register({ [field]: value });
    assert.equal(response.status, 400, field);
    assert.match((await response.json()).error, /個字以內/);
  }
  assert.equal((await register({ note: "x".repeat(20_000) })).status, 400);
  assert.equal((await register({}, { headers: { "content-type": "text/plain" } })).status, 400);
  assert.equal(letters().length, 0);
});

test("藏起來的欄位有填就不收；別的網站送來的不收", async () => {
  assert.equal((await register({ extra: "x" })).status, 400);
  assert.equal((await register({}, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await list()).length, 0);
  assert.equal(letters().length, 0);
});

test("信裡別人填的字只當純文字，像網址的字不會變成連結", async () => {
  await register({
    name: "<b>x</b> www.evil.test",
    lineId: "http://evil.test/a",
    referrerName: "evil.test \"'",
  });
  for (const letter of letters()) {
    const whole = `${letter.subject}\n${letter.html}`;
    assert.ok(!whole.includes("evil.test"), "網址要斷開");
    assert.ok(!whole.includes("://"), "沒有網址");
    assert.ok(!letter.html.includes("<b>"), "標籤要變成文字");
    assert.ok(!/<a[^>]*href/i.test(letter.html));
  }
  assert.match(to("guest@example.test")[0].html, /&lt;b&gt;x/);
});

test("主辦方信裡的正常 LINE ID 不插看不見的字", async () => {
  await register({ lineId: "amy.chen_01" });
  assert.ok(to("host@example.test")[0].html.includes("amy<span>.</span>chen_01"));
});

test("信寄不出去：報名照存、後台看得到，下次可以再寄", async () => {
  mail.state.reject = true;
  const response = await register();
  assert.equal(response.status, 200);
  assert.equal((await list())[0].mail, "failed");
  mail.state.reject = false;
  await register();
  assert.equal(to("guest@example.test").length, 1);
});

test("紀錄裡沒有姓名、信箱、LINE", async () => {
  mail.state.reject = true;
  await register();
  const text = printed.join("\n");
  assert.ok(text.includes("Confirmation email failed"));
  for (const secret of ["測試來賓", "example.test", "test.guest", "evil"]) assert.ok(!text.includes(secret), secret);
});
