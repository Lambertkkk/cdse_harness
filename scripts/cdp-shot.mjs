/**
 * 通过 CDP 截图：可先执行一段 JS（如点击某个 tab），再 Page.captureScreenshot。
 * 用法：node scripts/cdp-shot.mjs <out.png> [jsToEval | @file.js]
 *
 * 注：多行 JS 经 shell 传参容易被截断，用 @file.js 从文件读更可靠。
 */
import { readFileSync, writeFileSync } from "node:fs";

const out = process.argv[2] || "shot.png";
const arg = process.argv[3] || "";
const js = arg.startsWith("@") ? readFileSync(arg.slice(1), "utf8") : arg;

const list = await (await fetch("http://127.0.0.1:9333/json/list")).json();
const page = list.find((t) => t.type === "page" && t.url.includes("8777")) || list[0];
if (!page) throw new Error("没有可用的页面 target");

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}

ws.addEventListener("message", (ev) => {
  let msg;
  try {
    msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
  } catch {
    return; // CDP 偶有非 JSON 帧，忽略即可
  }
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
});

ws.addEventListener("error", (e) => {
  console.error("CDP websocket error:", e?.message || e);
  process.exit(1);
});

await new Promise((r) => ws.addEventListener("open", r, { once: true }));

if (js) {
  const r = await send("Runtime.evaluate", { expression: js, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("JS 执行出错: " + JSON.stringify(r.exceptionDetails));
  console.log("eval:", JSON.stringify(r.result?.value ?? null));
  await new Promise((r) => setTimeout(r, 900));
}

// 窗口被遮挡/最小化时，不带 clip 的 captureScreenshot 会一直等合成帧而挂住；
// 显式给出视口区域即可绕开。
await send("Page.bringToFront").catch(() => {});
const { cssLayoutViewport: vp } = await send("Page.getLayoutMetrics");
const shot = await send("Page.captureScreenshot", {
  format: "png",
  captureBeyondViewport: false,
  clip: { x: 0, y: 0, width: vp.clientWidth, height: vp.clientHeight, scale: 1 },
});
writeFileSync(out, Buffer.from(shot.data, "base64"));
console.log("saved", out);
// 显式退出：WebSocket 关闭后事件循环可能仍有句柄，导致脚本挂住
process.exit(0);
