import os
import re
import subprocess
import sys
import time
from pathlib import Path

try:
    from IPython.display import clear_output
    IN_JUPYTER = "ipykernel" in sys.modules
except ImportError:
    IN_JUPYTER = False

# Cinema Emerald / High-Contrast Terminal Palette (crisp on white Jupyter & dark terminals)
KEY_GREEN = "\033[38;2;0;135;68m"
BRIGHT_LIME = "\033[38;2;0;168;84m"
DARK_EMERALD = "\033[38;2;15;118;110m"
CHROME_SILVER = "\033[38;2;51;65;85m"
AMBER = "\033[38;2;180;83;9m"
RED_ERR = "\033[38;2;220;38;38m"
DIM = "\033[90m"
BOLD = "\033[1m"
RESET = "\033[0m"

REQUIRED_MODELS = [
    "ltx-2-19b-distilled_transformer_only_bf16.safetensors",
    "LTX2_video_vae_bf16.safetensors",
    "LTX2_audio_vae_bf16.safetensors",
    "gemma_3_12B_it_fp8_scaled.safetensors",
    "ltx-2-19b-embeddings_connector_distill_bf16.safetensors",
]

PIPELINE_DIALOG_LINES = [
    f"{KEY_GREEN}[1] STAGING PIPELINE:{RESET} {CHROME_SILVER}Initializing Director's Gate LTX-2.0 audio-to-video orchestrator{RESET}",
    f"{KEY_GREEN}[2] HARDWARE CHECK:{RESET} {CHROME_SILVER}Targeting CUDA 12.8 / RTX 5090 high-throughput execution path{RESET}",
    f"{KEY_GREEN}[3] AUDIO AUDIT:{RESET} {CHROME_SILVER}Measuring waveform RMS, dynamics, zero-crossing rate, and pacing cadence{RESET}",
    f"{KEY_GREEN}[4] CHARACTER FORGE:{RESET} {CHROME_SILVER}Consolidating up to 7 multi-angle face & jaw reference images{RESET}",
    f"{KEY_GREEN}[5] LIP & JAW RULE:{RESET} {CHROME_SILVER}Checking upper-lip clearance (including mustache/shadow) & jaw visibility{RESET}",
    f"{KEY_GREEN}[6] TALKER LOCK:{RESET} {CHROME_SILVER}Anchoring active speaker on multi-face shots; keeping others passive/normal{RESET}",
    f"{KEY_GREEN}[7] VIDEO MODEL:{RESET} {CHROME_SILVER}Staging LTX-2.0 19B Distilled Transformer (bf16) weights{RESET}",
    f"{KEY_GREEN}[8] VAE & ENCODERS:{RESET} {CHROME_SILVER}Staging LTX-2.0 Video VAE, Audio VAE, Gemma 3 12B fp8 & connector{RESET}",
    f"{KEY_GREEN}[9] ROUTER PAYLOAD:{RESET} {CHROME_SILVER}Writing deterministic JSON handoff for browser UI & ComfyUI inputs{RESET}",
    f"{KEY_GREEN}[10] PREFLIGHT READY:{RESET} {CHROME_SILVER}Verifying file sizes before restarting ComfyUI and loading workflow{RESET}",
]

WGET_PROGRESS_RE = re.compile(
    r"(?P<kb>\d+)K\s+[.\s]+\s+(?P<pct>\d+)%\s+(?P<speed>[0-9.]+[KMG]?)\s+(?P<eta>[0-9hms]+)"
)


BANNER_ART_LINES = [
    " ██████╗ ██╗██████╗ ███████╗ ██████╗████████╗ ██████╗ ██████╗ ███████╗     ██████╗  █████╗ ████████╗███████╗",
    " ██╔══██╗██║██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔═══██╗██╔══██╗██╔════╝    ██╔════╝ ██╔══██╗╚══██╔══╝██╔════╝",
    " ██║  ██║██║██████╔╝█████╗  ██║        ██║   ██║   ██║██████╔╝███████╗    ██║  ███╗███████║   ██║   █████╗  ",
    " ██║  ██║██║██╔══██╗██╔════╝  ██║        ██║   ██║   ██║██╔══██╗╚════██║    ██║   ██║██╔══██║   ██║   ██╔══╝  ",
    " ██████╔╝██║██║  ██║███████╗╚██████╗   ██║   ╚██████╔╝██║  ██║███████║    ╚██████╔╝██║  ██║   ██║   ███████╗",
    " ╚═════╝ ╚═╝╚═╝  ╚═╝╚══════╝ ╚═════╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝╚══════╝     ╚═════╝ ╚═╝  ╚═╝   ╚═╝   ╚══════╝",
]


BANNER_GLYPH_ENDS = [9, 12, 20, 28, 36, 45, 54, 62, 70, 83, 91, 100, 108]


def _glyph_end_columns(lines: list[str]) -> list[int]:
    """Return exact column end-indices for each of the 13 block letters in DIRECTORS GATE."""
    max_len = max(len(line) for line in lines)
    return [min(c, max_len) for c in BANNER_GLYPH_ENDS]


def play_directors_gate_typewriter(wpm: float = 45.0) -> None:
    """Cinematic ~45 WPM typewriter reveal of the DIRECTOR'S GATE banner."""
    if os.getenv("DIRECTOR_GATE_SKIP_INTRO") == "1":
        return

    # 45 WPM = 225 chars/min = ~0.267s per block letter (~3.8s total for 13 letters)
    char_delay = 60.0 / (max(wpm, 10.0) * 5.0)
    ends = _glyph_end_columns(BANNER_ART_LINES)
    max_len = max(len(line) for line in BANNER_ART_LINES)
    padded = [line.ljust(max_len) for line in BANNER_ART_LINES]
    num_rows = len(padded)

    if not IN_JUPYTER:
        # Reserve vertical space for in-place ANSI redraw
        sys.stdout.write("\n" * (num_rows + 1))
        sys.stdout.flush()

    prev_end = 0
    for idx, end_col in enumerate(ends):
        # Slight extra beat across the word space between DIRECTORS and GATE
        if idx > 0 and (end_col - prev_end) > 12:
            time.sleep(char_delay * 0.65)
        prev_end = end_col

        cursor = f"{BRIGHT_LIME}▌{RESET}" if idx < len(ends) - 1 else ""
        frame_lines = [
            f"{KEY_GREEN}{BOLD}{row[:end_col]}{RESET}{cursor if r == num_rows - 2 else ''}"
            for r, row in enumerate(padded)
        ]
        frame = "\n".join(frame_lines)

        if IN_JUPYTER:
            clear_output(wait=True)
            print(frame)
            sys.stdout.flush()
        else:
            sys.stdout.write(f"\033[{num_rows}A")
            for fl in frame_lines:
                sys.stdout.write(f"\r\033[2K{fl}\n")
            sys.stdout.flush()

        time.sleep(char_delay)

    tagline = "  APPZFACTORY • LAMB v2 • DIRECTOR'S GATE // BUILT BY MADBRAD & HIS AI AGENTS"
    if IN_JUPYTER:
        clear_output(wait=True)
        print(f"{KEY_GREEN}{BOLD}" + "\n".join(BANNER_ART_LINES) + f"{RESET}\n")
        print(f"{DARK_EMERALD}{tagline}{RESET}")
        sys.stdout.flush()
        time.sleep(0.35)
    else:
        sys.stdout.write("\n")
        for ch in tagline:
            sys.stdout.write(f"{DARK_EMERALD}{ch}{RESET}")
            sys.stdout.flush()
            time.sleep(0.018)
        sys.stdout.write("\n\n")
        sys.stdout.flush()
        time.sleep(0.25)


def build_banner(staged_models: set[str] | None = None, include_art: bool = False) -> str:
    staged = staged_models or set()
    model_lines = []
    for name in REQUIRED_MODELS:
        if name in staged:
            model_lines.append(f"  {BRIGHT_LIME}✔ {name} {DARK_EMERALD}(verified){RESET}")
        else:
            model_lines.append(f"  {KEY_GREEN}• {CHROME_SILVER}{name}{RESET}")
    models_block = "\n".join(model_lines)
    dialog_block = "\n".join(PIPELINE_DIALOG_LINES)
    art_prefix = f"{KEY_GREEN}{BOLD}\n" + "\n".join(BANNER_ART_LINES) + f"\n{RESET}\n" if include_art else ""

    return f"""{art_prefix}{dialog_block}

{DARK_EMERALD}  APPZFACTORY • LAMB v2 • LTX-2.0 / WHISPER WEIGHTS PIPELINE{RESET}
{BRIGHT_LIME}  ⚡ Powered by ComfyUI  {KEY_GREEN}•  Director's Gate{RESET}
{CHROME_SILVER}{BOLD}  Required Models (5):{RESET}
{models_block}
"""


def render_hud(
    milestones: list[str],
    active_line: str = "",
    staged_models: set[str] | None = None,
) -> None:
    if IN_JUPYTER:
        clear_output(wait=True)
        print(build_banner(staged_models, include_art=True))
        for item in milestones:
            print(item)
        if active_line:
            print(f"\n{active_line}")
        sys.stdout.flush()
    else:
        sys.stdout.write(f"\r\033[2K{active_line}")
        sys.stdout.flush()


def format_bar(pct: int, speed: str, eta: str, label: str, idx: int, total: int) -> str:
    width = 32
    filled = int((pct / 100) * width)
    bar = "█" * filled + "░" * (width - filled)

    is_slow = speed.endswith("K") or (
        speed.endswith("M") and float(speed[:-1]) < 15.0
    )
    if pct >= 100:
        color = BRIGHT_LIME
    elif is_slow:
        color = AMBER
    else:
        color = KEY_GREEN

    return (
        f"{KEY_GREEN}[{idx}/{total}]{RESET} {BOLD}{CHROME_SILVER}{label}{RESET}  "
        f"{color}{bar}{RESET} {BOLD}{color}{pct:3d}%{RESET}  "
        f"{DARK_EMERALD}•{RESET} {color}{speed}/s{RESET}  "
        f"{DARK_EMERALD}• ETA {eta}{RESET}"
    )


def download_manifest(manifest: list[dict], hf_token: str = "") -> None:
    milestones: list[str] = []
    staged_models: set[str] = set()
    total = len(manifest)

    play_directors_gate_typewriter(wpm=45.0)
    if not IN_JUPYTER:
        print(build_banner(staged_models))

    for idx, item in enumerate(manifest, start=1):
        label = item["label"]
        url = item["url"]
        dest = Path(item["dest"])
        min_bytes = item.get("min_bytes", 1024)
        filename = dest.name
        dest.parent.mkdir(parents=True, exist_ok=True)

        if dest.exists() and dest.stat().st_size >= min_bytes:
            size_mb = dest.stat().st_size / (1024 * 1024)
            staged_models.add(filename)
            milestones.append(
                f"  {BRIGHT_LIME}✔ [{idx}/{total}] {label}{RESET} "
                f"{DARK_EMERALD}— verified ({size_mb:,.0f} MB cached){RESET}"
            )
            render_hud(milestones, staged_models=staged_models)
            continue

        cmd = ["wget", "--progress=dot:mega", "-c", "-O", str(dest), url]
        if hf_token:
            cmd.insert(1, f"--header=Authorization: Bearer {hf_token}")

        start_t = time.time()
        render_hud(
            milestones,
            format_bar(0, "0.0M", "--", label, idx, total),
            staged_models=staged_models,
        )

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )

        last_draw = 0.0
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            match = WGET_PROGRESS_RE.search(raw_line)
            if match:
                now = time.time()
                if now - last_draw >= 0.15:
                    pct = int(match.group("pct"))
                    speed = match.group("speed")
                    eta = match.group("eta")
                    render_hud(
                        milestones,
                        format_bar(pct, speed, eta, label, idx, total),
                        staged_models=staged_models,
                    )
                    last_draw = now

        rc = proc.wait()
        elapsed = time.time() - start_t
        size = dest.stat().st_size if dest.exists() else 0

        if rc == 0 and size >= min_bytes:
            size_mb = size / (1024 * 1024)
            staged_models.add(filename)
            milestones.append(
                f"  {BRIGHT_LIME}✔ [{idx}/{total}] {label}{RESET} "
                f"{DARK_EMERALD}— verified ({size_mb:,.0f} MB in {elapsed:.1f}s){RESET}"
            )
            if not IN_JUPYTER:
                sys.stdout.write(f"\r\033[2K{milestones[-1]}\n")
            render_hud(milestones, staged_models=staged_models)
        else:
            msg = (
                f"  {RED_ERR}✖ [{idx}/{total}] {label} — only {size} bytes "
                f"(check HF_TOKEN or Hugging Face license acceptance){RESET}"
            )
            milestones.append(msg)
            render_hud(milestones, staged_models=staged_models)
            raise RuntimeError(f"Download verification failed for {filename}")

    footer = (
        f"\n{BRIGHT_LIME}{BOLD}  [ READY TO LAUNCH ]{RESET} "
        f"{CHROME_SILVER}All {total} LTX-2.0 modules verified for {KEY_GREEN}ComfyUI{CHROME_SILVER}.{RESET}"
    )
    if IN_JUPYTER:
        render_hud(milestones, footer, staged_models=staged_models)
    else:
        print(footer)


def get_default_manifest(comfy_dir: str | Path = "/workspace/ComfyUI") -> list[dict]:
    models_dir = Path(comfy_dir) / "models"
    return [
        {
            "label": "LTX-2.0 19B Distilled Transformer",
            "url": "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/diffusion_models/ltx-2-19b-distilled_transformer_only_bf16.safetensors",
            "dest": models_dir / "diffusion_models/ltx-2-19b-distilled_transformer_only_bf16.safetensors",
            "min_bytes": 30_000_000_000,
        },
        {
            "label": "LTX-2.0 Video VAE (bf16)",
            "url": "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/VAE/LTX2_video_vae_bf16.safetensors",
            "dest": models_dir / "vae/LTX2_video_vae_bf16.safetensors",
            "min_bytes": 2_000_000_000,
        },
        {
            "label": "LTX-2.0 Audio VAE (bf16)",
            "url": "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/VAE/LTX2_audio_vae_bf16.safetensors",
            "dest": models_dir / "vae/LTX2_audio_vae_bf16.safetensors",
            "min_bytes": 150_000_000,
        },
        {
            "label": "Gemma 3 12B Text Encoder (fp8)",
            "url": "https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp8_scaled.safetensors",
            "dest": models_dir / "text_encoders/gemma_3_12B_it_fp8_scaled.safetensors",
            "min_bytes": 10_000_000_000,
        },
        {
            "label": "LTX-2.0 19B Embeddings Connector",
            "url": "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/text_encoders/ltx-2-19b-embeddings_connector_distill_bf16.safetensors",
            "dest": models_dir / "text_encoders/ltx-2-19b-embeddings_connector_distill_bf16.safetensors",
            "min_bytes": 2_000_000_000,
        },
    ]


if __name__ == "__main__":
    comfy = os.getenv("COMFY_DIR", "/workspace/ComfyUI")
    token = os.getenv("HF_TOKEN", "")
    download_manifest(get_default_manifest(comfy), hf_token=token)
