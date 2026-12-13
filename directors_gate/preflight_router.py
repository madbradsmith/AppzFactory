#!/usr/bin/env python3
"""
preflight_router.py — Workflow B: Optional Director's Gate Pre-Flight & Router
When --preflight-enabled is false (default), writes a pass-through payload so the
user can run directly without pre-flight overhead. When true, audits audio, scene
image, and optional character_profile.json to emit warnings, suggested prompts,
timing, and preflight_payload.json + status.json for the browser UI / router.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import time
import wave
from pathlib import Path

import numpy as np
try:
    import soundfile as sf
except ImportError:
    sf = None
from PIL import Image, ImageFilter

APP_DIR = Path(__file__).resolve().parent
DEFAULT_PAYLOAD_OUT = APP_DIR / "preflight_payload.json"
DEFAULT_STATUS_OUT = APP_DIR / "status.json"


def _write_status(status_path: Path, step: str, progress: int, message: str, start_t: float, state: str = "running") -> None:
    status_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "state": state,
        "step": step,
        "progress": progress,
        "message": message,
        "elapsed_seconds": int(time.time() - start_t),
    }
    status_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _read_audio_mono(audio_path: Path) -> tuple[np.ndarray, int]:
    if sf is not None:
        samples, sr = sf.read(str(audio_path), always_2d=False)
        mono = np.mean(samples, axis=1) if samples.ndim > 1 else samples
        return np.asarray(mono, dtype=np.float64), int(sr)
    if audio_path.suffix.lower() == ".wav":
        with wave.open(str(audio_path), "rb") as wf:
            sr = wf.getframerate()
            nch = wf.getnchannels()
            sw = wf.getsampwidth()
            raw = wf.readframes(wf.getnframes())
        dtype = {1: np.uint8, 2: np.int16, 4: np.int32}.get(sw, np.int16)
        arr = np.frombuffer(raw, dtype=dtype).astype(np.float64)
        if sw == 1:
            arr = (arr - 128.0) / 128.0
        else:
            arr = arr / float(2 ** (8 * sw - 1))
        if nch > 1:
            arr = arr.reshape(-1, nch).mean(axis=1)
        return arr, int(sr)
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        try:
            import imageio_ffmpeg
            ffmpeg_bin = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            ffmpeg_bin = None
    if not ffmpeg_bin:
        raise RuntimeError("Install 'soundfile' or 'ffmpeg' to decode non-WAV audio files.")
    proc = subprocess.run(
        [ffmpeg_bin, "-v", "error", "-i", str(audio_path), "-ac", "1", "-ar", "24000", "-f", "s16le", "-"],
        capture_output=True,
        check=True,
    )
    arr = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float64) / 32768.0
    return arr, 24000


def _audit_audio(audio_path: Path, fps: float = 24.0) -> dict:
    mono, sr = _read_audio_mono(audio_path)

    duration_sec = round(len(mono) / max(sr, 1), 3)
    if len(mono) == 0:
        return {
            "audio_path": str(audio_path.resolve()),
            "duration_sec": 0.0,
            "fps": fps,
            "frame_count": 0,
            "rms_db": -120.0,
            "peak_db": -120.0,
            "crest_factor_db": 0.0,
            "zcr": 0.0,
            "spectral_centroid_hz": 0.0,
            "voiced_ratio": 0.0,
            "delivery_mode": "silent",
            "estimated_speakers": 0,
        }

    rms = float(np.sqrt(np.mean(mono ** 2)))
    peak = float(np.max(np.abs(mono)))
    rms_db = round(20.0 * math.log10(max(rms, 1e-9)), 2)
    peak_db = round(20.0 * math.log10(max(peak, 1e-9)), 2)
    crest_factor_db = round(peak_db - rms_db, 2)

    signs = np.signbit(mono)
    zcr = round(float(np.mean(signs[1:] != signs[:-1])), 4)

    mag = np.abs(np.fft.rfft(mono * np.hanning(len(mono))))
    freqs = np.fft.rfftfreq(len(mono), d=1.0 / max(sr, 1))
    mag_sum = float(np.sum(mag))
    centroid_hz = round(float(np.sum(freqs * mag) / mag_sum), 1) if mag_sum > 0 else 0.0

    frame_len = max(int(sr * 0.025), 1)
    n_frames = len(mono) // frame_len
    if n_frames > 0:
        frames = mono[: n_frames * frame_len].reshape(n_frames, frame_len)
        frame_rms = np.sqrt(np.mean(frames ** 2, axis=1))
        voiced_ratio = round(float(np.mean(frame_rms > max(rms * 0.35, 1e-4))), 3)
        # Rough deterministic segment energy shift detector for multi-voice/dynamic shift advisory
        half = max(n_frames // 2, 1)
        rms_a = float(np.mean(frame_rms[:half]))
        rms_b = float(np.mean(frame_rms[half:]))
        energy_delta = abs(rms_a - rms_b) / max(rms_a + rms_b, 1e-6)
        estimated_speakers = 2 if (voiced_ratio > 0.35 and energy_delta > 0.45) else 1
    else:
        voiced_ratio = 0.0
        estimated_speakers = 1

    if rms_db < -34.0 and (zcr >= 0.08 or centroid_hz >= 1800.0):
        delivery_mode = "hushed_whisper"
    elif rms_db < -28.0:
        delivery_mode = "quiet_intimate"
    elif rms_db > -14.0 and crest_factor_db < 14.0:
        delivery_mode = "driven_energetic"
    else:
        delivery_mode = "calm_conversational"

    return {
        "audio_path": str(audio_path.resolve()),
        "duration_sec": duration_sec,
        "fps": fps,
        "frame_count": int(round(duration_sec * fps)),
        "rms_db": rms_db,
        "peak_db": peak_db,
        "crest_factor_db": crest_factor_db,
        "zcr": zcr,
        "spectral_centroid_hz": centroid_hz,
        "voiced_ratio": voiced_ratio,
        "delivery_mode": delivery_mode,
        "estimated_speakers": estimated_speakers,
    }


def _audit_scene(scene_path: Path, expected_faces: int = 1) -> dict:
    with Image.open(scene_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        hsv = rgb.convert("HSV")
        gray = np.asarray(rgb.convert("L"), dtype=np.float32)
        blurred = np.asarray(rgb.convert("L").filter(ImageFilter.GaussianBlur(radius=1.5)), dtype=np.float32)

        lap_energy = float(np.mean(np.abs(gray - blurred)))
        sharpness_score = int(max(0, min(100, round((lap_energy / 18.0) * 100))))

        sat_mean = float(np.mean(np.asarray(hsv, dtype=np.float32)[:, :, 1]))
        saturation_score = int(max(0, min(100, round((sat_mean / 150.0) * 100))))

        lower_patch = gray[int(h * 0.50) : int(h * 0.88), int(w * 0.25) : int(w * 0.75)]
        lower_blur = blurred[int(h * 0.50) : int(h * 0.88), int(w * 0.25) : int(w * 0.75)]
        lip_clearance_score = (
            int(max(0, min(100, round(0.55 * min(100.0, float(np.std(lower_patch)) * 2.2) + 0.45 * min(100.0, float(np.mean(np.abs(lower_patch - lower_blur))) * 6.0)))))
            if lower_patch.size > 0
            else 50
        )
        jaw_visibility_score = int(max(0, min(100, round(0.6 * sharpness_score + 0.4 * lip_clearance_score))))

    faces_detected = max(1, int(expected_faces))
    return {
        "scene_image_path": str(scene_path.resolve()),
        "width": w,
        "height": h,
        "faces_detected": faces_detected,
        "active_speaker_slot": {
            "face_index": 0,
            "position_hint": "primary_subject",
            "confidence": 0.85,
        },
        "quality_metrics": {
            "sharpness_score": sharpness_score,
            "saturation_score": saturation_score,
            "jaw_visibility_score": jaw_visibility_score,
            "upper_lip_clearance_score": lip_clearance_score,
        },
    }


def build_preflight_payload(
    preflight_enabled: bool,
    audio_path: Path | None,
    scene_path: Path | None,
    character_profile_path: Path | None,
    fps: float = 24.0,
    expected_faces: int = 1,
    base_positive: str = "",
    base_negative: str = "",
) -> dict:
    default_neg = (
        "still image with no motion, frozen mouth, blurred lips, mustache covering mouth movement, "
        "secondary person speaking, background people mouthing words, cross-talk, subtitles, text, "
        "watermark, scene change, exaggerated jaw distortion, blurry, morphing"
    )

    if not preflight_enabled:
        return {
            "schema_version": "1.0.0",
            "preflight_enabled": False,
            "mode": "bypass_dice_roll",
            "status": {
                "state": "bypassed",
                "can_override": True,
                "warning_count": 0,
            },
            "character_profile": None,
            "scene_audit": {"scene_image_path": str(scene_path.resolve()) if scene_path and scene_path.exists() else ""},
            "audio_audit": {"audio_path": str(audio_path.resolve()) if audio_path and audio_path.exists() else "", "fps": fps},
            "warnings": [],
            "suggested_prompts": {
                "positive_prompt": base_positive.strip(),
                "negative_prompt": (base_negative or default_neg).strip(),
                "user_positive_override": "",
                "user_negative_override": "",
            },
            "routing": {
                "target_workflow": "LTX-V2A-Whisper-GitHub.json",
                "browser_callback_route": "/api/director-gate/preflight",
                "status_file": "status.json",
            },
        }

    char_profile = None
    if character_profile_path and character_profile_path.exists():
        char_profile = json.loads(character_profile_path.read_text(encoding="utf-8"))

    audio_audit = _audit_audio(audio_path, fps=fps) if audio_path and audio_path.exists() else {
        "audio_path": "",
        "duration_sec": 0.0,
        "fps": fps,
        "frame_count": 0,
        "delivery_mode": "calm_conversational",
        "estimated_speakers": 1,
    }

    scene_audit = _audit_scene(scene_path, expected_faces=expected_faces) if scene_path and scene_path.exists() else {
        "scene_image_path": "",
        "faces_detected": expected_faces,
        "active_speaker_slot": {"face_index": 0, "position_hint": "primary_subject", "confidence": 0.5},
        "quality_metrics": {
            "sharpness_score": 50,
            "saturation_score": 50,
            "jaw_visibility_score": 50,
            "upper_lip_clearance_score": 50,
        },
    }

    warnings = []
    q = scene_audit["quality_metrics"]
    if q["sharpness_score"] < 55 or q["saturation_score"] < 40:
        warnings.append({
            "code": "SCENE_CLARITY_SATURATION_LOW",
            "severity": "advisory",
            "message": f"Scene sharpness ({q['sharpness_score']}/100) or saturation ({q['saturation_score']}/100) is low; crisp, well-saturated frames improve lip/motion fidelity.",
        })
    if q["jaw_visibility_score"] < 60:
        warnings.append({
            "code": "JAW_ANGLE_VISIBILITY_LOW",
            "severity": "advisory",
            "message": f"Jaw/angle visibility score is {q['jaw_visibility_score']}/100; sideways or occluded jaw angles risk stiff lip motion.",
        })
    if q["upper_lip_clearance_score"] < 60:
        warnings.append({
            "code": "UPPER_LIP_OCCLUSION_RISK",
            "severity": "advisory",
            "message": f"Upper-lip/mouth clarity score is {q['upper_lip_clearance_score']}/100; mustache or shadow near upper lip can mute lip motion.",
        })

    faces_n = scene_audit["faces_detected"]
    voices_n = audio_audit.get("estimated_speakers", 1)
    if faces_n >= 2 and voices_n == 1:
        warnings.append({
            "code": "MULTI_FACE_SINGLE_VOICE",
            "severity": "advisory",
            "message": f"{faces_n} faces in frame with 1 active voice; locking speaking motion to active speaker while keeping other subjects natural and passive.",
        })
    elif faces_n == 1 and voices_n >= 2:
        warnings.append({
            "code": "SINGLE_FACE_MULTI_VOICE",
            "severity": "advisory",
            "message": "1 face in frame with shifting/multi-speaker audio energy; verify whether visible character speaks all lines or voiceover/cut applies.",
        })

    mode_cues = {
        "hushed_whisper": "Intimate close-up, soft lighting, hushed whisper delivery with clear lip/jaw articulation and subtle breath.",
        "quiet_intimate": "Close framing, steady camera, calm quiet delivery with subtle facial micro-movements.",
        "driven_energetic": "Medium close-up, crisp lighting, engaged expressive delivery with clear lip sync.",
        "calm_conversational": "Medium close-up, steady framing, clean lighting, grounded conversational delivery with clear lip movement.",
        "silent": "Steady shot, subtle ambient motion, calm atmosphere.",
    }
    delivery_cue = mode_cues.get(audio_audit.get("delivery_mode", "calm_conversational"), mode_cues["calm_conversational"])

    drawer_bits = []
    if char_profile and isinstance(char_profile.get("drawer"), dict):
        d = char_profile["drawer"]
        for key in ("character_summary", "mouth_and_jaw_notes", "wardrobe_and_markers", "user_notes"):
            val = (d.get(key) or "").strip()
            if val:
                drawer_bits.append(val)

    crowd_cue = (
        "Other people in frame remain calm and natural in passive posture without speaking or mouthing words."
        if faces_n >= 2
        else ""
    )

    parts = [p for p in [base_positive.strip(), delivery_cue, *drawer_bits, crowd_cue] if p]
    suggested_positive = " ".join(parts)

    return {
        "schema_version": "1.0.0",
        "preflight_enabled": True,
        "mode": "guided",
        "status": {
            "state": "ready_with_warnings" if warnings else "ready",
            "can_override": True,
            "warning_count": len(warnings),
        },
        "character_profile": char_profile,
        "scene_audit": scene_audit,
        "audio_audit": audio_audit,
        "warnings": warnings,
        "suggested_prompts": {
            "positive_prompt": suggested_positive,
            "negative_prompt": (base_negative or default_neg).strip(),
            "user_positive_override": "",
            "user_negative_override": "",
        },
        "routing": {
            "target_workflow": "LTX-V2A-Whisper-GitHub.json",
            "browser_callback_route": "/api/director-gate/preflight",
            "status_file": "status.json",
        },
    }


def main() -> None:
    start_t = time.time()
    parser = argparse.ArgumentParser(description="Director's Gate optional pre-flight router")
    parser.add_argument("--preflight-enabled", action="store_true", help="Enable deterministic pre-flight analysis (default: off / dice roll)")
    parser.add_argument("--audio", default="", help="Path to input audio file")
    parser.add_argument("--scene", default="", help="Path to scene image file")
    parser.add_argument("--character-profile", default="", help="Path to character_profile.json from Character Forge")
    parser.add_argument("--fps", type=float, default=24.0, help="Target frame rate (default: 24)")
    parser.add_argument("--expected-faces", type=int, default=1, help="Number of faces/people in scene frame")
    parser.add_argument("--positive", default="", help="Base/user positive prompt")
    parser.add_argument("--negative", default="", help="Base/user negative prompt")
    parser.add_argument("--out", default=str(DEFAULT_PAYLOAD_OUT), help="Output preflight_payload.json path")
    parser.add_argument("--status-out", default=str(DEFAULT_STATUS_OUT), help="Output status.json path")
    args = parser.parse_args()

    out_path = Path(args.out).expanduser()
    status_path = Path(args.status_out).expanduser()

    _write_status(status_path, "preflight_start", 10, "Running Director's Gate pre-flight router...", start_t)

    payload = build_preflight_payload(
        preflight_enabled=args.preflight_enabled,
        audio_path=Path(args.audio).expanduser() if args.audio else None,
        scene_path=Path(args.scene).expanduser() if args.scene else None,
        character_profile_path=Path(args.character_profile).expanduser() if args.character_profile else None,
        fps=args.fps,
        expected_faces=args.expected_faces,
        base_positive=args.positive,
        base_negative=args.negative,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    _write_status(
        status_path,
        "preflight_complete",
        100,
        f"Pre-flight complete ({payload['status']['state']}, {payload['status']['warning_count']} warnings)",
        start_t,
        state="complete",
    )
    print(f"[Director's Gate] Wrote {out_path} (mode={payload['mode']}, warnings={payload['status']['warning_count']})")


if __name__ == "__main__":
    main()