import base64
import json
import math
import mimetypes
import os
import shutil
import subprocess
import urllib.request
import wave
from pathlib import Path

import numpy as np

try:
    import soundfile as sf
except ImportError:
    sf = None

try:
    from PIL import Image, ImageFilter
except ImportError:
    Image = None
    ImageFilter = None

try:
    import cv2
except ImportError:
    cv2 = None

_WHISPER_MODEL = None


def _get_comfy_input_dir() -> Path:
    try:
        import folder_paths  # type: ignore

        return Path(folder_paths.get_input_directory())
    except Exception:
        return Path.cwd() / "input"


def _resolve_input_file(filename: str) -> Path | None:
    if not filename or not str(filename).strip():
        return None
    raw = str(filename).strip()
    # Handle ComfyUI annotated paths like "clip.mp3 [input]"
    if " [" in raw and raw.endswith("]"):
        raw = raw.rsplit(" [", 1)[0].strip()
    p = Path(raw)
    if p.is_file():
        return p
    input_dir = _get_comfy_input_dir()
    candidate = input_dir / raw
    if candidate.is_file():
        return candidate
    return None


def _read_audio_mono(audio_path: Path) -> tuple[np.ndarray, int]:
    if sf is not None:
        try:
            samples, sr = sf.read(str(audio_path), always_2d=False)
            mono = np.mean(samples, axis=1) if samples.ndim > 1 else samples
            return np.asarray(mono, dtype=np.float64), int(sr)
        except Exception:
            pass
    if audio_path.suffix.lower() == ".wav":
        with wave.open(str(audio_path), "rb") as wf:
            sr = wf.getframerate()
            nch = wf.getnchannels()
            sw = wf.getsampwidth()
            raw = wf.readframes(wf.getnframes())
        dtype = {1: np.uint8, 2: np.int16, 4: np.int32}.get(sw, np.int16)
        arr = np.frombuffer(raw, dtype=dtype).astype(np.float64)
        arr = (arr - 128.0) / 128.0 if sw == 1 else arr / float(2 ** (8 * sw - 1))
        if nch > 1:
            arr = arr.reshape(-1, nch).mean(axis=1)
        return arr, int(sr)
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        try:
            import imageio_ffmpeg  # type: ignore

            ffmpeg_bin = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            ffmpeg_bin = None
    if not ffmpeg_bin:
        raise RuntimeError("Need soundfile or ffmpeg to decode audio.")
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-v",
            "error",
            "-i",
            str(audio_path),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "s16le",
            "-",
        ],
        capture_output=True,
        check=True,
    )
    arr = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float64) / 32768.0
    return arr, 16000


def _analyze_image(image_path: Path | None) -> dict:
    info = {
        "has_image": False,
        "width": 0,
        "height": 0,
        "face_count": 1,
        "faces": [],
        "shot_scale": "medium close-up",
        "lighting": "natural cinematic lighting",
        "warnings": [],
    }
    if not image_path or not image_path.is_file() or Image is None:
        return info

    info["has_image"] = True
    with Image.open(image_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        info["width"], info["height"] = w, h

        rgb_arr = np.asarray(rgb, dtype=np.float32)
        gray = np.asarray(rgb.convert("L"), dtype=np.float32)
        mean_luma = float(np.mean(gray))
        r_mean = float(np.mean(rgb_arr[:, :, 0]))
        b_mean = float(np.mean(rgb_arr[:, :, 2]))

        if mean_luma < 75:
            info["lighting"] = "low-key moody cinematic lighting"
        elif mean_luma > 175:
            info["lighting"] = "bright, clean daylight lighting"
        elif r_mean - b_mean > 18:
            info["lighting"] = "warm cinematic lighting"
        elif b_mean - r_mean > 18:
            info["lighting"] = "cool dramatic lighting"
        else:
            info["lighting"] = "natural balanced cinematic lighting"

        if ImageFilter is not None:
            blurred = np.asarray(
                rgb.convert("L").filter(ImageFilter.GaussianBlur(radius=1.5)),
                dtype=np.float32,
            )
            sharpness = int(max(0, min(100, round((float(np.mean(np.abs(gray - blurred))) / 18.0) * 100))))
            if sharpness < 45:
                info["warnings"].append(
                    f"Reference image sharpness is low ({sharpness}/100) — sharper stills yield cleaner lip-sync."
                )

    # Detect frontal + profile faces via OpenCV Haar cascades (zero extra downloads)
    if cv2 is not None:
        try:
            img_bgr = cv2.imread(str(image_path))
            if img_bgr is not None:
                img_gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
                ih, iw = img_gray.shape[:2]
                min_dim = max(36, int(min(ih, iw) * 0.08))
                raw_boxes = []

                frontal_path = str(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml")
                frontal = cv2.CascadeClassifier(frontal_path)
                for x, y, fw, fh in frontal.detectMultiScale(
                    img_gray, scaleFactor=1.1, minNeighbors=5, minSize=(min_dim, min_dim)
                ):
                    raw_boxes.append((int(x), int(y), int(fw), int(fh)))

                profile_path = str(Path(cv2.data.haarcascades) / "haarcascade_profileface.xml")
                if Path(profile_path).is_file():
                    profile = cv2.CascadeClassifier(profile_path)
                    for x, y, fw, fh in profile.detectMultiScale(
                        img_gray, scaleFactor=1.1, minNeighbors=5, minSize=(min_dim, min_dim)
                    ):
                        raw_boxes.append((int(x), int(y), int(fw), int(fh)))
                    flipped = cv2.flip(img_gray, 1)
                    for x, y, fw, fh in profile.detectMultiScale(
                        flipped, scaleFactor=1.1, minNeighbors=5, minSize=(min_dim, min_dim)
                    ):
                        raw_boxes.append((int(iw - x - fw), int(y), int(fw), int(fh)))

                # Dedupe overlapping face detections by center proximity
                deduped = []
                for box in raw_boxes:
                    bx, by, bw, bh = box
                    bcx, bcy = bx + bw / 2.0, by + bh / 2.0
                    is_dup = False
                    for dx, dy, dw, dh in deduped:
                        dcx, dcy = dx + dw / 2.0, dy + dh / 2.0
                        if abs(bcx - dcx) < max(bw, dw) * 0.55 and abs(bcy - dcy) < max(bh, dh) * 0.55:
                            is_dup = True
                            break
                    if not is_dup:
                        deduped.append(box)

                faces = [
                    {"cx": round((x + fw / 2.0) / max(iw, 1), 3), "rel_h": round(fh / max(ih, 1), 3)}
                    for x, y, fw, fh in deduped
                ]
                faces.sort(key=lambda f: f["cx"])
                if faces:
                    info["face_count"] = len(faces)
                    info["faces"] = faces
                    max_h = max(f["rel_h"] for f in faces)
                    if max_h >= 0.42:
                        info["shot_scale"] = "intimate close-up"
                    elif max_h >= 0.24:
                        info["shot_scale"] = "medium close-up"
                    elif max_h >= 0.14:
                        info["shot_scale"] = "medium shot"
                    else:
                        info["shot_scale"] = "medium-wide shot"
        except Exception:
            pass

    return info


def _transcribe_audio_local(audio_path: Path) -> list[dict]:
    """Run lightweight local faster-whisper on CPU (int8) so VRAM stays 100% free for LTX-2.0."""
    global _WHISPER_MODEL
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError:
        return []

    try:
        if _WHISPER_MODEL is None:
            _WHISPER_MODEL = WhisperModel("base.en", device="cpu", compute_type="int8")
        segments_iter, _ = _WHISPER_MODEL.transcribe(
            str(audio_path),
            beam_size=1,
            vad_filter=True,
        )
        out = []
        for seg in segments_iter:
            txt = (seg.text or "").strip()
            if txt:
                out.append(
                    {
                        "start": round(float(seg.start), 2),
                        "end": round(float(seg.end), 2),
                        "text": txt,
                    }
                )
        return out
    except Exception:
        return []


def _analyze_audio(audio_path: Path | None) -> dict:
    info = {
        "has_audio": False,
        "duration_sec": 0.0,
        "delivery_mode": "calm conversational",
        "estimated_speakers": 1,
        "segments": [],
        "full_transcript": "",
        "warnings": [],
    }
    if not audio_path or not audio_path.is_file():
        return info

    info["has_audio"] = True
    try:
        mono, sr = _read_audio_mono(audio_path)
    except Exception as exc:
        info["warnings"].append(f"Audio decode warning: {exc}")
        return info

    if len(mono) == 0:
        info["warnings"].append("Audio file appears silent/empty.")
        return info

    duration_sec = round(len(mono) / max(sr, 1), 2)
    info["duration_sec"] = duration_sec

    rms = float(np.sqrt(np.mean(mono ** 2)))
    peak = float(np.max(np.abs(mono)))
    rms_db = 20.0 * math.log10(max(rms, 1e-9))
    peak_db = 20.0 * math.log10(max(peak, 1e-9))
    crest_db = peak_db - rms_db
    zcr = float(np.mean(np.signbit(mono[1:]) != np.signbit(mono[:-1])))

    if rms_db < -34.0 and zcr >= 0.08:
        info["delivery_mode"] = "hushed whisper"
    elif rms_db < -28.0:
        info["delivery_mode"] = "quiet, intimate"
    elif rms_db > -14.0 and crest_db < 14.0:
        info["delivery_mode"] = "intense, energetic"
    else:
        info["delivery_mode"] = "calm, grounded conversational"

    segments = _transcribe_audio_local(audio_path)

    # Estimate spectral centroid per segment to detect speaker turns cleanly
    if segments:
        centroids = []
        for seg in segments:
            s_idx = max(0, int(seg["start"] * sr))
            e_idx = min(len(mono), int(seg["end"] * sr))
            chunk = mono[s_idx:e_idx]
            if len(chunk) > 64:
                mag = np.abs(np.fft.rfft(chunk * np.hanning(len(chunk))))
                freqs = np.fft.rfftfreq(len(chunk), d=1.0 / max(sr, 1))
                m_sum = float(np.sum(mag))
                c_hz = float(np.sum(freqs * mag) / m_sum) if m_sum > 0 else 0.0
                seg["centroid_hz"] = round(c_hz, 1)
                centroids.append(c_hz)
            else:
                seg["centroid_hz"] = 0.0

        if len(centroids) >= 2:
            c_min, c_max = min(centroids), max(centroids)
            if (c_max - c_min) > 260.0:
                mid = (c_min + c_max) / 2.0
                info["estimated_speakers"] = 2
                for seg in segments:
                    seg["speaker"] = "Speaker A" if seg["centroid_hz"] <= mid else "Speaker B"
            else:
                for seg in segments:
                    seg["speaker"] = "Speaker"
        else:
            for seg in segments:
                seg["speaker"] = "Speaker"

        info["segments"] = segments
        info["full_transcript"] = " ".join(s["text"] for s in segments).strip()

    return info


def _try_gemini_multimodal_prompt(
    image_paths: list[Path], audio_path: Path | None
) -> str | None:
    """Optional fast multimodal upgrade when GEMINI_API_KEY is present in the pod environment."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    valid_imgs = [p for p in image_paths if p and p.is_file()][:6]
    if not api_key or not valid_imgs or not audio_path or not audio_path.is_file():
        return None
    total_bytes = sum(p.stat().st_size for p in valid_imgs) + audio_path.stat().st_size
    if total_bytes > 18 * 1024 * 1024:
        return None

    aud_mime = mimetypes.guess_type(str(audio_path))[0] or "audio/mpeg"
    aud_b64 = base64.b64encode(audio_path.read_bytes()).decode("ascii")

    if len(valid_imgs) >= 2:
        instruction = (
            f"You are Director's Gate for LTX-2.0 multi-angle scene coverage. "
            f"You are given {len(valid_imgs)} storyboard frames in order (Shot 1 through Shot {len(valid_imgs)}) plus the scene audio. "
            "Write ONE concise, editable, action-first cinematic prompt (4-6 sentences, plain prose, no bullets, no markdown) "
            "that opens on Shot 1 and directs clean hard cuts across the provided storyboard angles timed to the spoken dialogue beats "
            "(preserving exact character faces, wardrobe, and lighting from the frames, with strict non-speaker discipline so listeners "
            "keep their mouths closed and never mimic the speaker's laugh unless speaking). Never use cross-dissolves."
        )
    else:
        instruction = (
            "You are Director's Gate for LTX-2.0 audio-to-video generation. "
            "Look at the attached still image and listen to the attached audio clip. "
            "Write ONE concise, editable, action-first cinematic prompt (3-5 sentences, plain prose, no bullets, no markdown) "
            "describing: (1) locked static camera matching the exact framing of the image with zero cuts or dissolves; "
            "(2) who is speaking each line in chronological order based on the audio, including exact spoken emotions/pauses/laughs; "
            "(3) STRICT non-speaker discipline: explicitly lock the listening person's facial expression during every beat so the listener "
            "keeps their mouth closed and NEVER mimics the speaker's laugh or expression unless they actually speak."
        )

    parts = [{"text": instruction}]
    for p in valid_imgs:
        img_mime = mimetypes.guess_type(str(p))[0] or "image/png"
        parts.append({"inline_data": {"mime_type": img_mime, "data": base64.b64encode(p.read_bytes()).decode("ascii")}})
    parts.append({"inline_data": {"mime_type": aud_mime, "data": aud_b64}})

    body = {
        "contents": [{"parts": parts}],
        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 380},
    }

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
        return text if text else None
    except Exception:
        return None


def build_suggested_prompt(
    image_path: Path | None,
    audio_path: Path | None,
    storyboard_paths: list[Path] | None = None,
) -> dict:
    all_imgs = [p for p in (storyboard_paths or []) if p and p.is_file()]
    if not all_imgs and image_path and image_path.is_file():
        all_imgs = [image_path]

    shot_infos = [_analyze_image(p) for p in all_imgs] if all_imgs else [_analyze_image(None)]
    img_info = shot_infos[0]
    aud_info = _analyze_audio(audio_path)
    warnings = list(img_info["warnings"]) + list(aud_info["warnings"])

    shot_count = max(1, len(all_imgs))
    max_faces = max((s["face_count"] for s in shot_infos), default=1)
    face_count = img_info["face_count"]

    if shot_count >= 2:
        base_negative = (
            "still image with no motion, cross-dissolve, sloppy morph transition, subtitles, text, "
            "watermark, exaggerated jaw movement, shouting, distorted mouth, blurry, morphing"
        )
    else:
        base_negative = (
            "still image with no motion, cross-dissolve, camera cut, scene change, sudden zoom, "
            "framing change, subtitles, text, watermark, exaggerated jaw movement, shouting, "
            "distorted mouth, blurry, morphing"
        )

    if max_faces >= 2:
        suggested_negative = (
            base_negative
            + ", secondary person speaking out of turn, listener laughing along, expression bleed across faces"
        )
    else:
        suggested_negative = base_negative

    # Optional Gemini multimodal path if user explicitly configured GEMINI_API_KEY
    gemini_prompt = _try_gemini_multimodal_prompt(all_imgs, audio_path)
    if gemini_prompt:
        return {
            "ok": True,
            "engine": "gemini-2.5-flash-multimodal",
            "suggested_prompt": gemini_prompt,
            "suggested_negative_prompt": suggested_negative,
            "face_count": face_count,
            "shot_count": shot_count,
            "duration_sec": aud_info["duration_sec"],
            "delivery_mode": aud_info["delivery_mode"],
            "transcript": aud_info["full_transcript"],
            "warnings": warnings,
        }

    lighting = img_info["lighting"]
    delivery = aud_info["delivery_mode"]
    segments = aud_info["segments"]

    if shot_count >= 2:
        # Multi-angle storyboard coverage prompt!
        shot_descs = []
        for idx, si in enumerate(shot_infos, start=1):
            fc = si["face_count"]
            scale = si["shot_scale"]
            subj = f"{fc} subjects in frame" if fc >= 2 else "single subject"
            shot_descs.append(f"Shot {idx} ({scale}, {subj})")

        subject_line = (
            f"Multi-angle cinematic coverage in {lighting} across {shot_count} storyboard frames "
            f"({', '.join(shot_descs)}), using clean editorial hard cuts with zero cross-dissolves "
            "while preserving exact character faces, wardrobe, and environment continuity."
        )
        if segments:
            beats = []
            for i, seg in enumerate(segments[:8]):
                shot_idx = (i % shot_count) + 1
                spk = seg.get("speaker", "Speaker")
                line = seg["text"].replace('"', "'")
                prefix = f"Opens on Shot 1" if i == 0 else f"clean hard cut to Shot {shot_idx}"
                beats.append(f'{prefix} as {spk} says "{line}"')
            dialogue_line = f"With {delivery} delivery: " + "; then ".join(beats) + "."
        else:
            dialogue_line = (
                f"Opens on Shot 1 matching the reference framing, then executes clean hard cuts "
                f"across Shots 2–{shot_count} on the {delivery} dialogue beats."
            )
    else:
        # Single-shot locked camera prompt (zero accidental dissolves)
        if face_count >= 2:
            subject_line = (
                f"Locked static camera matching the exact framing of the reference image in {lighting}, "
                f"with zero cuts, zero zoom, and zero dissolves. All {face_count} people remain in their exact "
                "positions from the reference image (left to right)."
            )
        else:
            subject_line = (
                f"Locked static camera matching the exact framing of the reference image in {lighting}, "
                "with zero cuts, zero zoom, and zero dissolves. The subject remains in their exact position "
                "and delivers their lines with grounded presence."
            )

        if segments:
            beat_phrases = []
            for seg in segments[:6]:
                spk = seg.get("speaker", "Speaker")
                line = seg["text"].replace('"', "'")
                if face_count >= 2:
                    beat_phrases.append(f'{spk} says "{line}"')
                else:
                    beat_phrases.append(f'"{line}"')
            if face_count >= 2:
                dialogue_line = (
                    f"With {delivery} delivery, the dialogue unfolds in order: "
                    + "; then ".join(beat_phrases)
                    + "."
                )
            else:
                dialogue_line = (
                    f"Speaking with {delivery} delivery, the subject says: "
                    + " ".join(beat_phrases)
                    + "."
                )
        else:
            dialogue_line = (
                f"The active speaker delivers the dialogue with {delivery} pacing, "
                "clear natural lip and jaw articulation, and subtle breathing."
            )

    if max_faces >= 2:
        isolation_line = (
            "Only the active speaker's mouth moves for each spoken line; the listening subject "
            "remains completely composed and serious with a closed mouth, never mimicking the speaker's "
            "expression or laughing along unless explicitly directed."
        )
    else:
        isolation_line = (
            "Smooth natural micro-expressions and crisp lip-sync matching every syllable."
        )

    suggested = f"{subject_line} {dialogue_line} {isolation_line}".strip()
    return {
        "ok": True,
        "engine": "local-whisper-opencv" if segments else "local-acoustic-opencv",
        "suggested_prompt": suggested,
        "suggested_negative_prompt": suggested_negative,
        "face_count": face_count,
        "shot_count": shot_count,
        "duration_sec": aud_info["duration_sec"],
        "delivery_mode": delivery,
        "transcript": aud_info["full_transcript"],
        "warnings": warnings,
    }


class DirectorGateAutoDuration:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "audio": ("AUDIO",),
                "fps": ("FLOAT", {"default": 24.0, "min": 8.0, "max": 60.0, "step": 1.0}),
                "prompt": (
                    "STRING",
                    {
                        "default": "",
                        "multiline": True,
                        "placeholder": "Auto-fills when Image + Audio are loaded (editable)...",
                    },
                ),
                "negative_prompt": (
                    "STRING",
                    {
                        "default": "",
                        "multiline": True,
                        "placeholder": "Auto-fills when Image + Audio are loaded (editable)...",
                    },
                ),
                "accept_settings": (
                    "BOOLEAN",
                    {
                        "default": False,
                        "label_on": "LOCKED IN (READY)",
                        "label_off": "REVIEW & ACCEPT",
                    },
                ),
            }
        }

    RETURN_TYPES = ("AUDIO", "STRING", "FLOAT", "INT", "FLOAT", "STRING", "STRING")
    RETURN_NAMES = ("audio", "end_time", "duration_sec", "frame_count", "fps", "prompt", "negative_prompt")
    FUNCTION = "execute"
    CATEGORY = "DirectorControls"

    def execute(self, audio, fps, prompt, negative_prompt, accept_settings):
        if not accept_settings:
            raise ValueError(
                "DIRECTOR GATE: Toggle 'accept_settings' ON inside the Yellow Director's Controls group to lock in your take before running."
            )

        waveform = audio["waveform"]
        sample_rate = float(audio["sample_rate"])
        raw_sec = waveform.shape[-1] / sample_rate

        # Snap up to LTX-2.0 8n + 1 frame rule so the final syllable is never clipped
        n = max(1, math.ceil((raw_sec * fps - 1.0) / 8.0))
        frame_count = int(n * 8 + 1)
        duration_sec = round(frame_count / float(fps), 2)

        # Pad audio tail with clean silence (+0.5s safety margin past whole-second ceil boundary)
        # so AudioCrop (m:ss) ALWAYS sees start_time < end_time < audio_length without clipping the last syllable
        total_secs = max(1, int(math.ceil(raw_sec)))
        target_samples = int(round((total_secs + 0.5) * sample_rate))
        cur_samples = waveform.shape[-1]
        if cur_samples < target_samples:
            import torch

            pad_shape = list(waveform.shape[:-1]) + [target_samples - cur_samples]
            silence = torch.zeros(pad_shape, dtype=waveform.dtype, device=waveform.device)
            waveform = torch.cat([waveform, silence], dim=-1)
            audio = {**audio, "waveform": waveform}

        end_time = f"{total_secs // 60}:{total_secs % 60:02d}"

        return (
            audio,
            end_time,
            duration_sec,
            frame_count,
            float(fps),
            (prompt or "").strip(),
            (negative_prompt or "").strip(),
        )


# Register live ComfyUI API endpoint for the "Suggest Prompt (Analyze Image + Audio)" button
try:
    from aiohttp import web  # type: ignore
    from server import PromptServer  # type: ignore

    @PromptServer.instance.routes.post("/director_gate/suggest_prompt")
    async def director_gate_suggest_prompt(request):
        try:
            body = await request.json()
        except Exception:
            body = {}
        image_name = str(body.get("image_name") or "").strip()
        audio_name = str(body.get("audio_name") or "").strip()
        raw_sb = body.get("storyboard_images") or []
        if not isinstance(raw_sb, list):
            raw_sb = []

        sb_paths = [p for p in (_resolve_input_file(str(fn)) for fn in raw_sb if fn) if p is not None]
        image_path = sb_paths[0] if sb_paths else _resolve_input_file(image_name)
        audio_path = _resolve_input_file(audio_name)

        if not image_path and not audio_path:
            return web.json_response(
                {
                    "ok": False,
                    "error": "Upload at least 1 Storyboard shot (1A) and Voice Audio (1B) first.",
                },
                status=400,
            )

        result = build_suggested_prompt(image_path, audio_path, storyboard_paths=sb_paths)
        try:
            from .evolum_frontdoor import (
                format_context_block,
                load_project_details,
                read_evolum_image_meta,
            )
            disk_meta = read_evolum_image_meta(image_path) if image_path else {}
            req_meta = body.get("image_meta") if isinstance(body.get("image_meta"), dict) else {}
            eff_meta = {**disk_meta, **{k: v for k, v in req_meta.items() if v}}
            req_proj = body.get("project_context") if isinstance(body.get("project_context"), dict) else None
            eff_proj = req_proj if req_proj is not None else load_project_details()
            ctx_block = format_context_block(eff_proj, eff_meta)
            if ctx_block and result.get("ok") and result.get("suggested_prompt"):
                result["suggested_prompt"] = f"{ctx_block}\n\n{result['suggested_prompt']}"
            result["image_meta"] = eff_meta
            result["context_used"] = bool(ctx_block)
        except Exception:
            pass
        return web.json_response(result)
except Exception:
    pass
