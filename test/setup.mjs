// 讓 node:test 直接讀 src 裡的 TypeScript：認得「@/」開頭和沒寫副檔名的路徑。
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import "./fakes/no-outside.mjs";

const src = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    const base = specifier.startsWith("@/")
      ? new URL(specifier.slice(2), src)
      : specifier.startsWith(".") && context.parentURL?.startsWith(src.href)
        ? new URL(specifier, context.parentURL)
        : null;
    if (base && existsSync(`${fileURLToPath(base)}.ts`)) {
      return next(pathToFileURL(`${fileURLToPath(base)}.ts`).href, context);
    }
    return next(specifier, context);
  },
});
