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
    "ltx-2-19b-distilled_transformer_only_bf16.safetensors",
    "LTX2_video_vae_bf16.safetensors",
    "LTX2_audio_vae_bf16.safetensors",
    "gemma_3_12B_it_fp8_scaled.safetensors",
    "ltx-2-19b-embeddings_connector_distill_bf16.safetensors",
]

WGET_PROGRESS_RE = re.compile(
    r"(?P<kb>\d+)K\s+[.\s]+\s+(?P<pct>\d+)%\s+(?P<speed>[0-9.]+[KMG]?)\s+(?P<eta>[0-9hms]+)"
)


def build_banner(staged_models: set[str] | None = None) -> str:
    staged = staged_models or set()
    model_lines = []
    for name in REQUIRED_MODELS:
        if name in staged:
            model_lines.append(f"  {GREEN}✔ {name} {DIM}(verified){RESET}")
        else:
            model_lines.append(f"  {DIM}• {CYAN}{name}{RESET}")
    models_block = "\n".join(model_lines)

    return f"""{CYAN}{BOLD}
 ██████╗ ██╗██████╗ ███████╗ ██████╗████████╗ ██████╗ ██████╗ ███████╗     ██████╗  █████╗ ████████╗███████╗
 ██╔══██╗██║██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔═══██╗██╔══██╗██╔════╝    ██╔════╝ ██╔══██╗╚══██╔══╝██╔════╝
 ██║  ██║██║██████╔╝█████╗  ██║        ██║   ██║   ██║██████╔╝███████╗    ██║  ███╗███████║   ██║   █████╗  
 ██║  ██║██║██╔══██╗██╔════╝  ██║        ██║   ██║   ██║██╔══██╗╚════██║    ██║   ██║██╔══██║   ██║   ██╔══╝  
 ██████╔╝██║██║  ██║███████╗╚██████╗   ██║   ╚██████╔╝██║  ██║███████║    ╚██████╔╝██║  ██║   ██║   ███████╗
 ╚═════╝ ╚═╝╚═╝  ╚═╝╚══════╝ ╚═════╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝╚══════╝     ╚═════╝ ╚═╝  ╚═╝   ╚═╝   ╚══════╝
{RESET}{DIM}  APPZFACTORY • SHORTZFACTORY • LTX-2.0 / WHISPER WEIGHTS PIPELINE{RESET}
{MAGENTA}  ⚡ Powered by ComfyUI  {DIM}•  Director's Gate{RESET}
{WHITE}  Required Models (5):{RESET}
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
        min_bytes = item.get("min_bytes", 1024)
        filename = dest.name
        dest.parent.mkdir(parents=True, exist_ok=True)

        if dest.exists() and dest.stat().st_size >= min_bytes:
            size_mb = dest.stat().st_size / (1024 * 1024)
            staged_models.add(filename)
            milestones.append(
                f"  {GREEN}✔ [{idx}/{total}] {label}{RESET} "
                f"{DIM}— verified ({size_mb:,.0f} MB cached){RESET}"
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
                f"  {GREEN}✔ [{idx}/{total}] {label}{RESET} "
                f"{DIM}— verified ({size_mb:,.0f} MB in {elapsed:.1f}s){RESET}"
            )
            if not IN_JUPYTER:
                sys.stdout.write(f"\r\033[2K{milestones[-1]}\n")
            render_hud(milestones, staged_models=staged_models)
        else:
            msg = (
                f"  \033[91m✖ [{idx}/{total}] {label} — only {size} bytes "
                f"(check HF_TOKEN or Hugging Face license acceptance){RESET}"
            )
            milestones.append(msg)
            render_hud(milestones, staged_models=staged_models)
            raise RuntimeError(f"Download verification failed for {filename}")

    footer = (
        f"\n{GREEN}{BOLD}  [ READY TO LAUNCH ]{RESET} "
        f"{WHITE}All {total} LTX-2.0 modules verified for {MAGENTA}ComfyUI{WHITE}.{RESET}"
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
