// Trae 直连 helper（由 trae_bridge.py 按请求调用，stdin 收 JSON，stdout 输出一行 OpenAI 响应 JSON）。
//
// 模仿 DSH 的 dsh-connect-trae 插件主通道（SOLO）：读插件自己的登录凭据文件
// ~/.dsh/.trae-auth.cn.json（DSH 插件与 Trae 桌面端共同维护的本地登录态），
// 以 agent-task 头（Cloud-IDE-JWT + X-Ide-Token + x-uid + 设备身份头）POST
// {cn 网关}/api/agent/v3/llm_utils_chat，body 为 prepareSoloBody 同形清洗
// （content 字符串化、developer→system、tool_calls.function→function_call、
// tools.parameters 做 draft-3→draft-4 归一后字符串化），收集 SSE 组装成
// OpenAI 响应。令牌只在本进程内存中，从不打印到 stdout/stderr。
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

function fail(status, message, code = "trae_error") {
  process.stdout.write(JSON.stringify({ error: { message, type: code, code: String(status) } }) + "\n");
  process.exit(0);
}

const CN_CHAT = "https://trae-api-cn.mchost.guru";
const SOLO_PATH = "/api/agent/v3/llm_utils_chat";
const VERSION_CODE_FALLBACK = "20260716"; // 与插件 TRAE_VERSION_CODE_FALLBACK 一致
const APP_ID = "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8";

function loadCredential() {
  const file = process.env.TRAE_AUTH_FILE || join(homedir(), ".dsh", ".trae-auth.cn.json");
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Object.assign(new Error(`找不到 Trae 登录凭据文件（${file}）。请先在 Trae 或 DSH 中登录一次`), { status: 401 });
  }
  const now = Date.now();
  const creds = (doc.credentials || []).filter((c) => c.accessToken);
  const cred = creds.find((c) => (c.expiresAtMs || 0) > now) || creds[0];
  if (!cred) throw Object.assign(new Error("凭据文件里没有可用令牌，请在 Trae 中重新登录"), { status: 401 });
  if ((cred.expiresAtMs || 0) <= now) {
    throw Object.assign(new Error("Trae 登录令牌已过期，请打开 Trae/DSH 重新登录后重试（插件会自动刷新该文件）"), { status: 401 });
  }
  return cred;
}

function loadIdentity() {
  const file = join(homedir(), ".cdse-harness", "trae-identity.json");
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    if (doc.machineId && doc.deviceId) return doc;
  } catch {}
  const identity = { machineId: randomUUID(), deviceId: randomUUID() };
  try {
    mkdirSync(join(homedir(), ".cdse-harness"), { recursive: true });
    writeFileSync(file, JSON.stringify(identity) + "\n", "utf8");
  } catch {}
  return identity;
}

// draft-3 → draft-4：把属性Schema内 `required: true` 提升到父级 required 数组（与插件 normalizeTraeToolSchema 同义）
function normalizeSchema(node) {
  if (Array.isArray(node)) return node.map(normalizeSchema);
  if (node && typeof node === "object") {
    const out = {};
    const required = [];
    for (const [k, v] of Object.entries(node)) {
      if (k === "properties" && v && typeof v === "object") {
        const props = {};
        for (const [pk, pv] of Object.entries(v)) {
          if (pv && typeof pv === "object" && pv.required === true) {
            required.push(pk);
            const { required: _drop, ...rest } = pv;
            props[pk] = normalizeSchema(rest);
          } else {
            props[pk] = normalizeSchema(pv);
          }
        }
        out[k] = props;
      } else {
        out[k] = normalizeSchema(v);
      }
    }
    if (required.length) {
      out.required = [...new Set([...(Array.isArray(out.required) ? out.required : []), ...required])];
    }
    return out;
  }
  return node;
}

function prepareSoloBody(req) {
  const messages = (req.messages || []).map((m) => {
    const msg = { ...m };
    if (msg.role === "developer") msg.role = "system";
    if (typeof msg.content === "string") msg.content = [{ type: "text", text: msg.content }];
    if (msg.role === "assistant" && Array.isArray(msg.tool_calls)) {
      msg.tool_calls = msg.tool_calls.map((c) => {
        if (c && typeof c === "object" && c.function && typeof c.function === "object") {
          const { function: fn, ...rest } = c;
          return { ...rest, function_call: fn };
        }
        return c;
      });
    }
    return msg;
  });
  const model = String(req.model || "deepseek-v4.1-flash");
  const body = {
    messages,
    model,
    config_name: model,
    function: req.function || "solo_work_lite",
    stream: true,
    session_id: req.session_id || randomUUID(),
  };
  if (Array.isArray(req.tools) && req.tools.length) {
    body.tools = req.tools.map((t) => {
      const tool = structuredClone(t);
      const fn = tool.function || tool;
      if (fn && typeof fn === "object" && fn.parameters && typeof fn.parameters === "object") {
        fn.parameters = JSON.stringify(normalizeSchema(fn.parameters));
      }
      return tool;
    });
  }
  if (req.max_tokens !== undefined) body.max_tokens = req.max_tokens;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.reasoning_effort !== undefined) body.reasoning_effort = req.reasoning_effort;
  return body;
}

async function main() {
  const raw = await new Promise((resolve) => {
    let buf = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { buf += c; });
    process.stdin.on("end", () => resolve(buf));
  });
  let req;
  try { req = JSON.parse(raw); } catch { return fail(400, "invalid JSON from bridge", "invalid_request"); }

  let cred;
  try {
    cred = loadCredential();
  } catch (e) {
    return fail(e.status || 401, String(e.message || e), "unauthorized");
  }
  const identity = loadIdentity();
  const requestId = randomUUID();
  const traceId = requestId.replaceAll("-", "").slice(0, 32);
  const headers = {
    "Authorization": `Cloud-IDE-JWT ${cred.accessToken}`,
    "X-Ide-Token": cred.accessToken,
    "x-plugin-channel": "icube-ai",
    "User-Agent": "Trae/unknown",
    "x-app-id": APP_ID,
    "x-machine-id": identity.machineId,
    "x-device-id": identity.deviceId,
    "x-device-type": "windows",
    "x-ide-version-type": "stable",
    "x-app-version-code": VERSION_CODE_FALLBACK,
    "x-ide-version-code": VERSION_CODE_FALLBACK,
    "x-custom-trace-id": traceId,
    "x-flow-traceparent": `04-${traceId}-${traceId.slice(0, 16)}-01`,
    "request-traffic-type": "prod",
    "Content-Type": "application/json",
    "X-Cloudide-Token": cred.accessToken,
    "x-uid": cred.userId || "",
    "x-request-id": requestId,
    "x-trae-request-id": requestId,
    "Accept": "text/event-stream",
  };

  let resp;
  try {
    resp = await fetch(`${CN_CHAT}${SOLO_PATH}`, {
      method: "POST", headers, body: JSON.stringify(prepareSoloBody(req)),
      signal: AbortSignal.timeout(300000),
    });
  } catch (e) {
    return fail(502, `Trae 云端传输失败：${String(e && e.message || e)}`, "server");
  }
  if (!resp.ok) {
    const text = (await resp.text()).slice(0, 800);
    return fail(resp.status, `Trae 云端返回 HTTP ${resp.status}：${text}`, "upstream_error");
  }

  let content = "", reasoning = "", finish = "stop", usage = null;
  let upstreamError = null;
  const toolAcc = new Map();
  const decoder = new TextDecoder();
  let buf = "";
  let eventType = "";
  const handleLine = (line) => {
    if (line.startsWith("event:")) { eventType = line.slice(6).trim(); return; }
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") return;
    let obj;
    try { obj = JSON.parse(payload); } catch { return; }
    if (eventType === "error") {
      upstreamError = obj;
      return;
    }
    if (obj.usage) usage = obj.usage;
    for (const ch of obj.choices || []) {
      const delta = ch.delta || {};
      if (delta.content) content += delta.content;
      if (delta.reasoning_content) reasoning += delta.reasoning_content;
      for (const tc of delta.tool_calls || []) {
        const idx = tc.index ?? 0;
        const slot = toolAcc.get(idx) || { id: "", type: "function", function: { name: "", arguments: "" } };
        if (tc.id) slot.id = tc.id;
        if (tc.function?.name) slot.function.name += tc.function.name;
        if (tc.function?.arguments) slot.function.arguments += tc.function.arguments;
        toolAcc.set(idx, slot);
      }
      if (delta.function_call) {
        const slot = toolAcc.get(0) || { id: "", type: "function", function: { name: "", arguments: "" } };
        if (delta.function_call.name) slot.function.name += delta.function_call.name;
        if (delta.function_call.arguments) slot.function.arguments += delta.function_call.arguments;
        toolAcc.set(0, slot);
      }
      if (ch.finish_reason) finish = ch.finish_reason;
    }
  };
  for await (const chunk of resp.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      handleLine(buf.slice(0, nl).trim());
      buf = buf.slice(nl + 1);
    }
  }
  if (buf.trim()) handleLine(buf.trim());

  if (upstreamError) {
    const codeNum = Number(upstreamError.code || 502);
    const status = codeNum === 4011 ? 429 : (codeNum >= 400 && codeNum < 600 ? codeNum : 502);
    return fail(status, String(upstreamError.message || JSON.stringify(upstreamError)), "upstream_error");
  }

  const message = { role: "assistant", content: content || null };
  if (reasoning) message.reasoning_content = reasoning;
  if (toolAcc.size) {
    message.tool_calls = [...toolAcc.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    if (finish === "stop") finish = "tool_calls";
  }
  process.stdout.write(JSON.stringify({
    id: "chatcmpl-trae", object: "chat.completion", created: Math.floor(Date.now() / 1000),
    model: req.model || "deepseek-v4.1-flash",
    choices: [{ index: 0, message, finish_reason: finish }],
    ...(usage ? { usage } : {}),
  }) + "\n");
}

main().catch((e) => fail(502, String(e && e.message || e), "server"));
