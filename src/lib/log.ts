/**
 * 只記「哪裡出錯、哪一種錯」。套件的錯誤訊息常常帶著整筆資料
 * （姓名、信箱、連線位置），所以訊息本身不印。
 */
export function logProblem(where: string, error: unknown) {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  const kind = [name, code].filter((part) => typeof part === "string").join(" ");
  console.error(`${where}（${kind || "unknown"}）`);
}
