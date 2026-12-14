"""
evolum_frontdoor.py — EVOLUM Studio Front-Door Upgrades (WF-EFD1)
Provides core helpers for reading/writing evolum_meta in PNG/JPEG/WebP,
project-level metadata storage, and ComfyUI HTTP API endpoints for scanning
image folders, syncing to input/, and editing metadata in-place.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from PIL import Image, PngImagePlugin
except ImportError:
    raise ImportError("Pillow is required for evolum_frontdoor.py")

try:
    from server import PromptServer
except ImportError:
    PromptServer = None

try:
    import folder_paths
except ImportError:
    folder_paths = None


# === Core Helpers ===


def read_evolum_image_meta(path: Path) -> dict:
    """
    Safely reads embedded JSON under PNG tEXt/iTXt key `evolum_meta` or
    JPEG EXIF UserComment/ImageDescription/JPEG comment. Returns {} for
    plain images or any error — never raises.
    """
    try:
        img = Image.open(path)
        meta_str = ""
        if img.format == "PNG":
            for k, v in (img.text or {}).items():
                if k.strip().lower() == "evolum_meta":
                    meta_str = v
                    break
        elif img.format in ("JPEG", "WEBP"):
            exif = img.getexif()
            if exif:
                # Try UserComment (37510) first
                uc = exif.get(37510)
                if uc and isinstance(uc, bytes):
                    try:
                        meta_str = uc.decode("utf-8")
                    except UnicodeDecodeError:
                        meta_str = uc.decode("latin1", errors="ignore")
                # Fallback to ImageDescription (270)
                if not meta_str:
                    desc = exif.get(270)
                    if isinstance(desc, str):
                        meta_str = desc
                # Fallback to JPEG comment
                if not meta_str and hasattr(img, "comment"):
                    meta_str = img.comment or ""
        if meta_str:
            return json.loads(meta_str)
    except Exception:
        pass
    return {}


def write_evolum_image_meta(path: Path, meta: dict) -> bool:
    """
    Cleans/normalizes `meta` dict (optional string fields: `character`,
    `wardrobe`, `scene`, `action`, `voice_id`, `notes`). Writes to PNG as
    `evolum_meta` tEXt chunk preserving all other chunks. For JPEG/WebP,
    writes to EXIF ImageDescription (tag 270). Saves atomically.
    Returns True on success.
    """
    try:
        # Normalize meta
        allowed_keys = {"character", "wardrobe", "scene", "action", "voice_id", "notes"}
        clean_meta = {k: str(v) for k, v in meta.items() if k in allowed_keys and v is not None}
        meta_json = json.dumps(clean_meta, separators=(",", ":"), ensure_ascii=False)

        with Image.open(path) as src_img:
            fmt = src_img.format
            src_img.load()
            copy_img = src_img.copy()
            existing_text = dict(getattr(src_img, "text", None) or {})
            existing_exif = src_img.getexif() if fmt in ("JPEG", "WEBP") else None

        if fmt == "PNG":
            pnginfo = PngImagePlugin.PngInfo()
            for k, v in existing_text.items():
                if k.strip().lower() != "evolum_meta":
                    pnginfo.add_text(k, str(v))
            pnginfo.add_text("evolum_meta", meta_json)
            fd, tmp_name = tempfile.mkstemp(dir=path.parent, suffix=".png")
            os.close(fd)
            temp_path = Path(tmp_name)
            try:
                copy_img.save(temp_path, format="PNG", pnginfo=pnginfo)
                os.replace(temp_path, path)
            except Exception:
                temp_path.unlink(missing_ok=True)
                raise
        elif fmt in ("JPEG", "WEBP"):
            exif = existing_exif
            exif[270] = meta_json  # ImageDescription
            exif_bytes = exif.tobytes()
            fd, tmp_name = tempfile.mkstemp(dir=path.parent, suffix=f".{fmt.lower()}")
            os.close(fd)
            temp_path = Path(tmp_name)
            try:
                copy_img.save(temp_path, format=fmt, exif=exif_bytes)
                os.replace(temp_path, path)
            except Exception:
                temp_path.unlink(missing_ok=True)
                raise
        else:
            return False
        return True
    except Exception:
        return False


def load_project_details() -> dict:
    """Loads optional project details from evolum_project_details.json."""
    p = Path(__file__).resolve().parent / "evolum_project_details.json"
    try:
        if p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def save_project_details(data: dict) -> dict:
    """Saves project details to evolum_project_details.json."""
    p = Path(__file__).resolve().parent / "evolum_project_details.json"
    try:
        clean_data = {}
        if isinstance(data, dict):
            for k in ["project_title", "world_notes", "style_notes"]:
                v = data.get(k)
                if v is not None:
                    clean_data[k] = str(v)
            chars = data.get("characters")
            if isinstance(chars, list):
                clean_chars = []
                for c in chars:
                    if isinstance(c, dict):
                        cc = {}
                        for kk in ["name", "voice_id", "wardrobe", "notes"]:
                            vv = c.get(kk)
                            if vv is not None:
                                cc[kk] = str(vv)
                        if cc:
                            clean_chars.append(cc)
                if clean_chars:
                    clean_data["characters"] = clean_chars
        p.write_text(json.dumps(clean_data, indent=2, ensure_ascii=False), encoding="utf-8")
        return clean_data
    except Exception:
        return {}


def format_context_block(project_ctx: dict, image_meta: dict) -> str:
    """Formats any non-empty fields from project_ctx and image_meta into a concise directive block."""
    lines = []

    def add_field(label: str, value: str):
        if value and isinstance(value, str) and value.strip():
            lines.append(f"{label}: {value.strip()}")

    # Project context
    add_field("Project Title", project_ctx.get("project_title"))
    add_field("World Notes", project_ctx.get("world_notes"))
    add_field("Style Notes", project_ctx.get("style_notes"))

    # Image meta
    add_field("Character", image_meta.get("character"))
    add_field("Wardrobe", image_meta.get("wardrobe"))
    add_field("Scene", image_meta.get("scene"))
    add_field("Action", image_meta.get("action"))
    add_field("Voice ID", image_meta.get("voice_id"))
    add_field("Notes", image_meta.get("notes"))

    return "\n".join(lines)


def _natural_key(name: str) -> List[int | str]:
    """Natural sort key that handles mixed alphanumeric strings."""
    return [int(s) if s.isdigit() else s.lower() for s in re.split(r"(\d+)", name)]


def _get_comfy_input_dir() -> Path:
    """Resolves ComfyUI input directory."""
    if folder_paths is not None:
        try:
            return Path(folder_paths.get_input_directory())
        except Exception:
            pass
    return Path(__file__).resolve().parents[2] / "input"


def _pick_folder_win32() -> str:
    """Runs isolated tkinter askdirectory in subprocess (Windows only)."""
    if sys.platform != "win32":
        return ""
    try:
        py_exe = Path(sys.executable)
        if (py_exe.parent / "pythonw.exe").exists():
            py_exe = py_exe.parent / "pythonw.exe"
        script = '''
import tkinter
import tkinter.filedialog
root = tkinter.Tk()
root.withdraw()
folder = tkinter.filedialog.askdirectory(title='Select EVOLUM Studio Image Source Folder')
print(folder or '')
'''
        result = subprocess.run(
            [str(py_exe), "-c", script],
            capture_output=True,
            text=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=120
        )
        if result.returncode == 0:
            folder = result.stdout.strip()
            if folder and Path(folder).is_dir():
                return folder
    except Exception:
        pass
    return ""


# === ComfyUI Routes ===


def _register_routes() -> None:
    if PromptServer is None:
        return
    routes = PromptServer.instance.routes

    @routes.post("/evolum/folder/pick")
    async def pick_folder(request: Any) -> Any:
        folder = await asyncio.to_thread(_pick_folder_win32)
        return web.json_response({
            "ok": True,
            "folder": folder,
            "cancelled": not bool(folder)
        })

    @routes.post("/evolum/folder/scan")
    async def scan_folder(request: Any) -> Any:
        data = await request.json()
        folder = Path(data.get("folder", ""))
        if not folder.is_dir():
            return web.json_response({"ok": False, "error": "Invalid folder path."})
        page = max(1, int(data.get("page", 1)))
        page_size = max(1, min(100, int(data.get("page_size", 12))))
        sync_to_input = bool(data.get("sync_to_input", True))

        extensions = {".png", ".jpg", ".jpeg", ".webp"}
        files = [f for f in folder.iterdir() if f.is_file() and f.suffix.lower() in extensions]
        files.sort(key=lambda f: _natural_key(f.name))

        total = len(files)
        total_pages = max(1, (total + page_size - 1) // page_size)
        page = min(page, total_pages)
        start_idx = (page - 1) * page_size
        end_idx = min(start_idx + page_size, total)
        page_files = files[start_idx:end_idx]

        input_dir = _get_comfy_input_dir()
        deck_dir = input_dir / "evolum_deck"
        if sync_to_input:
            deck_dir.mkdir(exist_ok=True)

        images_out = []
        for idx in range(start_idx, end_idx):
            f = files[idx]
            meta = read_evolum_image_meta(f)
            has_meta = bool(meta)
            comfy_name = ""
            if sync_to_input:
                safe_name = re.sub(r"[^\w\-_.]", "_", f.name)
                dest = deck_dir / safe_name
                try:
                    if not dest.exists() or dest.stat().st_mtime != f.stat().st_mtime or dest.stat().st_size != f.stat().st_size:
                        shutil.copy2(f, dest)
                    comfy_name = f"evolum_deck/{safe_name}"
                except Exception:
                    pass
            images_out.append({
                "index": idx,
                "filename": f.name,
                "comfy_name": comfy_name,
                "subfolder": "evolum_deck",
                "source_path": str(f),
                "has_meta": has_meta,
                "meta": meta
            })

        return web.json_response({
            "ok": True,
            "folder": str(folder),
            "total": total,
            "page": page,
            "total_pages": total_pages,
            "page_size": page_size,
            "start_index": start_idx,
            "end_index": end_idx,
            "images": images_out
        })

    @routes.get("/evolum/image/meta")
    async def get_image_meta(request: Any) -> Any:
        filename = request.query.get("filename", "").strip()
        source_path = request.query.get("source_path", "").strip()
        path_str = source_path or filename
        if not path_str:
            return web.json_response({"ok": False, "error": "Missing filename or source_path."})
        p = Path(path_str)
        if not p.exists():
            return web.json_response({"ok": False, "error": "File not found."})
        meta = read_evolum_image_meta(p)
        return web.json_response({
            "ok": True,
            "has_meta": bool(meta),
            "meta": meta,
            "path": str(p)
        })

    @routes.post("/evolum/image/meta")
    async def set_image_meta(request: Any) -> Any:
        data = await request.json()
        filename = str(data.get("filename", "")).strip()
        source_path = str(data.get("source_path", "")).strip()
        meta = data.get("meta", {})
        if not isinstance(meta, dict):
            return web.json_response({"ok": False, "error": "Invalid meta object."})

        updated_paths = []
        if source_path:
            p = Path(source_path)
            if p.exists():
                if write_evolum_image_meta(p, meta):
                    updated_paths.append(str(p))
        if filename:
            input_dir = _get_comfy_input_dir()
            p = input_dir / filename
            if p.exists():
                if write_evolum_image_meta(p, meta):
                    updated_paths.append(str(p))

        return web.json_response({
            "ok": True,
            "meta": meta,
            "updated_paths": updated_paths
        })

    @routes.get("/evolum/project/details")
    async def get_project_details(request: Any) -> Any:
        return web.json_response({
            "ok": True,
            "details": load_project_details()
        })

    @routes.post("/evolum/project/details")
    async def save_project_details_route(request: Any) -> Any:
        data = await request.json()
        saved = save_project_details(data)
        return web.json_response({
            "ok": True,
            "details": saved
        })


# Register routes on import
try:
    from aiohttp import web
    _register_routes()
except Exception:
    pass
