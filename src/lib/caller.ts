// 次數限制用的「這是誰」：找出真正送出請求的網路位址。
import { BlockList, isIP } from "node:net";

// Cloudflare 公布的位址範圍。
// 來源：https://www.cloudflare.com/ips-v4 、https://www.cloudflare.com/ips-v6（2026-12-26 讀的）
// 很少變動；變了沒跟上時，會照舊用 x-real-ip 算，不會壞掉。
const CLOUDFLARE = {
  ipv4: [
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
    "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
    "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  ],
  ipv6: [
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
    "2a06:98c0::/29", "2c0f:f248::/32",
  ],
} as const;

const cloudflare = new BlockList();
for (const family of ["ipv4", "ipv6"] as const) {
  for (const range of CLOUDFLARE[family]) {
    const [start, bits] = range.split("/");
    cloudflare.addSubnet(start, Number(bits), family);
  }
}

type Address = { ip: string; family: "ipv4" | "ipv6" };

// 借網址解析器把 IPv6 的各種寫法變成同一種八段
function groupsOf(ip: string) {
  const [left, right] = new URL(`http://[${ip}]`).hostname
    .slice(1, -1)
    .split("::")
    .map((side) => (side ? side.split(":") : []));
  return right
    ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    : left;
}

function parse(text: string | null): Address | null {
  const ip = (text ?? "").trim();
  const family = isIP(ip);
  if (family === 4) return { ip, family: "ipv4" };
  if (family !== 6 || ip.includes("%")) return null;
  const groups = groupsOf(ip);
  if (groups.slice(0, 6).join(":") !== "0:0:0:0:0:ffff") return { ip, family: "ipv6" };
  // 包在 IPv6 裡的 IPv4 拆出來
  const bytes = groups
    .slice(6)
    .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]);
  return { ip: bytes.join("."), family: "ipv4" };
}

/**
 * Vercel 會自己填 x-real-ip、x-forwarded-for，外面的人改不了。
 * 前面多了 Cloudflare 時，x-real-ip 是 Cloudflare 的機器，真正的人在 cf-connecting-ip；
 * 不是從 Cloudflare 來的，cf-connecting-ip 是對方自己寫的，不看。
 */
export function callerIp(request: Request) {
  const real = parse(request.headers.get("x-real-ip"));
  const near =
    real ?? parse((request.headers.get("x-forwarded-for") ?? "").split(",")[0]);
  if (!near) return "unknown";
  const behind =
    real && cloudflare.check(real.ip, real.family)
      ? parse(request.headers.get("cf-connecting-ip"))
      : null;
  const person = behind ?? near;
  // 一個家裡或一支手機分到的是一整段 IPv6，前 64 位當同一個來源
  return person.family === "ipv4"
    ? person.ip
    : `${groupsOf(person.ip).slice(0, 4).join(":")}::/64`;
}
