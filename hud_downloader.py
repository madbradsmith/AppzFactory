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

# ANSI Color Palette
CYAN = "\033[96m"
GREEN = "\033[92m"
AMBER = "\033[93m"
MAGENTA = "\033[95m"
WHITE = "\033[97m"
DIM = "\033[90m"
BOLD = "\033[1m"
RESET = "\033[0m"

REQUIRED_MODELS = [
    "ltx_transformer_only_bf16.safetensors",
    "ltx_video_vae_bf16.safetensors",
    "ltx_audio_vae_bf16.safetensors",
]

WGET_PROGRESS_RE = re.compile(
    r"(?P<kb>\d+)K\s+[.\s]+\s+(?P<pct>\d+)%\s+(?P<speed>[0-9.]+[KMG]?)\s+(?P<eta>[0-9hms]+)"
)


def build_banner(staged_models: set[str] | None = None) -> str:
    staged = staged_models or set()
    model_lines = []
    for name in REQUIRED_MODELS:
        if name in staged:
            model_lines.append(f"  {GREEN}✔ {name} {DIM}(staged){RESET}")
        else:
            model_lines.append(f"  {DIM}• {CYAN}{name}{RESET}")
    models_block = "\n".join(model_lines)

    return f"""{CYAN}{BOLD}
 ██████╗ ██╗██████╗ ███████╗ ██████╗████████╗ ██████╗ ██████╗ ███████╗     ██████╗  █████╗ ████████╗███████╗
 ██╔══██╗██║██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔═══██╗██╔══██╗██╔════╝    ██╔════╝ ██╔══██╗╚══██╔══╝██╔════╝
 ██║  ██║██║██████╔╝█████╗  ██║        ██║   ██║   ██║██████╔╝███████╗    ██║  ███╗███████║   ██║   █████╗  
 ██║  ██║██║██╔══██╗██╔══╝  ██║        ██║   ██║   ██║██╔══██╗╚════██║    ██║   ██║██╔══██║   ██║   ██╔══╝  
 ██████╔╝██║██║  ██║███████╗╚██████╗   ██║   ╚██████╔╝██║  ██║███████║    ╚██████╔╝██║  ██║   ██║   ███████╗
 ╚═════╝ ╚═╝╚═╝  ╚═╝╚══════╝ ╚═════╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝╚══════╝     ╚═════╝ ╚═╝  ╚═╝   ╚═╝   ╚══════╝
{RESET}{DIM}  APPZFACTORY • SHORTZFACTORY • LTX-2.0 / WHISPER WEIGHTS PIPELINE{RESET}
{MAGENTA}  ⚡ Powered by ComfyUI  {DIM}•  Director's Gate{RESET}
{WHITE}  Required Models:{RESET}
{models_block}
"""


def render_hud(
    milestones: list[str],
    active_line: str = "",
    staged_models: set[str] | None = None,
) -> None:
    if IN_JUPYTER:
        clear_output(wait=True)
        print(build_banner(staged_models))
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
        color = GREEN
    elif is_slow:
        color = AMBER
    else:
        color = CYAN

    return (
        f"{MAGENTA}[{idx}/{total}]{RESET} {BOLD}{WHITE}{label}{RESET}  "
        f"{color}{bar}{RESET} {BOLD}{pct:3d}%{RESET}  "
        f"{DIM}•{RESET} {color}{speed}/s{RESET}  "
        f"{DIM}• ETA {eta}{RESET}"
    )


def download_manifest(manifest: list[dict], hf_token: str = "") -> None:
    milestones: list[str] = []
    staged_models: set[str] = set()
    total = len(manifest)

    if not IN_JUPYTER:
        print(build_banner(staged_models))

    for idx, item in enumerate(manifest, start=1):
        label = item["label"]
        url = item["url"]
        dest = Path(item["dest"])
        filename = dest.name
        dest.parent.mkdir(parents=True, exist_ok=True)

        if dest.exists() and dest.stat().st_size > 1024:
            size_gb = dest.stat().st_size / (1024 ** 3)
            staged_models.add(filename)
            milestones.append(
                f"  {GREEN}✔ [{idx}/{total}] {label}{RESET} "
                f"{DIM}— cached ({size_gb:.2f} GB){RESET}"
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

        if rc == 0 and dest.exists():
            size_gb = dest.stat().st_size / (1024 ** 3)
            staged_models.add(filename)
            milestones.append(
                f"  {GREEN}✔ [{idx}/{total}] {label}{RESET} "
                f"{DIM}— locked ({size_gb:.2f} GB in {elapsed:.1f}s){RESET}"
            )
            if not IN_JUPYTER:
                sys.stdout.write(f"\r\033[2K{milestones[-1]}\n")
            render_hud(milestones, staged_models=staged_models)
        else:
            milestones.append(
                f"  \033[91m✖ [{idx}/{total}] {label} — failed (exit {rc}){RESET}"
            )
            render_hud(milestones, staged_models=staged_models)
            raise RuntimeError(f"Download failed for {label}")

    footer = (
        f"\n{GREEN}{BOLD}  [ READY TO LAUNCH ]{RESET} "
        f"{WHITE}All {total} modules staged for {MAGENTA}ComfyUI{WHITE}.{RESET}"
    )
    if IN_JUPYTER:
        render_hud(milestones, footer, staged_models=staged_models)
    else:
        print(footer)


if __name__ == "__main__":
    WEIGHTS = [
        {
            "label": "LTX-2.0 Transformer (bf16)",
            "url": "https://example.com/ltx_transformer_only_bf16.safetensors",
            "dest": "/workspace/ComfyUI/models/diffusion_models/ltx_transformer_only_bf16.safetensors",
        },
        {
            "label": "LTX-2.0 Video VAE (bf16)",
            "url": "https://example.com/ltx_video_vae_bf16.safetensors",
            "dest": "/workspace/ComfyUI/models/vae/ltx_video_vae_bf16.safetensors",
        },
        {
            "label": "LTX-2.0 Audio VAE (bf16)",
            "url": "https://example.com/ltx_audio_vae_bf16.safetensors",
            "dest": "/workspace/ComfyUI/models/vae/ltx_audio_vae_bf16.safetensors",
        },
    ]
    # download_manifest(WEIGHTS, hf_token=os.getenv("HF_TOKEN", ""))
