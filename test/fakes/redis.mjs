// 假的 Upstash：只聽本機，會記得資料和到期時間。測試和本機試用都用這一支。
import http from "node:http";

export function startFakeRedis(port = 0) {
  const store = new Map();
  const state = { down: false, store, commands: [] };

  const live = (key) => {
    const entry = store.get(key);
    if (entry?.until && entry.until <= Date.now()) store.delete(key);
    return store.get(key);
  };

  function run([name, key, ...rest]) {
    state.commands.push([name, key, ...rest]);
    const entry = live(key);
    const options = rest.map((item) => String(item).toUpperCase());
    switch (String(name).toUpperCase()) {
      case "PING":
        return "PONG";
      case "GET":
        return entry?.value ?? null;
      case "SET": {
        if (options.includes("NX") && entry) return null;
        const seconds = options.indexOf("EX");
        store.set(key, {
          value: String(rest[0]),
          until: seconds > 0 ? Date.now() + Number(rest[seconds + 1]) * 1000 : 0,
        });
        return "OK";
      }
      case "DEL":
        return store.delete(key) ? 1 : 0;
      case "INCRBY":
      case "DECRBY":
      case "INCR":
      case "DECR": {
        const step = Number(rest[0] ?? 1) * (/^DECR/i.test(name) ? -1 : 1);
        const value = Number(entry?.value ?? 0) + step;
        store.set(key, { value: String(value), until: entry?.until ?? 0 });
        return value;
      }
      case "PTTL":
        return entry ? (entry.until ? entry.until - Date.now() : -1) : -2;
      case "LPUSH":
        store.set(key, { value: [...rest.map(String).reverse(), ...(entry?.value ?? [])], until: 0 });
        return store.get(key).value.length;
      case "LRANGE":
        return entry?.value ?? [];
      default:
        throw new Error(`假的 Redis 沒有這個指令：${name}`);
    }
  }

  const encode = (value) =>
    typeof value === "string" && value !== "OK"
      ? Buffer.from(value).toString("base64")
      : Array.isArray(value)
        ? value.map(encode)
        : value;

  const server = http.createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const wrap = request.headers["upstash-encoding"] === "base64" ? encode : (value) => value;
    const reply = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (state.down) return reply(500, { error: "假的 Redis 現在關著" });
    try {
      const body = JSON.parse(text);
      if (/pipeline|multi-exec/.test(request.url)) {
        return reply(200, body.map((command) => ({ result: wrap(run(command)) })));
      }
      return reply(200, { result: wrap(run(body)) });
    } catch (error) {
      return reply(400, { error: error.message });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({
        ...state,
        state,
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => server.close(),
      });
    });
  });
}
