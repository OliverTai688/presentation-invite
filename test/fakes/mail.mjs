// 假的寄信伺服器：只聽本機，信收下來放在記憶體裡，不會寄出去。
import net from "node:net";

export function startFakeMail(port = 0) {
  const letters = [];
  const state = { reject: false };

  const server = net.createServer((socket) => {
    let buffer = "";
    let reading = false;
    let letter = { to: [], raw: "" };
    const say = (line) => socket.write(`${line}\r\n`);
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (reading) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          // 寄信規則會在行首的點前面多加一個點，收下時還原
          letters.push({ ...letter, raw: buffer.slice(0, end).replace(/^\.\./gm, ".") });
          letter = { to: [], raw: "" };
          buffer = buffer.slice(end + 5);
          reading = false;
          say("250 OK");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) socket.write("250-fake\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (/^AUTH/i.test(line)) say("235 OK");
        else if (/^MAIL/i.test(line)) say(state.reject ? "550 no" : "250 OK");
        else if (/^RCPT/i.test(line)) {
          letter.to.push(line.match(/<(.*)>/)?.[1] ?? "");
          say("250 OK");
        } else if (/^DATA/i.test(line)) {
          reading = true;
          say("354 go");
        } else if (/^QUIT/i.test(line)) {
          say("221 bye");
          socket.end();
        } else say("250 OK");
      }
    });
    say("220 fake");
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({ letters, state, port: server.address().port, close: () => server.close() });
    });
  });
}

/** 把信件原始內容解開成標題和內文，方便檢查。 */
export function openLetter({ to, raw }) {
  const [head, ...rest] = raw.split("\r\n\r\n");
  const header = head.replace(/\r\n[ \t]+/g, " ");
  const subject = (header.match(/^Subject: (.*)$/im)?.[1] ?? "")
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?UTF-8\?(B|Q)\?(.*?)\?=/gi, (_, kind, text) =>
      kind.toUpperCase() === "B"
        ? Buffer.from(text, "base64").toString("latin1")
        : text.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (__, hex) => String.fromCharCode(parseInt(hex, 16))),
    );
  const body = rest.join("\r\n\r\n");
  const decoded = /Content-Transfer-Encoding: base64/i.test(header)
    ? Buffer.from(body, "base64").toString("utf8")
    : Buffer.from(
        body.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
        "latin1",
      ).toString("utf8");
  return { to, header, subject: Buffer.from(subject, "latin1").toString("utf8"), html: decoded };
}
