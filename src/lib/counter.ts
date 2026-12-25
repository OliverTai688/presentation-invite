// 次數記在 Redis，所有機器共用，時間到自己消失。
// Redis 沒設定或連不上時改記在這台機器的記憶體，不會變成完全不擋。
import { createHash } from "node:crypto";
import { logProblem } from "./log";
import { getQuickRedis } from "./redis";

export const MINUTE = 60;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

type Memo = { used: number; until: number };
const memory = new Map<string, Memo>();
const MEMORY_LIMIT = 5000;

// who 只留指紋，不存網路位址和信箱
const keyOf = (name: string, who: string) =>
  `invitation:count:${name}:${createHash("sha256").update(who).digest("base64url").slice(0, 22)}`;

function memo(key: string, seconds: number) {
  const now = Date.now();
  const found = memory.get(key);
  if (found && found.until > now) return found;
  if (memory.size >= MEMORY_LIMIT) {
    for (const [old, { until }] of memory) if (until <= now) memory.delete(old);
    if (memory.size >= MEMORY_LIMIT) memory.delete(memory.keys().next().value!);
  }
  const fresh = { used: 0, until: now + seconds * 1000 };
  memory.set(key, fresh);
  return fresh;
}

/** 記一次，回傳這段時間用了幾次、還有幾秒重新開始算。時間從第一次開始，不會越擋越久。 */
export async function count(name: string, who: string, seconds: number, amount = 1) {
  const key = keyOf(name, who);
  try {
    const redis = getQuickRedis();
    if (redis) {
      const [, used, left] = await redis
        .multi()
        .set(key, 0, { nx: true, ex: seconds })
        .incrby(key, amount)
        .pttl(key)
        .exec<[unknown, number, number]>();
      return { used, wait: Math.max(1, Math.ceil(left / 1000)) };
    }
  } catch (error) {
    logProblem("Counter fell back to memory", error);
  }
  const entry = memo(key, seconds);
  entry.used += amount;
  return { used: entry.used, wait: Math.max(1, Math.ceil((entry.until - Date.now()) / 1000)) };
}

/** 退回剛剛記的次數。 */
export async function uncount(name: string, who: string, seconds: number, amount = 1) {
  await count(name, who, seconds, -amount);
}

/** 這個對象重新開始算。 */
export async function clearCount(name: string, who: string) {
  const key = keyOf(name, who);
  memory.delete(key);
  try {
    await getQuickRedis()?.del(key);
  } catch (error) {
    logProblem("Counter could not be cleared", error);
  }
}

/** 只看，不記。 */
export async function readCount(name: string, who: string) {
  const key = keyOf(name, who);
  try {
    const redis = getQuickRedis();
    if (redis) return Number((await redis.get<number>(key)) ?? 0);
  } catch (error) {
    logProblem("Counter could not be read", error);
  }
  const entry = memory.get(key);
  return entry && entry.until > Date.now() ? entry.used : 0;
}

/** 「3 分鐘」「5 小時」：給人看的等待時間，一律往上取。 */
export function waitText(seconds: number) {
  const minutes = Math.ceil(seconds / MINUTE);
  return minutes < 60 ? `${minutes} 分鐘` : `${Math.ceil(minutes / 60)} 小時`;
}
