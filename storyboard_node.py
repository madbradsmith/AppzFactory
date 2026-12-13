import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps

GRID_LAYOUTS = {
    "4x3 (12-Frame Storyboard)": (4, 3),
    "4x2 (8-Shot Scene)": (4, 2),
    "3x2 (6-Shot Sequence)": (3, 2),
    "2x2 (4-Shot Coverage)": (2, 2),
    "2x1 (2-Shot / Reverse)": (2, 1),
    "1x1 (Single Shot)": (1, 1),
}


def _get_input_dir() -> Path:
    try:
        import folder_paths  # type: ignore

        return Path(folder_paths.get_input_directory())
    except Exception:
        return Path.cwd() / "input"


def _resolve_slot_path(filename: str) -> Path | None:
    if not filename or not str(filename).strip():
        return None
    raw = str(filename).strip()
    if " [" in raw and raw.endswith("]"):
        raw = raw.rsplit(" [", 1)[0].strip()
    p = Path(raw)
    if p.is_file():
        return p
    cand = _get_input_dir() / raw
    return cand if cand.is_file() else None


def _pil_to_tensor(pil_img: Image.Image) -> torch.Tensor:
    rgb = pil_img.convert("RGB")
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    return torch.from_numpy(arr)[None, ...]


def _load_pil(path: Path) -> Image.Image:
    im = Image.open(path)
    im = ImageOps.exif_transpose(im)
    return im.convert("RGB")


def _build_contact_sheet(images: list[Image.Image], cols: int, rows: int) -> Image.Image:
    cell_w, cell_h = 416, 240
    sheet = Image.new("RGB", (cols * cell_w, rows * cell_h), (14, 22, 18))
    for idx, im in enumerate(images[: cols * rows]):
        r = idx // cols
        c = idx % cols
        fitted = ImageOps.fit(im, (cell_w, cell_h), method=Image.Resampling.LANCZOS)
        sheet.paste(fitted, (c * cell_w, r * cell_h))
    return sheet


class DirectorGateStoryboard:
    """
    Visual multi-frame Storyboard Grid node (1x1 up to 4x3 = 12 shots).
    Outputs Shot 01 as the primary LTX-2.0 opening frame, a compiled storyboard contact sheet,
    shot count, and a JSON manifest of all loaded angles for Director's Gate auto-prompting.
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "grid_layout": (
                    list(GRID_LAYOUTS.keys()),
                    {"default": "4x3 (12-Frame Storyboard)"},
                ),
                "slots_json": (
                    "STRING",
                    {"default": "[]", "multiline": False},
                ),
            }
        }

    RETURN_TYPES = ("IMAGE", "IMAGE", "INT", "STRING")
    RETURN_NAMES = ("image", "storyboard_sheet", "shot_count", "shot_manifest")
    FUNCTION = "execute"
    CATEGORY = "DirectorControls"

    @classmethod
    def IS_CHANGED(cls, grid_layout, slots_json):
        return f"{grid_layout}|{slots_json}"

    def execute(self, grid_layout, slots_json):
        cols, rows = GRID_LAYOUTS.get(grid_layout, (4, 3))
        max_slots = cols * rows

        try:
            raw_slots = json.loads(slots_json or "[]")
            if not isinstance(raw_slots, list):
                raw_slots = []
        except Exception:
            raw_slots = []

        loaded_images: list[Image.Image] = []
        manifest_entries: list[dict] = []

        for idx, fname in enumerate(raw_slots[:max_slots]):
            if not fname:
                continue
            resolved = _resolve_slot_path(str(fname))
            if resolved is not None:
                loaded_images.append(_load_pil(resolved))
                manifest_entries.append(
                    {
                        "shot": len(loaded_images),
                        "slot_index": idx + 1,
                        "file": str(fname),
                    }
                )

        if not loaded_images:
            raise ValueError(
                "DIRECTOR'S GATE STORYBOARD: Upload at least 1 image into Shot 01 of the Storyboard Grid before running."
            )

        primary_tensor = _pil_to_tensor(loaded_images[0])
        sheet_pil = _build_contact_sheet(loaded_images, cols, rows)
        sheet_tensor = _pil_to_tensor(sheet_pil)

        manifest = json.dumps(
            {
                "grid_layout": grid_layout,
                "cols": cols,
                "rows": rows,
                "shot_count": len(loaded_images),
                "shots": manifest_entries,
            }
        )
        return (primary_tensor, sheet_tensor, len(loaded_images), manifest)
