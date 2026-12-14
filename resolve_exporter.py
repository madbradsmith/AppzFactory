"""
resolve_exporter.py — LAMB v4 1-Click DaVinci Resolve Exporter (WF-R47 + WF-R48)
Collects rendered takes from local ComfyUI output/, builds a flat zero-friction
project folder on Desktop, parses exact MP4 durations in pure Python (mvhd atom),
and emits both a self-linking FCP7 XML timeline and a native DaVinci Resolve Lua
import script.
"""

from __future__ import annotations

import datetime
import re
import shutil
import struct
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional
from xml.sax.saxutils import escape

from aiohttp import web

try:
    from server import PromptServer
except ImportError:
    PromptServer = None

try:
    import folder_paths
except ImportError:
    folder_paths = None

FPS = 24


def _comfy_output_dir() -> Path:
    if folder_paths is not None:
        try:
            return Path(folder_paths.get_output_directory())
        except Exception:
            pass
    return Path(__file__).resolve().parents[2] / "output"


def _mp4_duration_seconds(mp4_path: Path) -> float:
    """Pure-Python MP4 mvhd atom duration parser (no ffprobe required)."""
    try:
        data = mp4_path.read_bytes()
        idx = data.find(b"mvhd")
        if idx == -1 or idx + 28 > len(data):
            return 5.0
        version = data[idx + 4]
        if version == 1 and idx + 36 <= len(data):
            timescale = struct.unpack(">I", data[idx + 20:idx + 24])[0]
            duration = struct.unpack(">Q", data[idx + 24:idx + 32])[0]
        else:
            timescale = struct.unpack(">I", data[idx + 12:idx + 16])[0]
            duration = struct.unpack(">I", data[idx + 16:idx + 20])[0]
        if timescale > 0 and duration > 0:
            return max(0.5, duration / timescale)
    except Exception:
        pass
    return 5.0


def _file_url_win(p: Path) -> str:
    s = str(p.resolve()).replace("\\", "/")
    if len(s) >= 2 and s[1] == ":":
        s = s[0] + "%3a" + s[2:]
    return "file://localhost/" + urllib.parse.quote(s, safe="/%:")


def _build_fcp7_xml(project_name: str, clips: List[Dict[str, Any]]) -> str:
    total_frames = sum(c["frames"] for c in clips)
    v_items = []
    a_items = []
    markers = []
    cursor = 0

    for idx, c in enumerate(clips, start=1):
        fid = f"file-{idx}"
        dur = c["frames"]
        start = cursor
        end = cursor + dur
        cursor = end
        url = _file_url_win(c["dest_path"])
        cname = escape(c["clip_name"])
        take_label = escape(c["take_label"])

        v_items.append(
            f"""          <clipitem id="clipitem-v{idx}">
            <name>{cname}</name>
            <duration>{dur}</duration>
            <rate><timebase>{FPS}</timebase><ntsc>FALSE</ntsc></rate>
            <start>{start}</start>
            <end>{end}</end>
            <in>0</in>
            <out>{dur}</out>
            <file id="{fid}">
              <name>{cname}</name>
              <pathurl>{url}</pathurl>
              <rate><timebase>{FPS}</timebase><ntsc>FALSE</ntsc></rate>
              <duration>{dur}</duration>
              <timecode>
                <rate><timebase>{FPS}</timebase><ntsc>FALSE</ntsc></rate>
                <string>00:00:00:00</string>
                <frame>0</frame>
                <displayformat>NDF</displayformat>
              </timecode>
              <media>
                <video><samplecharacteristics><width>1920</width><height>1080</height></samplecharacteristics></video>
                <audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></audio>
              </media>
            </file>
          </clipitem>"""
        )

        a_items.append(
            f"""          <clipitem id="clipitem-a{idx}">
            <name>{cname}</name>
            <duration>{dur}</duration>
            <rate><timebase>{FPS}</timebase><ntsc>FALSE</ntsc></rate>
            <start>{start}</start>
            <end>{end}</end>
            <in>0</in>
            <out>{dur}</out>
            <file id="{fid}"/>
            <sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>
          </clipitem>"""
        )

        markers.append(
            f"""    <marker>
      <name>{take_label}</name>
      <comment>{cname}</comment>
      <in>{start}</in>
      <out>-1</out>
    </marker>"""
        )

    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence id="seq-lamb-1">
    <name>{escape(project_name)}_LAMB_Assembly</name>
    <duration>{total_frames}</duration>
    <rate><timebase>{FPS}</timebase><ntsc>FALSE</ntsc></rate>
    <timecode>
      <rate><timebase>{FPS}</timebase><ntsc>FALSE</ntsc></rate>
      <string>00:00:00:00</string>
      <frame>0</frame>
      <displayformat>NDF</displayformat>
    </timecode>
    <media>
      <video>
        <track>
{chr(10).join(v_items)}
        </track>
      </video>
      <audio>
        <track>
{chr(10).join(a_items)}
        </track>
      </audio>
    </media>
{chr(10).join(markers)}
  </sequence>
</xmeml>
"""


def _build_resolve_lua(project_name: str, clips: List[Dict[str, Any]]) -> str:
    paths_lua = ",\n".join(
        f'  "{str(c["dest_path"].resolve()).replace(chr(92), "/")}"' for c in clips
    )
    return f"""-- LAMB v4 Native DaVinci Resolve Timeline Builder (WF-R47)
-- Run in DaVinci Resolve Console (Lua): dofile("C:/Users/c6182/Desktop/run_lamb_{project_name}.lua")
local resolve = Resolve()
local pm = resolve:GetProjectManager()
local proj = pm:GetCurrentProject()
local mp = proj:GetMediaPool()
local root = mp:GetRootFolder()
local bin = mp:AddSubFolder(root, "LAMB_{project_name}")
mp:SetCurrentFolder(bin)

local files = {{
{paths_lua}
}}

local imported = mp:ImportMedia(files)
local tl = mp:CreateEmptyTimeline("LAMB_{project_name}_Assembly")
if tl then
  mp:AppendToTimeline(imported)
  print("LAMB Resolve Assembly created with " .. tostring(#files) .. " clips!")
else
  print("ERROR: Could not create timeline.")
end
"""


def register_routes() -> None:
    if PromptServer is None:
        return
    routes = PromptServer.instance.routes

    @routes.post("/lamb/resolve/export")
    async def export_to_resolve(request: web.Request) -> web.Response:
        data = await request.json()
        raw_name = str(data.get("project_name") or "LAMB_Cut").strip()
        proj_slug = re.sub(r"[^A-Za-z0-9_-]+", "_", raw_name).strip("_") or "LAMB_Cut"
        takes = data.get("takes") or []
        if not isinstance(takes, list) or not takes:
            return web.json_response({"ok": False, "error": "No rendered takes on Dailies Wall yet."})

        out_dir = _comfy_output_dir()
        ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        desktop = Path.home() / "Desktop"
        export_dir = desktop / "LAMB_Resolve_Exports" / f"{proj_slug}_{ts}"
        export_dir.mkdir(parents=True, exist_ok=True)

        clips: List[Dict[str, Any]] = []
        sorted_takes = sorted(takes, key=lambda t: int(t.get("take_num", 99)))
        for idx, t in enumerate(sorted_takes, start=1):
            fn = str(t.get("filename") or "").strip()
            sub = str(t.get("subfolder") or "").strip()
            if not fn:
                continue
            src = (out_dir / sub / fn) if sub else (out_dir / fn)
            if not src.exists():
                src = out_dir / Path(fn).name
            if not src.exists():
                continue

            tnum = int(t.get("take_num", idx))
            dest_name = f"{idx:02d}_T{tnum:02d}_{src.name}"
            dest_path = export_dir / dest_name
            shutil.copy2(src, dest_path)

            dur_s = _mp4_duration_seconds(dest_path)
            clips.append({
                "take_num": tnum,
                "take_label": f"Take T{tnum:02d}",
                "clip_name": dest_name,
                "dest_path": dest_path,
                "duration_s": round(dur_s, 2),
                "frames": max(1, int(round(dur_s * FPS))),
            })

        if not clips:
            return web.json_response({"ok": False, "error": "Could not locate rendered MP4 files in local output/."})

        xml_path = export_dir / f"{proj_slug}_Assembly.xml"
        xml_path.write_text(_build_fcp7_xml(proj_slug, clips), encoding="utf-8")

        lua_path = desktop / f"run_lamb_{proj_slug}.lua"
        lua_path.write_text(_build_resolve_lua(proj_slug, clips), encoding="utf-8")

        return web.json_response({
            "ok": True,
            "clip_count": len(clips),
            "export_dir": str(export_dir),
            "xml_path": str(xml_path),
            "lua_path": str(lua_path),
            "lua_cmd": f'dofile("{str(lua_path).replace(chr(92), "/")}")',
        })


if PromptServer is not None:
    register_routes()
