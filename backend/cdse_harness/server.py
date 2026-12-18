# -*- coding: utf-8 -*-
"""CdSe Research Harness 本地 HTTP 服务（stdlib，仅回环）。

Run:  python -m cdse_harness.server 8777
UI:   https://... frontend/dist (served at /)
API:
  GET  /api/health
  GET  /api/status
  GET  /api/plugins
  GET  /api/skills
  POST /api/chat            {question, mode, plugin?}
  POST /api/tool            {name, arguments}
  POST /api/inverse         {target_nm, limit}
  POST /api/literature/extract {path}
  GET  /api/literature/list
  POST /api/literature/approve {index}
  POST /api/literature/run_llm {path, plugin?}
  GET  /api/notebook/list
  POST /api/notebook/add    {...batch fields}
  POST /api/notebook/query  {question}
  POST /api/spectra/fit     {path}
  POST /api/spectra/batch   {directory}
  GET  /api/files?dir=     list allowed data dirs (pdf/csv/xlsx)
  POST /api/plugins/save    {name, manifest}
"""
from __future__ import annotations

import base64
import contextlib
import json
import pathlib
import queue
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

from . import (catalog, digitize, gamut, litlib, literature, mechanism, ml, notebook,
               paper_kb, paths, plots, providers, session_store, structure3d, spectra, xtb)
from .service import HarnessService

REPO = pathlib.Path(__file__).resolve().parents[2]
FRONTEND_DIST = REPO / "frontend" / "dist"
# 允许从 dist 根目录直接访问的静态文件（构建时由 vite publicDir=build 复制）
ROOT_STATIC_OK = {
    "favicon.ico", "favicon.png", "icon.png", "icon.ico",
    *{f"icon-{s}.png" for s in (16, 24, 32, 48, 64, 128, 256)},
}
# 路径白名单单一来源在 paths.py（与 service._abs_path 共用，防两处漂移）
ALLOWED_ROOTS = paths.ALLOWED_ROOTS

# 细粒度锁：对话会话状态、文件写入、COMSOL 有状态会话各一把。
# （旧实现所有 POST 共用一把全局锁，LLM 长调用十余秒会堵住其余全部按钮。）
_SESSION_LOCK = threading.Lock()
_WRITE_LOCK = threading.Lock()
_COMSOL_LOCK = threading.Lock()

_SESSION_ROUTES = {"/api/chat", "/api/local", "/api/session/reset"}
_WRITE_ROUTES = {
    "/api/sessions", "/api/kb/add_note", "/api/kb/add_pdf", "/api/kb/update",
    "/api/kb/delete", "/api/kb/delete_pdf", "/api/kb/reindex",
    "/api/ml/train", "/api/ml/auto", "/api/ml/delete",
    "/api/upload/data", "/api/data/upload_text", "/api/upload/pdf", "/api/upload/spectrum",
    "/api/literature/save", "/api/literature/approve", "/api/notebook/add",
    "/api/plugins/save", "/api/discovery/run", "/api/catalog/import",
    "/api/litlib/import", "/api/litlib/import_oa", "/api/litlib/import_ris", "/api/xtb/run",
    "/api/kb/papers/delete",
}


def lock_for_route(route, data=None):
    """按路由选锁；只读路由返回 nullcontext（不加锁）。"""
    if route in _SESSION_ROUTES:
        return _SESSION_LOCK
    if route == "/api/tool" and str((data or {}).get("name") or "").startswith("comsol_"):
        return _COMSOL_LOCK
    if route in _WRITE_ROUTES:
        return _WRITE_LOCK
    return contextlib.nullcontext()


def _make_handler(service: HarnessService):
    class Handler(BaseHTTPRequestHandler):
        server_version = "CdSeHarness/0.1"

        def log_message(self, fmt, *args):
            pass

        # ---------- helpers ----------
        def _send_json(self, obj, status=200):
            body = json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self):
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b"{}"
            return json.loads(raw.decode("utf-8") or "{}")

        def _safe_path(self, raw):
            return paths.safe_resolve(raw)

        # ---------- GET ----------
        def do_GET(self):
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)
            if path == "/" or path == "/index.html":
                return self._serve_index()
            if path.startswith("/assets/"):
                name = pathlib.Path(path).name
                f = FRONTEND_DIST / "assets" / name
                return self._serve_file(f)
            # 根级静态文件（favicon、应用图标）：只允许白名单里的图片，
            # 否则前端 <img src="./icon-64.png"> 和 favicon 都会 404。
            if path.endswith((".png", ".ico", ".svg", ".webmanifest")):
                name = pathlib.Path(path).name
                if name in ROOT_STATIC_OK:
                    return self._serve_file(FRONTEND_DIST / name)
                return self._send_json({"error": "not found", "path": path}, 404)
            if path == "/api/sessions":
                return self._send_json({"sessions": session_store.load_sessions()})
            if path == "/api/health":
                return self._send_json({"ok": True, "server": "cdse-harness-web",
                                        "features": ["chat_stream_1"],
                                        "tools": service.agent.registry.names()})
            if path == "/api/status":
                return self._send_json(service.status())
            if path == "/api/plugins":
                cfg = providers.resolve_llm_config()
                llm_public = None
                if cfg:
                    llm_public = {"configured": True, **{k: v for k, v in cfg.items() if k != "api_key"}}
                return self._send_json({"plugins": providers.list_plugins_public(), "llm": llm_public})
            if path == "/api/models":
                plugin = (qs.get("plugin") or [None])[0]
                if not plugin:
                    cfg = providers.resolve_llm_config()
                    plugin = cfg.get("plugin") if cfg else None
                return self._send_json(providers.list_models(plugin))
            if path == "/api/kb/stats":
                return self._send_json({**service.kb().stats(), "papers": paper_kb.stats_count()})
            if path == "/api/kb/papers/list":
                return self._send_json(paper_kb.list_papers(
                    query=(qs.get("q") or [""])[0],
                    limit=int((qs.get("limit") or ["100"])[0]),
                    offset=int((qs.get("offset") or ["0"])[0])))
            if path == "/api/kb/import_status":
                return self._send_json(paper_kb.job_status())
            if path == "/api/kb/list":
                st = (qs.get("source_type") or [None])[0]
                q = (qs.get("q") or [""])[0]
                lim = int((qs.get("limit") or ["200"])[0])
                off = int((qs.get("offset") or ["0"])[0])
                return self._send_json(service.kb().list_docs(source_type=st, q=q, limit=lim, offset=off))
            if path == "/api/kb/search":
                q = (qs.get("q") or [""])[0]
                lim = int((qs.get("limit") or ["6"])[0])
                st = (qs.get("source_type") or [None])[0]
                return self._send_json(service._kb_search(q, limit=lim, source_type=st))
            if path == "/api/data/files":
                return self._send_json(ml.list_data_files())
            if path == "/api/data/describe":
                try:
                    return self._send_json(ml.describe_data(self._safe_path((qs.get("path") or [""])[0])))
                except Exception as exc:
                    return self._send_json({"error": str(exc)}, 400)
            if path == "/api/ml/models":
                return self._send_json(ml.list_models())
            if path == "/api/struct/ligand3d":
                try:
                    return self._send_json(structure3d.build_ligand_3d((qs.get("smiles") or [""])[0]))
                except Exception as exc:
                    return self._send_json({"ok": False, "error": str(exc)}, 400)
            if path == "/api/struct/surface":
                try:
                    return self._send_json(structure3d.ligand_surface_geometry(
                        (qs.get("smiles") or [""])[0],
                        (qs.get("headgroup") or ["carboxylate"])[0],
                        int((qs.get("n") or ["4"])[0]),
                        float((qs.get("tilt") or ["35"])[0]),
                        radius=float((qs.get("radius") or ["25"])[0]),
                        shell_thickness=float((qs.get("shell") or ["0"])[0]),
                        shell_material=(qs.get("shell_material") or [None])[0]))
                except Exception as exc:
                    return self._send_json({"ok": False, "error": str(exc)}, 400)
            if path == "/api/struct/coordination":
                try:
                    return self._send_json(structure3d.coordination_estimate(
                        (qs.get("smiles") or [""])[0],
                        (qs.get("headgroup") or ["carboxylate"])[0]))
                except Exception as exc:
                    return self._send_json({"ok": False, "error": str(exc)}, 400)
            if path == "/api/struct/cross_section":
                try:
                    return self._send_json(structure3d.vdw_cross_section(
                        (qs.get("smiles") or [""])[0],
                        headgroup=(qs.get("headgroup") or [None])[0]))
                except Exception as exc:
                    return self._send_json({"ok": False, "error": str(exc)}, 400)
            if path == "/api/struct/compare":
                try:
                    import json as _json
                    raw = (qs.get("smiles") or ["[]"])[0]
                    smiles_list = raw if isinstance(raw, list) else _json.loads(raw)
                    return self._send_json(structure3d.ligand_packing_compare(
                        smiles_list,
                        matrix=(qs.get("matrix") or ["COC"])[0],
                        radius=float((qs.get("radius") or ["25"])[0]),
                        shell_thickness=float((qs.get("shell") or ["0"])[0]),
                        shell_material=(qs.get("shell_material") or [None])[0],
                        n_ligands=int((qs.get("n") or ["8"])[0]),
                        tilt_deg=float((qs.get("tilt") or ["35"])[0])))
                except Exception as exc:
                    return self._send_json({"ok": False, "error": str(exc)}, 400)
            if path == "/api/struct/dft_export":
                try:
                    return self._send_json(structure3d.export_dft_ready(
                        (qs.get("smiles") or [""])[0],
                        headgroup=(qs.get("headgroup") or [None])[0],
                        include_metal_cluster=((qs.get("cluster") or ["0"])[0] in ("1", "true", "True")),
                        cluster=(qs.get("cluster_type") or ["CdSe"])[0]))
                except Exception as exc:
                    return self._send_json({"ok": False, "error": str(exc)}, 400)
            if path == "/api/ml/meta":
                try:
                    return self._send_json(ml.get_model_meta((qs.get("id") or [""])[0]))
                except Exception as exc:
                    return self._send_json({"error": str(exc)}, 400)
            if path == "/api/skills":
                return self._send_json(self._list_skills())
            if path == "/api/skill":
                return self._send_json(self._read_skill(qs.get("name", [""])[0]))
            if path == "/api/literature/list":
                return self._send_json(literature.list_extractions())
            if path == "/api/notebook/list":
                return self._send_json(notebook.list_batches())
            if path == "/api/plots":
                return self._send_json(plots.list_plot_artifacts())
            if path == "/api/plots/file":
                # 只允许读 data/plots 下的产物（PNG/SVG/CSV/meta.json）
                return self._serve_plot_asset((qs.get("path") or [""])[0])
            if path == "/api/catalog/overview":
                return self._send_json(catalog.four_numbers())
            if path == "/api/catalog/films":
                return self._send_json(catalog.films())
            if path == "/api/catalog/samples":
                return self._send_json(catalog.samples())
            if path == "/api/catalog/stats":
                return self._send_json(catalog.stats())
            if path == "/api/litlib/papers":
                return self._send_json(catalog.papers())
            if path == "/api/litlib/coverage":
                return self._send_json(litlib.coverage_report())
            if path == "/api/litlib/scan":
                return self._send_json(litlib.scan_pdfs())
            if path == "/api/files":
                return self._send_json(self._list_files(qs.get("dir", [""])[0] or None))
            return self._send_json({"error": "not found", "path": path}, 404)

        # ---------- POST ----------
        def do_POST(self):
            parsed = urlparse(self.path)
            route = parsed.path
            try:
                data = self._read_json()
            except Exception as exc:
                return self._send_json({"error": f"invalid JSON: {exc}"}, 400)
            if route == "/api/chat/stream":
                return self._handle_chat_stream(data)
            try:
                with lock_for_route(route, data):
                    return self._dispatch_post(route, data)
            except ValueError as exc:
                return self._send_json({"error": str(exc)}, 400)
            except Exception as exc:  # noqa: BLE001
                return self._send_json({"error": f"{type(exc).__name__}: {exc}",
                                        "trace": traceback.format_exc()[-2000:]}, 500)

        def _handle_chat_stream(self, data):
            """SSE 流式对话：run_session 的事件（工具开始/结束等）逐帧推送，前端实时上屏工具行；
            末帧 {type: done, result} 为与 /api/chat 相同的完整响应。工作线程持会话锁，主线程只写帧。"""
            q: "queue.Queue[dict]" = queue.Queue()

            def worker():
                try:
                    with lock_for_route("/api/chat", data):
                        cfg = providers.resolve_llm_config(
                            data.get("plugin") or None, model=data.get("model") or None)
                        res = service.run_session(
                            data.get("question") or "",
                            session_id=data.get("session_id"),
                            mode="llm", llm_cfg=cfg,
                            on_event=lambda ev: q.put(ev))
                    q.put({"type": "done", "result": res})
                except Exception as exc:  # noqa: BLE001
                    q.put({"type": "__error", "error": f"{type(exc).__name__}: {exc}"})

            threading.Thread(target=worker, daemon=True, name="chat-stream").start()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                while True:
                    ev = q.get()
                    self.wfile.write(f"data: {json.dumps(ev, ensure_ascii=False, default=str)}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    if ev.get("type") in ("done", "__error"):
                        break
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass  # 客户端已离开：工作线程继续跑完（结果丢弃），不影响服务

        def _dispatch_post(self, route, data):
            if route == "/api/sessions":
                n = session_store.save_sessions(data.get("sessions") or [])
                return self._send_json({"ok": True, "n": n})
            if route == "/api/chat":
                mode = data.get("mode") or "llm"
                model = data.get("model") or None
                plugin_id = data.get("plugin") or None
                cfg = providers.resolve_llm_config(plugin_id, model=model)
                return self._send_json(service.run_session(
                    data.get("question") or "",
                    session_id=data.get("session_id"),
                    mode="llm", llm_cfg=cfg))
            if route == "/api/session/reset":
                return self._send_json(service.reset_session(data.get("session_id")))
            if route == "/api/local":
                res = service.run_local_action(data.get("question") or "")
                return self._send_json({**res, "mode": "local"})
            if route == "/api/kb/add_note":
                return self._send_json(service.kb().add_note(
                    str(data.get("title") or ""), str(data.get("text") or ""),
                    tags=data.get("tags") or [], doi=str(data.get("doi") or "")))
            if route == "/api/kb/add_pdf":
                return self._send_json(service.kb().add_pdf(self._safe_path(data.get("path"))))
            if route == "/api/kb/search":
                return self._send_json(service._kb_search(
                    str(data.get("query") or ""), limit=int(data.get("limit") or 6),
                    source_type=data.get("source_type") or None))
            if route == "/api/kb/update":
                return self._send_json(service.kb().update_note(
                    data.get("id") or "", title=data.get("title"), text=data.get("text"),
                    tags=data.get("tags"), doi=data.get("doi")))
            if route == "/api/kb/delete":
                return self._send_json(service.kb().delete_note(data.get("id") or ""))
            if route == "/api/kb/delete_pdf":
                return self._send_json(service.kb().delete_pdf_source(data.get("file") or ""))
            if route == "/api/kb/reindex":
                service.kb()._rebuild()
                return self._send_json({"ok": True, **service.kb().stats()})
            if route == "/api/kb/papers/search":
                return self._send_json({"results": paper_kb.search(
                    str(data.get("query") or ""), limit=int(data.get("limit") or 8))})
            if route == "/api/kb/papers/delete":
                return self._send_json(paper_kb.delete_paper(str(data.get("id") or "")))
            if route == "/api/kb/import_library":
                # 后台线程导入（不长持写入锁；任务内部按篇事务提交，重复启动被拒绝）
                return self._send_json(paper_kb.start_import(
                    root=data.get("root") or None,
                    limit=int(data["limit"]) if data.get("limit") else None))
            if route == "/api/ml/train":
                try:
                    return self._send_json(ml.train_model(
                        self._safe_path(data.get("path")), target=data.get("target"),
                        features=data.get("features"), model_type=data.get("model_type") or "rf",
                        name=data.get("name") or ""))
                except Exception as exc:
                    return self._send_json({"error": str(exc)}, 400)
            if route == "/api/ml/auto":
                try:
                    return self._send_json(ml.auto_model(
                        self._safe_path(data.get("path")), target=data.get("target") or None,
                        features=data.get("features") or None))
                except Exception as exc:
                    return self._send_json({"error": str(exc)}, 400)
            if route == "/api/ml/predict":
                try:
                    return self._send_json(ml.predict_model(data.get("model_id"), data.get("inputs") or {}))
                except Exception as exc:
                    return self._send_json({"error": str(exc)}, 400)
            if route == "/api/ml/suggest":
                try:
                    return self._send_json(ml.suggest_experiments(
                        data.get("model_id"), batch_size=int(data.get("batch_size") or 5),
                        strategy=data.get("strategy") or "ei", goal=data.get("goal") or "max"))
                except Exception as exc:
                    return self._send_json({"error": str(exc)}, 400)
            if route == "/api/ml/delete":
                return self._send_json(ml.delete_model(data.get("model_id")))
            if route == "/api/upload/data":
                name = pathlib.Path(str(data.get("name") or "data.csv")).name
                if not name.lower().endswith((".csv", ".txt", ".tsv", ".xlsx")):
                    raise ValueError("only csv/txt/tsv/xlsx supported")
                raw = base64.b64decode(data.get("data") or "")
                if not raw or len(raw) > 50 * 1024 * 1024:
                    raise ValueError("empty or too large file")
                dest = REPO / "data" / "uploads" / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)
                return self._send_json({"ok": True, "path": str(dest)})
            if route == "/api/data/upload_text":
                return self._send_json(service._save_upload_text(data.get("name"), data.get("content") or ""))
            if route == "/api/tool":
                args = data.get("arguments") or {}
                if route == "/api/tool" and isinstance(args, str):
                    args = json.loads(args or "{}")
                return self._send_json(service.agent.registry.call(str(data.get("name") or ""), args))
            if route == "/api/inverse":
                return self._send_json(service._inverse_design(float(data["target_nm"]), int(data.get("limit") or 5)))
            if route == "/api/literature/extract":
                return self._send_json(literature.extract_pdf(self._safe_path(data.get("path"))))
            if route == "/api/literature/approve":
                return self._send_json(literature.approve_extraction(
                    data.get("index"), sha256=data.get("sha256"), file=data.get("file")))
            if route == "/api/literature/save":
                return self._send_json(literature.save_extraction(data))
            if route == "/api/literature/run_llm":
                return self._send_json(self._literature_llm(self._safe_path(data.get("path")), data.get("plugin")))
            if route == "/api/notebook/add":
                out = notebook.add_batch(data)
                if data.get("characterization"):
                    notebook.add_characterization(out["batch_id"], data["characterization"])
                return self._send_json(out)
            if route == "/api/notebook/query":
                return self._send_json(notebook.query_batches(data.get("question") or ""))
            if route == "/api/spectra/fit":
                return self._send_json(spectra.analyze_spectrum_file(self._safe_path(data.get("path"))))
            if route == "/api/spectra/batch":
                return self._send_json(spectra.parse_spectra_dir(self._safe_path(data.get("directory")),
                                                                 data.get("pattern") or "*.csv"))
            if route == "/api/plugins/save":
                return self._send_json(providers.save_plugin(data.get("name"), data.get("manifest") or {}))
            if route == "/api/discovery/run":
                return self._send_json(service.run_discovery(
                    matrix=data.get("matrix") or "COC",
                    max_iters=int(data.get("max_iters") or 5),
                    evals_cap=int(data.get("evals_cap") or 20),
                    mode=data.get("mode") or "offline"))
            if route == "/api/upload/pdf":
                name = pathlib.Path(str(data.get("name") or "upload.pdf")).name
                raw = base64.b64decode(data.get("data") or "")
                if not raw or len(raw) > 80 * 1024 * 1024:
                    raise ValueError("empty or too large file")
                dest = REPO / "data" / "uploads" / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)
                return self._send_json({"ok": True, "path": str(dest)})
            if route == "/api/upload/spectrum":
                name = pathlib.Path(str(data.get("name") or "upload.csv")).name
                if not name.lower().endswith((".csv", ".txt", ".xlsx")):
                    raise ValueError("only csv/txt/xlsx supported")
                raw = base64.b64decode(data.get("data") or "")
                if not raw or len(raw) > 20 * 1024 * 1024:
                    raise ValueError("empty or too large file")
                dest = REPO / "data" / "uploads" / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)
                return self._send_json({"ok": True, "path": str(dest)})
            if route == "/api/plots/generate":
                return self._send_json(service._plot_data(
                    str(data.get("kind") or "spectra_overlay"), data.get("path"),
                    data.get("peak_nm"), data.get("title")))
            if route == "/api/catalog/import":
                if not data.get("dir_path"):
                    return self._send_json({"error": "needs_input: 请提供真实实验数据目录（含 samples.csv/design24.csv/observations.csv）；不再默认导入教学示例。"}, 400)
                return self._send_json(catalog.import_qdlab(self._safe_path(data.get("dir_path"))))
            if route == "/api/litlib/import":
                return self._send_json(litlib.import_pdfs(
                    roots=data.get("roots"), into_kb=bool(data.get("into_kb"))))
            if route == "/api/litlib/import_oa":
                return self._send_json(litlib.import_oa_dir(
                    self._safe_path(data.get("oa_dir")) if data.get("oa_dir") else None))
            if route == "/api/litlib/import_ris":
                return self._send_json(litlib.import_ris(self._safe_path(data.get("path"))))
            if route == "/api/digitize":
                c = data.get("calibration")
                cf = data.get("calibration_file")
                return self._send_json(digitize.digitize(
                    self._safe_path(data.get("path")), calibration=c,
                    calibration_file=(self._safe_path(cf) if cf else None)))
            if route == "/api/gamut":
                return self._send_json(gamut.gamut_from_spectra(
                    channels=data.get("channels"), backlight=data.get("backlight"),
                    filters=data.get("filters"), reference=data.get("reference") or "BT2020"))
            if route == "/api/gamut/selfcheck":
                return self._send_json(gamut.self_check())
            if route == "/api/mechanism":
                return self._send_json(mechanism.build_mechanism(
                    data.get("observation") or {}, data.get("hypotheses"), data.get("title")))
            if route == "/api/xtb/doctor":
                return self._send_json(xtb.doctor())
            if route == "/api/xtb/run":
                xyz = data.get("xyz") or ""
                op = data.get("operation") or "sp"
                method = data.get("method") or "gfn2"
                approve = bool(data.get("approve"))
                return self._send_json(xtb.run_single_point(xyz, method, approve) if op == "sp"
                                       else xtb.run_optimize(xyz, method, approve))
            return self._send_json({"error": "not found", "path": route}, 404)

        # ---------- files / skills ----------
        def _serve_index(self):
            idx = FRONTEND_DIST / "index.html"
            if not idx.exists():
                return self._send_json({"error": "frontend not built (run npm run build)"}, 500)
            body = idx.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _serve_file(self, f):
            if not f.exists() or not f.is_file():
                return self._send_json({"error": f"asset not found: {f.name}"}, 404)
            suffix = f.suffix.lower()
            ctype = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                     ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2",
                     ".json": "application/json"}.get(suffix, "application/octet-stream")
            body = f.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _serve_plot_asset(self, raw):
            """只服务 data/plots 下的图产物；限制后缀，防目录穿越。"""
            if not raw:
                raise ValueError("missing path")
            root = (REPO / "data" / "plots").resolve()
            p = pathlib.Path(raw)
            if not p.is_absolute():
                p = root / raw
            p = p.resolve()
            try:
                p.relative_to(root)
            except ValueError:
                return self._send_json({"error": "outside data/plots"}, 400)
            if p.suffix.lower() not in (".png", ".svg", ".csv", ".json"):
                return self._send_json({"error": "unsupported asset type"}, 400)
            return self._serve_file(p)

        @staticmethod
        def _list_skills():
            base = REPO / ".harness" / "skills"
            out = []
            if base.exists():
                for d in sorted(base.iterdir()):
                    sk = d / "SKILL.md"
                    if sk.exists():
                        text = sk.read_text(encoding="utf-8")
                        title = text.splitlines()[0].lstrip("# ").strip() if text else d.name
                        out.append({"name": d.name, "title": title,
                                    "description": _skill_description(text), "size": len(text)})
            return {"skills": out}

        @staticmethod
        def _read_skill(name):
            base = REPO / ".harness" / "skills"
            safe = pathlib.Path(str(name)).name
            sk = base / safe / "SKILL.md"
            if not sk.exists():
                return {"error": "skill not found", "name": name}
            return {"name": safe, "content": sk.read_text(encoding="utf-8")}

        def _list_files(self, directory=None):
            roots = []
            if directory:
                roots = [pathlib.Path(self._safe_path(directory))]
            else:
                for r in ALLOWED_ROOTS:
                    if pathlib.Path(r).exists():
                        roots.append(pathlib.Path(r))
            exts = {".pdf", ".csv", ".txt", ".xlsx", ".xls"}
            out = []
            for root in roots:
                if root.is_file():
                    out.append({"path": str(root), "name": root.name, "size": root.stat().st_size, "kind": root.suffix.lower()})
                    continue
                for f in sorted(root.rglob("*"))[:400]:
                    if f.is_file() and f.suffix.lower() in exts and len(out) < 300:
                        out.append({"path": str(f), "name": f.name, "size": f.stat().st_size, "kind": f.suffix.lower()})
            return {"files": out}

        def _literature_llm(self, path, plugin):
            """LLM 辅助抽取：把 PDF 文本交给模型，要求返回 JSON 字段；失败抛错。"""
            cfg = providers.resolve_llm_config(plugin)
            if not cfg:
                raise ValueError("未配置 LLM（插件或环境变量）")
            pages = literature.pdf_text(path)
            text = "\n".join(p["text"] for p in pages)[:30000]
            prompt = ("从下面的论文文本中提取 CdSe 量子点合成配方与性能字段，只输出 JSON："
                      '{"material":,"precursors":[],"ligands":[],"temperature_c":,"growth_time_s":,'
                      '"oa_cd_ratio":,"uv_peak_nm":,"pl_peak_nm":,"fwhm_nm":,"plqy_percent":,"phase":,"evidence":[]}；'
                      "抽不到的字段用 null，不要编造。\n\n" + text)
            body = {"model": cfg["model"], "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.0, "max_tokens": 2000}
            import urllib.request
            req = urllib.request.Request(cfg["base_url"].rstrip("/") + "/chat/completions",
                                         data=json.dumps(body).encode("utf-8"),
                                         headers={"Content-Type": "application/json",
                                                  "Authorization": f"Bearer {cfg['api_key']}"})
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            content = data["choices"][0]["message"].get("content") or ""
            m = content[content.find("{"):content.rfind("}") + 1] if "{" in content else ""
            extracted = json.loads(m) if m else {"_raw": content}
            res = {"source": path, "file": pathlib.Path(path).name, "extracted": extracted,
                   "evidence": extracted.get("evidence", []), "confidence": 0.5 if m else 0.0,
                   "status": "pending_review", "source_type": "literature_extraction",
                   "model": cfg["model"],
                   "warning": "LLM 抽取结果须对照原文页码核对；未抽到的字段为 null"}
            literature.save_extraction(res)
            return res

    return Handler


def _skill_description(text):
    for line in text.splitlines():
        s = line.strip()
        if s and not s.startswith("#") and not s.startswith(">"):
            return s[:160]
    return ""


def create_server(host="127.0.0.1", port=8777, service=None):
    if service is None:
        service = HarnessService()
    server = ThreadingHTTPServer((host, port), _make_handler(service))
    server.service = service
    server.daemon_threads = True
    return server


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(prog="cdse-harness-server")
    ap.add_argument("port", nargs="?", type=int, default=8777)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args(argv)
    server = create_server(args.host, args.port)
    print(f"CdSe Research Harness: http://{args.host}:{args.port}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
