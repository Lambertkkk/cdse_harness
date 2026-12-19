// WorkBuddy 直连 helper（由 workbuddy_bridge.py 按请求调用，stdin 收 JSON，stdout 输出一行 OpenAI 响应 JSON）。
//
// 做法与 DSH 的 dsh-connect-workbuddy 插件同路、但不经过 DSH 宿主桥接：
// 直接 import 本机安装的插件打包代码，用它自己的 WorkBuddyCredentialStore（读桌面端/vault 登录态并自刷新）
// + WorkBuddyUpstreamClient（balanced 设备身份、对话三元组、网关头）+ createWorkBuddyShim 组装本地 shim，
// 再以 shim 的共享密钥调用 /v1/chat/completions，收集 SSE 后组装成 OpenAI 响应。
// 令牌只在插件类与本进程内存中，从不打印到 stdout/stderr。
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function fail(status, message, code = "workbuddy_error") {
  process.stdout.write(JSON.stringify({ error: { message, type: code, code: String(status) } }) + "\n");
  process.exit(0);
}

function pluginDir() {
  const env = (process.env.WB_PLUGIN_DIR || "").trim();
  if (env) return env;
  return join(homedir(), ".dsh", "profiles", "desktop", "node_modules", "dsh-connect-workbuddy");
}

// 复刻插件 createDeviceProfileLookup 的接口（读 ~/.dsh/.workbuddy-device-profiles.json）
function readProfilesDoc() {
  try {
    const doc = JSON.parse(readFileSync(join(homedir(), ".dsh", ".workbuddy-device-profiles.json"), "utf8"));
    if (doc && doc.version === 1) return doc;
  } catch {}
  return { version: 1, mode: "virtual", accounts: {}, sdkDir: "", sdkFallbackToVirtual: true };
}
function discoverSdkDir() {
  const roots = [
    "C:\\LenovoSoftstore\\Install\\WorkBuddy\\versions",
    join(process.env.ProgramFiles || "C:\\Program Files", "WorkBuddy", "versions"),
    join(process.env.LOCALAPPDATA || "", "Programs", "WorkBuddy", "versions"),
  ];
  for (const r of roots) {
    try {
      const names = readdirSync(r).filter((n) => !n.startsWith(".")).sort().reverse();
      for (const name of names) {
        const cand = join(r, name, "resources", "app.asar.unpacked", "native", "turing-sdk");
        if (existsSync(cand)) return cand;
      }
    } catch {}
  }
  return "";
}
const deviceProfiles = {
  async forUid(uid) {
    if (!uid) return undefined;
    const doc = readProfilesDoc();
    for (const acc of Object.values(doc.accounts || {})) {
      if (acc && acc.uid === uid && (acc.machineId || acc.sessionId)) {
        return {
          ...(acc.machineId ? { machineId: acc.machineId } : {}),
          ...(acc.sessionId ? { sessionId: acc.sessionId } : {}),
        };
      }
    }
    return undefined;
  },
  async mode() { return readProfilesDoc().mode || "virtual"; },
  async fallbackToVirtual() { return readProfilesDoc().sdkFallbackToVirtual !== false; },
  async sdkDir() { return readProfilesDoc().sdkDir || discoverSdkDir(); },
};

async function main() {
  const raw = await new Promise((resolve) => {
    let buf = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { buf += c; });
    process.stdin.on("end", () => resolve(buf));
  });
  let req;
  try { req = JSON.parse(raw); } catch { return fail(400, "invalid JSON from bridge", "invalid_request"); }

  let mod;
  try {
    mod = await import(pathToFileURL(join(pluginDir(), "lib", "index.js")).href);
  } catch (e) {
    return fail(503, `找不到 DSH 的 dsh-connect-workbuddy 插件包（${pluginDir()}）：${String(e && e.message || e).slice(0, 200)}。请确认 DSH 已安装该插件，或用 WB_PLUGIN_DIR 指定路径`, "workbuddy_plugin_missing");
  }
  const { WorkBuddyCredentialStore, WorkBuddyUpstreamClient, WorkBuddyCatalog, createWorkBuddyShim } = mod;
  if (typeof WorkBuddyCredentialStore !== "function" || typeof createWorkBuddyShim !== "function") {
    return fail(503, "dsh-connect-workbuddy 版本不包含可复用的客户端导出（WorkBuddyCredentialStore/createWorkBuddyShim），请升级插件", "workbuddy_plugin_missing");
  }

  const client = new WorkBuddyUpstreamClient(() => {}, {}, {
    deviceTokenFile: "",
    deviceProfiles,
    cnBase: () => "",
  });
  const store = new WorkBuddyCredentialStore({ region: "cn", refresh: (c) => client.refreshToken(c) });
  // 锁定最新刷新的 vault 账号（与宿主内选中账号一致；文件副本会被宿主会话轮换，未选账号时 store 默认跟桌面端当前登录）
  try {
    let bestId = null, bestAt = -1;
    for (const dir of [join(homedir(), ".dsh", "workbuddy-vault", "cn"), join(homedir(), ".dsh", "workbuddy-vault")]) {
      let names = [];
      try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { continue; }
      for (const name of names) {
        try {
          const doc = JSON.parse(readFileSync(join(dir, name), "utf8"));
          const at = Number(doc.refreshedAtMs || 0);
          if (doc.accountId && at > bestAt) { bestAt = at; bestId = String(doc.accountId); }
        } catch {}
      }
    }
    if (bestId && typeof store.selectAccount === "function") store.selectAccount(bestId);
    if (process.env.WB_DEBUG_RAW) process.stderr.write(`WB selectAccount best=${bestId} at=${bestAt} selected=${store.selectedAccountId?.()}\n`);
  } catch {}
  const catalog = new WorkBuddyCatalog("cn");
  const shim = createWorkBuddyShim({ store, client, catalog, logger: { warn() {}, error() {}, info() {} } });

  try {
    await shim.ready;
    const baseUrl = String(typeof shim.baseUrl === "function" ? shim.baseUrl() : shim.baseUrl).replace(/\/$/, "");
    const shimToken = typeof shim.token === "function" ? shim.token() : shim.token;
    const body = {
      model: req.model || "deepseek-v4-flash",
      messages: Array.isArray(req.messages) ? req.messages : [],
      stream: true,
      ...(req.tools && req.tools.length ? { tools: req.tools } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
    };
    const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${shimToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(300000),
    });
    if (!resp.ok) {
      const text = (await resp.text()).slice(0, 800);
      let message = text;
      try {
        const doc = JSON.parse(text);
        message = String(doc.error?.message || text);
      } catch {}
      return fail(resp.status, message, "upstream_error");
    }

    let content = "", reasoning = "", finish = "stop", usage = null;
    const toolAcc = new Map();
    const decoder = new TextDecoder();
    let buf = "";
    const handleLine = (line) => {
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      let obj;
      try { obj = JSON.parse(payload); } catch { return; }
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
    if (process.env.WB_DEBUG_RAW) process.stderr.write(`RESP status=${resp.status}\n`);

    const message = { role: "assistant", content: content || null };
    if (reasoning) message.reasoning_content = reasoning;
    if (toolAcc.size) {
      message.tool_calls = [...toolAcc.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      if (finish === "stop") finish = "tool_calls";
    }
    process.stdout.write(JSON.stringify({
      id: "chatcmpl-workbuddy", object: "chat.completion", created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [{ index: 0, message, finish_reason: finish }],
      ...(usage ? { usage } : {}),
    }) + "\n");
  } finally {
    try { await shim.close(); } catch {}
  }
}

main().catch((e) => fail(502, String(e && e.message || e), "server"));
