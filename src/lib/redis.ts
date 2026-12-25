import { Redis } from "@upstash/redis";

// The Vercel Upstash integration injects its variables either plain
// (KV_REST_API_URL / UPSTASH_REDIS_REST_URL) or under a custom prefix, e.g.
// this project's former UPSTASH_REDIS_REST_KV_REST_API_URL. Plain names win;
// otherwise take any prefixed match (never the read-only token).
function findEnv(suffixes: string[]) {
  for (const name of suffixes) {
    if (process.env[name]) return process.env[name];
  }
  const key = Object.keys(process.env).find(
    (name) =>
      !name.includes("READ_ONLY") &&
      suffixes.some((suffix) => name.endsWith(`_${suffix}`)) &&
      process.env[name],
  );
  return key ? process.env[key] : undefined;
}

export function getRedisConfig() {
  const url = findEnv(["UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"]);
  const token = findEnv(["UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_TOKEN"]);
  return url && token ? { url, token } : null;
}

export function getRedis() {
  const config = getRedisConfig();
  if (!config) throw new Error("Upstash Redis is not configured");
  return new Redis(config);
}

/** 給次數限制用：兩秒內沒回應就放棄，不讓人一直等。 */
export function getQuickRedis() {
  const config = getRedisConfig();
  return config
    ? new Redis({ ...config, retry: false, signal: () => AbortSignal.timeout(2000) })
    : null;
}
