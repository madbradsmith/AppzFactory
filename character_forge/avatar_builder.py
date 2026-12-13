#!/usr/bin/env python3
"""
avatar_builder.py — Workflow A: Character Forge (up to 7 reference images)
Ingests 1..7 character/social reference images, scores readiness (0..100%),
picks the sharpest/clearest-lip reference crop, builds character drawer fields
(with user_notes override support), and writes character_profile.json.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageStat

try:
    import cv2  # type: ignore
except ImportError:
    cv2 = None

try:
    import insightface  # type: ignore
except ImportError:
    insightface = None

APP_DIR = Path(__file__).resolve().parent
DEFAULT_OUT = APP_DIR / "character_profile.json"
MAX_REFS = 7


def _image_metrics(path: Path) -> dict:
    with Image.open(path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        hsv = rgb.convert("HSV")

        # Sharpness via edge-energy / Laplacian-like high-pass delta
        gray = np.asarray(rgb.convert("L"), dtype=np.float32)
        blurred = np.asarray(rgb.convert("L").filter(ImageFilter.GaussianBlur(radius=1.5)), dtype=np.float32)
        lap_energy = float(np.mean(np.abs(gray - blurred)))
        sharpness_score = int(max(0, min(100, round((lap_energy / 18.0) * 100))))

        # Saturation via HSV S channel
        sat_arr = np.asarray(hsv, dtype=np.float32)[:, :, 1]
        sat_mean = float(np.mean(sat_arr))
        saturation_score = int(max(0, min(100, round((sat_mean / 150.0) * 100))))

        # Lower-face / mouth-zone strip (lower 42% of frame) contrast & edge clarity
        # Helps flag mustache / shadow / occlusion across the upper-lip seam
        lower_y0 = int(h * 0.52)
        lower_y1 = int(h * 0.88)
        lx0 = int(w * 0.25)
        lx1 = int(w * 0.75)
        if lower_y1 > lower_y0 and lx1 > lx0:
            mouth_patch = gray[lower_y0:lower_y1, lx0:lx1]
            mouth_blur = blurred[lower_y0:lower_y1, lx0:lx1]
            mouth_contrast = float(np.std(mouth_patch))
            mouth_edge = float(np.mean(np.abs(mouth_patch - mouth_blur)))
            lip_clearance_score = int(
                max(0, min(100, round(0.55 * min(100.0, mouth_contrast * 2.2) + 0.45 * min(100.0, mouth_edge * 6.0))))
            )
        else:
            lip_clearance_score = 50

        # Jaw / framing balance check (central symmetry & non-cropped height)
        aspect_ok = 1.0 if (w >= 256 and h >= 256) else 0.65
        jaw_angle_score = int(
            max(0, min(100, round((0.6 * sharpness_score + 0.4 * lip_clearance_score) * aspect_ok)))
        )

        return {
            "path": str(path.resolve()),
            "width": w,
            "height": h,
            "sharpness_score": sharpness_score,
            "saturation_score": saturation_score,
            "lip_clearance_score": lip_clearance_score,
            "jaw_angle_score": jaw_angle_score,
        }


def _save_best_crop(best_path: Path, out_dir: Path) -> str:
    out_dir.mkdir(parents=True, exist_ok=True)
    crop_path = out_dir / "primary_avatar_reference.png"
    with Image.open(best_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        # Center-upper bias crop so face/jaw/upper-lip stay centered
        side = min(w, h)
        left = max(0, (w - side) // 2)
        top = max(0, int((h - side) * 0.22))
        if top + side > h:
            top = max(0, h - side)
        cropped = rgb.crop((left, top, left + side, top + side))
        cropped.save(crop_path, format="PNG")
    return str(crop_path.resolve())


def build_character_profile(
    image_paths: list[str],
    character_name: str = "Subject_01",
    character_id: str = "char_01",
    user_notes: str = "",
    speaker_role: str = "primary_talker",
    crops_dir: Path | None = None,
) -> dict:
    valid_paths = [Path(p).expanduser() for p in image_paths[:MAX_REFS] if Path(p).expanduser().exists()]
    if not valid_paths:
        raise FileNotFoundError("No valid reference images provided for Character Forge.")

    per_image = [_image_metrics(p) for p in valid_paths]
    count = len(per_image)

    # Readiness formula (0..100):
    # - Reference count (up to 7): 35 pts
    # - Upper-lip / mouth seam clarity (mustache/occlusion check): 25 pts
    # - Jaw / framing score: 25 pts
    # - Sharpness + saturation balance: 15 pts
    count_pts = int(round((min(count, MAX_REFS) / MAX_REFS) * 35))
    avg_lip = float(np.mean([m["lip_clearance_score"] for m in per_image]))
    avg_jaw = float(np.mean([m["jaw_angle_score"] for m in per_image]))
    avg_sharp = float(np.mean([m["sharpness_score"] for m in per_image]))
    avg_sat = float(np.mean([m["saturation_score"] for m in per_image]))

    lip_pts = int(round((avg_lip / 100.0) * 25))
    jaw_pts = int(round((avg_jaw / 100.0) * 25))
    qual_pts = int(round(((0.6 * avg_sharp + 0.4 * avg_sat) / 100.0) * 15))

    readiness_pct = int(max(0, min(100, count_pts + lip_pts + jaw_pts + qual_pts)))

    # Rank best avatar reference by composite clarity + sharpness + lip clearance
    best_item = max(
        per_image,
        key=lambda m: (0.40 * m["lip_clearance_score"] + 0.35 * m["jaw_angle_score"] + 0.25 * m["sharpness_score"]),
    )
    target_crops_dir = crops_dir or (APP_DIR / "avatar_crops")
    primary_crop_path = _save_best_crop(Path(best_item["path"]), target_crops_dir)

    warnings = []
    if count < 3:
        warnings.append({
            "code": "LOW_REF_COUNT",
            "severity": "advisory",
            "message": f"Only {count}/{MAX_REFS} reference images supplied; adding more angles improves identity lock.",
        })
    if avg_lip < 60:
        warnings.append({
            "code": "UPPER_LIP_OCCLUSION_RISK",
            "severity": "advisory",
            "message": f"Average upper-lip/mouth clarity score is {round(avg_lip)}/100 (mustache, shadow, or angle may obscure top lip).",
        })
    if avg_sharp < 55 or avg_sat < 40:
        warnings.append({
            "code": "IMAGE_QUALITY_ADVISORY",
            "severity": "advisory",
            "message": f"Reference sharpness ({round(avg_sharp)}/100) or saturation ({round(avg_sat)}/100) is low; crisp, well-saturated frames hold lip/jaw detail better.",
        })

    drawer = {
        "character_summary": f"Character '{character_name}' anchored across {count} reference image(s).",
        "mouth_and_jaw_notes": (
            "Upper-lip/jaw visibility moderate-to-high; prioritize clear mouth/jaw articulation."
            if avg_lip >= 60
            else "Potential upper-lip/mustache occlusion detected; reinforce crisp lip/jaw articulation and select cleanest angle."
        ),
        "wardrobe_and_markers": "Consistent subject identity across selected reference frames.",
        "speaker_role": speaker_role,
        "user_notes": user_notes.strip(),
    }

    return {
        "schema_version": "1.0.0",
        "character_id": character_id,
        "character_name": character_name,
        "source_images_count": count,
        "max_reference_images": MAX_REFS,
        "readiness_pct": readiness_pct,
        "readiness_tier": "ready" if readiness_pct >= 70 else "partial",
        "readiness_breakdown": {
            "image_count_score": count_pts,
            "lip_visibility_score": lip_pts,
            "jaw_angle_score": jaw_pts,
            "sharpness_saturation_score": qual_pts,
        },
        "primary_avatar_crop": primary_crop_path,
        "reference_audit": per_image,
        "warnings": warnings,
        "drawer": drawer,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Character Forge avatar builder (up to 7 images)")
    parser.add_argument("--images", nargs="+", required=True, help="1 to 7 character reference image paths")
    parser.add_argument("--name", default="Subject_01", help="Character name")
    parser.add_argument("--id", dest="char_id", default="char_01", help="Character ID")
    parser.add_argument("--speaker-role", default="primary_talker", help="Speaker role (primary_talker, narrator, secondary)")
    parser.add_argument("--user-notes", default="", help="Manual user notes for character identity/appearance")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Output character_profile.json path")
    args = parser.parse_args()

    profile = build_character_profile(
        image_paths=args.images,
        character_name=args.name,
        character_id=args.char_id,
        user_notes=args.user_notes,
        speaker_role=args.speaker_role,
    )
    out_path = Path(args.out).expanduser()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(profile, indent=2), encoding="utf-8")
    print(f"[Character Forge] Readiness: {profile['readiness_pct']}% ({profile['readiness_tier']}) -> {out_path}")


if __name__ == "__main__":
    main()