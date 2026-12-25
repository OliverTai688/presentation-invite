// 掛上這支之後，程式連不到外面：寄信改送到本機的假伺服器，其他對外連線一律擋下。
// 用法：FAKE_MAIL_PORT=4416 NODE_OPTIONS="--import <這個檔>" npm start
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";

const local = (host) => !host || ["127.0.0.1", "localhost", "::1"].includes(host);

for (const family of ["resolve4", "resolve6"]) {
  dns.Resolver.prototype[family] = (_name, ...rest) =>
    process.nextTick(rest.at(-1), null, family === "resolve4" ? ["127.0.0.1"] : []);
}

tls.connect = (options, done) => {
  if (options?.port !== 465) throw new Error("測試時不能連到外面");
  return net.connect({ host: "127.0.0.1", port: Number(process.env.FAKE_MAIL_PORT) }, done);
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (target && typeof target === "object" && target.port && !local(target.host)) {
    throw new Error("測試時不能連到外面");
  }
  return connect.apply(this, args);
};
