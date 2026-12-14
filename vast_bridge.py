"""
vast_bridge.py — LAMB v4 Local-to-Cloud GPU Bridge
Connects a $0 local CPU ComfyUI Filmmaker Home (127.0.0.1:8188) to any remote
ComfyUI GPU instance (Vast.ai RTX 5090 / 4090 / SSH tunnel), auto-uploading
staged media, dispatching armed subgraph prompts, streaming progress, downloading
finished MP4 takes straight into local output/ for Card 3 Dailies Wall, and
supporting 1-click Vast.ai spin-up & emergency KILL GPU.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

import aiohttp
from aiohttp import web

try:
    from server import PromptServer
except ImportError:
    PromptServer = None

try:
    import folder_paths
except ImportError:
    folder_paths = None

CONFIG_PATH = Path.home() / ".lamb_studio_config.json"
JOBS: Dict[str, Dict[str, Any]] = {}

MEDIA_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif",
    ".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac",
    ".mp4", ".mov", ".webm", ".mkv",
}

DEFAULT_CONFIG: Dict[str, Any] = {
    "remote_url": "",
    "vast_api_key": os.environ.get("VAST_API_KEY", ""),
    "vast_template_hash": "",
    "gpu_preference": "RTX 5090",
    "auto_stop": False,
    "active_instance_id": None,
}


def _comfy_input_dir() -> Path:
    if folder_paths is not None:
        try:
            return Path(folder_paths.get_input_directory())
        except Exception:
            pass
    return Path(__file__).resolve().parents[2] / "input"


def _comfy_output_dir() -> Path:
    if folder_paths is not None:
        try:
            return Path(folder_paths.get_output_directory())
        except Exception:
            pass
    return Path(__file__).resolve().parents[2] / "output"


def _load_config() -> Dict[str, Any]:
    cfg = DEFAULT_CONFIG.copy()
    if CONFIG_PATH.exists():
        try:
            saved = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                cfg.update(saved)
        except Exception:
            pass
    if not cfg.get("vast_api_key"):
        cfg["vast_api_key"] = os.environ.get("VAST_API_KEY", "")
    return cfg


def _save_config(cfg: Dict[str, Any]) -> None:
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def _mask_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 4:
        return "***"
    return "***" + key[-4:]


def _norm_url(url: str) -> str:
    u = (url or "").strip().rstrip("/")
    if u and not u.startswith(("http://", "https://")):
        u = "http://" + u
    return u


def _scan_prompt_media_files(obj: Any, found: Set[str]) -> None:
    if isinstance(obj, dict):
        for v in obj.values():
            _scan_prompt_media_files(v, found)
    elif isinstance(obj, list):
        for v in obj:
            _scan_prompt_media_files(v, found)
    elif isinstance(obj, str):
        s = obj.strip()
        if not s or len(s) > 400 or "://" in s:
            return
        ext = Path(s).suffix.lower()
        if ext in MEDIA_EXTS:
            found.add(s)


def _resolve_local_input(rel_name: str) -> Optional[Path]:
    in_dir = _comfy_input_dir()
    clean = rel_name.replace("\\", "/").lstrip("/")
    p = in_dir / clean
    if p.exists() and p.is_file():
        return p
    # Fallback: check bare filename
    p2 = in_dir / Path(clean).name
    if p2.exists() and p2.is_file():
        return p2
    return None


async def _fetch_remote_status(remote_url: str) -> Dict[str, Any]:
    url = _norm_url(remote_url)
    if not url:
        return {"connected": False, "remote_url": ""}
    timeout = aiohttp.ClientTimeout(total=4)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(f"{url}/system_stats") as r1:
                if r1.status != 200:
                    return {"connected": False, "remote_url": url, "error": f"HTTP {r1.status}"}
                stats = await r1.json()
            q_run, q_pend = 0, 0
            try:
                async with session.get(f"{url}/queue") as r2:
                    if r2.status == 200:
                        q = await r2.json()
                        q_run = len(q.get("queue_running", []))
                        q_pend = len(q.get("queue_pending", []))
            except Exception:
                pass

            devices = stats.get("devices") or []
            dev0 = devices[0] if devices else {}
            gpu_name = dev0.get("name") or dev0.get("type") or "Remote GPU"
            vram_total = round((dev0.get("vram_total") or 0) / (1024 ** 3), 1)
            vram_free = round((dev0.get("vram_free") or 0) / (1024 ** 3), 1)
            return {
                "connected": True,
                "remote_url": url,
                "gpu_name": gpu_name,
                "vram_total_gb": vram_total,
                "vram_free_gb": vram_free,
                "queue_running": q_run,
                "queue_pending": q_pend,
            }
    except Exception as exc:
        return {"connected": False, "remote_url": url, "error": str(exc)}


async def _fetch_vast_instances(api_key: str) -> List[Dict[str, Any]]:
    if not api_key:
        return []
    timeout = aiohttp.ClientTimeout(total=6)
    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get("https://console.vast.ai/api/v0/instances/", headers=headers) as resp:
                if resp.status != 200:
                    return []
                data = await resp.json()
                out = []
                for inst in data.get("instances", []):
                    out.append({
                        "id": inst.get("id"),
                        "gpu_name": inst.get("gpu_name"),
                        "dph_total": round(float(inst.get("dph_total") or 0.0), 3),
                        "actual_status": inst.get("actual_status"),
                        "public_ipaddr": inst.get("public_ipaddr"),
                        "ports": inst.get("ports") or {},
                    })
                return out
    except Exception:
        return []


async def _spinup_vast_instance(api_key: str, gpu_pref: str, template_hash: str) -> Dict[str, Any]:
    timeout = aiohttp.ClientTimeout(total=15)
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    search_payload = {
        "verified": {"eq": True},
        "rentable": {"eq": True},
        "rented": {"eq": False},
        "num_gpus": {"eq": 1},
        "disk_space": {"gte": 60},
        "order": [["dph_total", "asc"]],
        "limit": 40,
        "type": "on-demand",
    }
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(
                "https://console.vast.ai/api/v0/bundles/",
                headers=headers,
                json=search_payload,
            ) as resp:
                if resp.status != 200:
                    txt = await resp.text()
                    return {"ok": False, "error": f"Vast search HTTP {resp.status}: {txt[:180]}"}
                body = await resp.json()
            offers = body.get("offers") if isinstance(body, dict) else body
            if not isinstance(offers, list) or not offers:
                return {"ok": False, "error": "No Vast.ai offers returned"}

            pref = (gpu_pref or "RTX 5090").lower()
            matched = [o for o in offers if pref in str(o.get("gpu_name", "")).lower()]
            if not matched and "5090" in pref:
                matched = [o for o in offers if "4090" in str(o.get("gpu_name", "")).lower()]
            if not matched:
                matched = offers
            offer = min(matched, key=lambda o: float(o.get("dph_total") or 999.0))

            create_payload: Dict[str, Any] = {
                "client_id": "me",
                "disk": 60,
                "runtype": "ssh_direc",
            }
            if template_hash:
                create_payload["template_hash_id"] = template_hash
            else:
                create_payload["image"] = "vastai/comfy:latest"

            async with session.put(
                f"https://console.vast.ai/api/v0/asks/{offer['id']}/",
                headers=headers,
                json=create_payload,
            ) as r2:
                res = await r2.json()
                if r2.status not in (200, 201) or not res.get("success", True):
                    return {"ok": False, "error": f"Vast create failed: {res}"}
                inst_id = res.get("new_contract") or res.get("id")
                return {
                    "ok": True,
                    "instance_id": inst_id,
                    "gpu_name": offer.get("gpu_name"),
                    "dph_total": round(float(offer.get("dph_total") or 0.0), 3),
                    "status": "starting",
                }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


async def _kill_vast_instance(api_key: str, instance_id: int) -> Dict[str, Any]:
    timeout = aiohttp.ClientTimeout(total=10)
    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.delete(
                f"https://console.vast.ai/api/v0/instances/{instance_id}/",
                headers=headers,
            ) as resp:
                ok = resp.status in (200, 204)
                return {"ok": ok, "instance_id": instance_id, "destroyed": ok, "http_status": resp.status}
    except Exception as exc:
        return {"ok": False, "instance_id": instance_id, "error": str(exc)}


async def _upload_local_file(
    session: aiohttp.ClientSession,
    remote_url: str,
    local_path: Path,
    rel_name: str,
) -> bool:
    clean = rel_name.replace("\\", "/")
    subfolder = str(Path(clean).parent).replace("\\", "/")
    if subfolder in (".", ""):
        subfolder = ""
    fname = Path(clean).name
    form = aiohttp.FormData()
    form.add_field("image", local_path.read_bytes(), filename=fname, content_type="application/octet-stream")
    form.add_field("overwrite", "true")
    if subfolder:
        form.add_field("subfolder", subfolder)
    async with session.post(f"{remote_url}/upload/image", data=form) as resp:
        return resp.status == 200


async def _download_remote_take(
    session: aiohttp.ClientSession,
    remote_url: str,
    filename: str,
    subfolder: str,
    ftype: str,
) -> Optional[str]:
    out_dir = _comfy_output_dir()
    out_dir.mkdir(parents=True, exist_ok=True)
    params = {"filename": filename, "type": ftype or "output"}
    if subfolder:
        params["subfolder"] = subfolder
    qs = urllib.parse.urlencode(params)
    async with session.get(f"{remote_url}/view?{qs}") as resp:
        if resp.status != 200:
            return None
        raw = await resp.read()
    local_name = Path(filename).name
    dest = out_dir / local_name
    dest.write_bytes(raw)
    return local_name


async def _monitor_remote_job(
    job_id: str,
    remote_url: str,
    remote_prompt_id: str,
    auto_stop: bool,
    instance_id: Optional[int],
    vast_api_key: str,
) -> None:
    job = JOBS[job_id]
    started = time.time()
    max_wait_s = 45 * 60
    seen_files: Set[str] = set()
    timeout = aiohttp.ClientTimeout(total=60)

    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            while time.time() - started < max_wait_s:
                try:
                    async with session.get(f"{remote_url}/history/{remote_prompt_id}") as r_hist:
                        hist = await r_hist.json() if r_hist.status == 200 else {}
                except Exception:
                    hist = {}

                entry = hist.get(remote_prompt_id) if isinstance(hist, dict) else None
                if isinstance(entry, dict):
                    outputs = entry.get("outputs") or {}
                    status_obj = entry.get("status") or {}
                    status_str = status_obj.get("status_str", "")
                    completed = bool(status_obj.get("completed")) or status_str == "success"

                    if outputs:
                        job["status"] = "downloading"
                        for node_id, node_out in outputs.items():
                            if not isinstance(node_out, dict):
                                continue
                            for bucket in ("videos", "gifs", "images"):
                                items = node_out.get(bucket) or []
                                for item in items:
                                    if not isinstance(item, dict):
                                        continue
                                    fn = item.get("filename")
                                    sub = item.get("subfolder", "")
                                    ft = item.get("type", "output")
                                    key = f"{node_id}:{sub}/{fn}"
                                    if not fn or key in seen_files:
                                        continue
                                    seen_files.add(key)
                                    local_name = await _download_remote_take(session, remote_url, fn, sub, ft)
                                    if local_name:
                                        take_info = {
                                            "node_id": str(node_id),
                                            "filename": local_name,
                                            "subfolder": "",
                                            "type": "output",
                                            "bucket": bucket,
                                        }
                                        job["takes"].append(take_info)
                                        job["logs"].append(f"Downloaded {local_name} (node {node_id})")
                                        if PromptServer is not None:
                                            try:
                                                PromptServer.instance.send_sync("lamb_remote_take", {
                                                    "job_id": job_id,
                                                    **take_info,
                                                })
                                            except Exception:
                                                pass

                    if status_str == "error":
                        job["status"] = "error"
                        job["error"] = "Remote GPU execution reported an error"
                        break
                    if completed:
                        job["status"] = "completed"
                        job["logs"].append(f"Render complete ({len(job['takes'])} take(s) synced to Dailies Wall)")
                        break
                else:
                    # Check queue to distinguish queued vs rendering
                    try:
                        async with session.get(f"{remote_url}/queue") as r_q:
                            q = await r_q.json() if r_q.status == 200 else {}
                        running_ids = [item[1] for item in q.get("queue_running", []) if len(item) > 1]
                        if remote_prompt_id in running_ids:
                            job["status"] = "rendering"
                        else:
                            job["status"] = "queued"
                    except Exception:
                        pass

                job["elapsed_s"] = round(time.time() - started, 1)
                await asyncio.sleep(2.0)
            else:
                job["status"] = "timeout"
                job["error"] = "Timed out waiting for remote GPU render"
    except Exception as exc:
        job["status"] = "error"
        job["error"] = str(exc)

    job["elapsed_s"] = round(time.time() - started, 1)

    if auto_stop and instance_id and vast_api_key:
        kill_res = await _kill_vast_instance(vast_api_key, int(instance_id))
        job["auto_stopped"] = bool(kill_res.get("ok"))
        job["logs"].append(f"Auto-Stop GPU #{instance_id}: {'OK' if kill_res.get('ok') else 'FAILED'}")


def register_routes() -> None:
    if PromptServer is None:
        return
    routes = PromptServer.instance.routes

    @routes.get("/lamb/gpu/config")
    async def get_config(request: web.Request) -> web.Response:
        cfg = _load_config()
        return web.json_response({
            "remote_url": cfg.get("remote_url", ""),
            "vast_api_key": _mask_key(cfg.get("vast_api_key", "")),
            "has_vast_key": bool(cfg.get("vast_api_key")),
            "vast_template_hash": cfg.get("vast_template_hash", ""),
            "gpu_preference": cfg.get("gpu_preference", "RTX 5090"),
            "auto_stop": bool(cfg.get("auto_stop", False)),
            "active_instance_id": cfg.get("active_instance_id"),
        })

    @routes.post("/lamb/gpu/config")
    async def post_config(request: web.Request) -> web.Response:
        data = await request.json()
        cfg = _load_config()
        if "remote_url" in data:
            cfg["remote_url"] = _norm_url(str(data["remote_url"]))
        if "vast_template_hash" in data:
            cfg["vast_template_hash"] = str(data["vast_template_hash"]).strip()
        if "gpu_preference" in data and data["gpu_preference"]:
            cfg["gpu_preference"] = str(data["gpu_preference"]).strip()
        if "auto_stop" in data:
            cfg["auto_stop"] = bool(data["auto_stop"])
        if data.get("clear_key"):
            cfg["vast_api_key"] = ""
        elif "vast_api_key" in data:
            raw_k = str(data["vast_api_key"]).strip()
            if raw_k and not raw_k.startswith("***"):
                cfg["vast_api_key"] = raw_k
        _save_config(cfg)
        return web.json_response({"ok": True, "remote_url": cfg["remote_url"], "has_vast_key": bool(cfg["vast_api_key"])})

    @routes.get("/lamb/gpu/status")
    async def get_status(request: web.Request) -> web.Response:
        cfg = _load_config()
        st = await _fetch_remote_status(cfg.get("remote_url", ""))
        instances = await _fetch_vast_instances(cfg.get("vast_api_key", "")) if cfg.get("vast_api_key") else []
        st["instances"] = instances
        st["active_instance_id"] = cfg.get("active_instance_id") or (instances[0]["id"] if instances else None)
        st["has_vast_key"] = bool(cfg.get("vast_api_key"))
        st["auto_stop"] = bool(cfg.get("auto_stop", False))
        return web.json_response(st)

    @routes.post("/lamb/gpu/vast/spinup")
    async def post_spinup(request: web.Request) -> web.Response:
        cfg = _load_config()
        body = {}
        try:
            body = await request.json()
        except Exception:
            pass
        if not cfg.get("vast_api_key"):
            return web.json_response({"ok": False, "error": "Add your Vast.ai API key in GPU Config first."})
        gpu_pref = body.get("gpu_preference") or cfg.get("gpu_preference") or "RTX 5090"
        tmpl = body.get("vast_template_hash") or cfg.get("vast_template_hash") or ""
        res = await _spinup_vast_instance(cfg["vast_api_key"], gpu_pref, tmpl)
        if res.get("ok") and res.get("instance_id"):
            cfg["active_instance_id"] = res["instance_id"]
            _save_config(cfg)
        return web.json_response(res)

    @routes.post("/lamb/gpu/vast/kill")
    async def post_kill(request: web.Request) -> web.Response:
        cfg = _load_config()
        body = {}
        try:
            body = await request.json()
        except Exception:
            pass
        inst_id = body.get("instance_id") or cfg.get("active_instance_id")
        if not cfg.get("vast_api_key"):
            return web.json_response({"ok": False, "error": "No Vast.ai API key configured."})
        if not inst_id:
            return web.json_response({"ok": False, "error": "No active Vast.ai instance ID to destroy."})
        res = await _kill_vast_instance(cfg["vast_api_key"], int(inst_id))
        if res.get("ok") and str(inst_id) == str(cfg.get("active_instance_id")):
            cfg["active_instance_id"] = None
            _save_config(cfg)
        return web.json_response(res)

    @routes.post("/lamb/gpu/dispatch")
    async def post_dispatch(request: web.Request) -> web.Response:
        data = await request.json()
        cfg = _load_config()
        remote_url = _norm_url(data.get("remote_url") or cfg.get("remote_url", ""))
        prompt = data.get("prompt")
        if not remote_url:
            return web.json_response({"ok": False, "error": "No Remote GPU ComfyUI URL configured. Paste it and click Connect."})
        if not isinstance(prompt, dict) or not prompt:
            return web.json_response({"ok": False, "error": "Empty ComfyUI prompt payload."})

        # Discover all local input media referenced in prompt + explicit files list
        media_names: Set[str] = set()
        for f in data.get("files") or []:
            if isinstance(f, str) and f.strip():
                media_names.add(f.strip())
        _scan_prompt_media_files(prompt, media_names)

        uploaded: List[str] = []
        missing: List[str] = []
        timeout = aiohttp.ClientTimeout(total=120)
        try:
            async with aiohttp.ClientSession(timeout=timeout) as session:
                for rel in sorted(media_names):
                    lp = _resolve_local_input(rel)
                    if lp is None:
                        missing.append(rel)
                        continue
                    ok = await _upload_local_file(session, remote_url, lp, rel)
                    if ok:
                        uploaded.append(rel)

                async with session.post(
                    f"{remote_url}/prompt",
                    json={"prompt": prompt, "client_id": f"lamb_home_{uuid.uuid4().hex[:8]}"},
                ) as resp:
                    res_body = await resp.json()
                    if resp.status != 200 or not res_body.get("prompt_id"):
                        return web.json_response({
                            "ok": False,
                            "error": f"Remote /prompt rejected (HTTP {resp.status}): {res_body}",
                        })
                    remote_prompt_id = res_body["prompt_id"]
        except Exception as exc:
            return web.json_response({"ok": False, "error": f"Dispatch error: {exc}"})

        job_id = uuid.uuid4().hex[:10]
        auto_stop = bool(data.get("auto_stop", cfg.get("auto_stop", False)))
        inst_id = data.get("instance_id") or cfg.get("active_instance_id")
        JOBS[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "remote_url": remote_url,
            "remote_prompt_id": remote_prompt_id,
            "uploaded_files": uploaded,
            "missing_files": missing,
            "takes": [],
            "logs": [f"Uploaded {len(uploaded)} local asset(s) → queued {remote_prompt_id[:8]}"],
            "elapsed_s": 0.0,
            "auto_stop": auto_stop,
            "error": None,
        }
        asyncio.create_task(
            _monitor_remote_job(
                job_id,
                remote_url,
                remote_prompt_id,
                auto_stop,
                int(inst_id) if inst_id else None,
                cfg.get("vast_api_key", ""),
            )
        )
        return web.json_response({
            "ok": True,
            "job_id": job_id,
            "remote_prompt_id": remote_prompt_id,
            "uploaded_count": len(uploaded),
            "uploaded_files": uploaded,
        })

    @routes.get("/lamb/gpu/job/{job_id}")
    async def get_job(request: web.Request) -> web.Response:
        job_id = request.match_info["job_id"]
        job = JOBS.get(job_id)
        if not job:
            return web.json_response({"ok": False, "error": "Job not found"}, status=404)
        return web.json_response({"ok": True, **job})


if PromptServer is not None:
    register_routes()
