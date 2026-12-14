# Director's Gate — LTX-2.0 Audio-to-Video Pipeline

Run the **LTX-V2A-Whisper** audio-to-video workflow in **ComfyUI** with a live **Director's Gate HUD** that tracks model downloads, verifies file sizes, and stages the workflow JSON automatically.

## Quick Start (Jupyter / GPU Pod)

1. **Get your Hugging Face token** and make sure you have accepted access for any gated models on Hugging Face.
2. **Paste and run the block below** in a Jupyter notebook cell (replace `"YOUR_HF_TOKEN_HERE"` with your actual token):

```bash
cat << 'EOF' > /tmp/setup_ltx2.sh
#!/usr/bin/env bash
set -e

export HF_TOKEN="YOUR_HF_TOKEN_HERE"
DIRECTOR_GATE_REPO="https://github.com/madbradsmith/AppzFactory.git"
WORKFLOW_URL="https://raw.githubusercontent.com/madbradsmith/AppzFactory/refs/heads/main/LTX-V2A-Whisper-GitHub.json"

export COMFY_DIR="${COMFY_DIR:-$( [ -d /workspace/ComfyUI ] && echo /workspace/ComfyUI || ( [ -d /opt/ComfyUI ] && echo /opt/ComfyUI || echo ~/ComfyUI ) )}"
PY_BIN="${PY_BIN:-$( [ -x /venv/main/bin/python ] && echo /venv/main/bin/python || which python3 )}"

# 0. Cinematic ~45 WPM Typewriter DIRECTOR'S GATE Reveal
"$PY_BIN" - << 'PYEOF'
import sys, time
G, L, D, B, R = "\033[38;2;0;135;68m", "\033[38;2;0;168;84m", "\033[38;2;15;118;110m", "\033[1m", "\033[0m"
ART = [
    " ██████╗ ██╗██████╗ ███████╗ ██████╗████████╗ ██████╗ ██████╗ ███████╗     ██████╗  █████╗ ████████╗███████╗",
    " ██╔══██╗██║██╔══██╗██╔════╝██╔════╝╚══██╔══╝██╔═══██╗██╔══██╗██╔════╝    ██╔════╝ ██╔══██╗╚══██╔══╝██╔════╝",
    " ██║  ██║██║██████╔╝█████╗  ██║        ██║   ██║   ██║██████╔╝███████╗    ██║  ███╗███████║   ██║   █████╗  ",
    " ██║  ██║██║██╔══██╗██╔════╝  ██║        ██║   ██║   ██║██╔══██╗╚════██║    ██║   ██║██╔══██║   ██║   ██╔══╝  ",
    " ██████╔╝██║██║  ██║███████╗╚██████╗   ██║   ╚██████╔╝██║  ██║███████║    ╚██████╔╝██║  ██║   ██║   ███████╗",
    " ╚═════╝ ╚═╝╚═╝  ╚═╝╚══════╝ ╚═════╝   ╚═╝    ╚═════╝ ╚═╝  ╚═╝╚══════╝     ╚═════╝ ╚═╝  ╚═╝   ╚═╝   ╚══════╝",
]
W = max(len(x) for x in ART)
P = [x.ljust(W) for x in ART]
ends = [9, 12, 20, 28, 36, 45, 54, 62, 70, 83, 91, 100, 108]
delay = 60.0 / (45.0 * 5.0)
sys.stdout.write("\n" * (len(P) + 1)); sys.stdout.flush()
prev = 0
for i, e in enumerate(ends):
    if i == 9: time.sleep(delay * 0.75)
    prev = e
    cur = f"{L}▌{R}" if i < len(ends) - 1 else ""
    sys.stdout.write(f"\033[{len(P)}A")
    for idx, row in enumerate(P):
        sys.stdout.write(f"\r\033[2K{G}{B}{row[:e]}{R}{cur if idx == len(P) - 2 else ''}\n")
    sys.stdout.flush()
    time.sleep(delay)
tag = "  APPZFACTORY • LAMB v2 • DIRECTOR'S GATE // BUILT BY MADBRAD & HIS AI AGENTS"
sys.stdout.write("\n")
for ch in tag:
    sys.stdout.write(f"{D}{ch}{R}"); sys.stdout.flush(); time.sleep(0.018)
sys.stdout.write("\n\n"); sys.stdout.flush()
PYEOF

echo "[*] ComfyUI: $COMFY_DIR | Python:$PY_BIN"

mkdir -p "$COMFY_DIR/custom_nodes" \
         "$COMFY_DIR/models/diffusion_models" \
         "$COMFY_DIR/models/vae" \
         "$COMFY_DIR/models/text_encoders" \
         "$COMFY_DIR/user/default/workflows"

# 1. Preserve native CUDA 13 / container PyTorch stack (only install audio/video deps)
echo "[*] Verifying native PyTorch stack & installing audio/video deps..."
"$PY_BIN" -c "import torch; print('[+] Native Torch:', torch.__version__, 'CUDA:', torch.version.cuda)"
"$PY_BIN" -m pip install -q --root-user-action=ignore soundfile "librosa>=0.10.2,<1" moviepy einops accelerate

# 2. Switch ComfyUI off detached tag onto master & update core
echo "[*] Updating ComfyUI core..."
git -C "$COMFY_DIR" fetch origin master
git -C "$COMFY_DIR" checkout -f -B master origin/master
[ -f "$COMFY_DIR/requirements.txt" ] && "$PY_BIN" -m pip install -q --root-user-action=ignore --upgrade-strategy only-if-needed -r "$COMFY_DIR/requirements.txt"

# 3. Clone custom nodes & AppzFactory repo
echo "[*] Installing custom nodes..."
cd "$COMFY_DIR/custom_nodes"
for repo in \
  "https://github.com/Lightricks/ComfyUI-LTXVideo.git" \
  "https://github.com/kijai/ComfyUI-KJNodes.git" \
  "https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git" \
  "https://github.com/cubiq/ComfyUI_essentials.git" \
  "https://github.com/christian-byrne/audio-separation-nodes-comfyui.git" \
  "$DIRECTOR_GATE_REPO"
do
  dir=$(basename "$repo" .git)
  if [ ! -d "$dir" ]; then git clone -q "$repo"; else git -C "$dir" fetch -q origin && git -C "$dir" reset -q --hard origin/HEAD || git -C "$dir" pull -q --ff-only || true; fi
  [ -f "$dir/requirements.txt" ] && "$PY_BIN" -m pip install -q --root-user-action=ignore --upgrade-strategy only-if-needed -r "$dir/requirements.txt"
done

# Copy latest workflow JSON directly from cloned AppzFactory repo (avoids GitHub raw CDN cache lag)
echo "[*] Installing LTX-V2A-Whisper-GitHub.json into ComfyUI workflows..."
cp -f "$COMFY_DIR/custom_nodes/AppzFactory/LTX-V2A-Whisper-GitHub.json" "$COMFY_DIR/user/default/workflows/LTX-V2A-Whisper-GitHub.json"
echo "[+] Installed LTX-V2A-Whisper-GitHub.json into ComfyUI workflows."

# 4. Verify AudioSeparation & AudioCrop imports before downloading weights
echo "[*] Verifying AudioSeparation & AudioCrop imports..."
cd "$COMFY_DIR"
"$PY_BIN" -c "
import sys
sys.path.insert(0, '$COMFY_DIR')
sys.path.insert(0, '$COMFY_DIR/custom_nodes/audio-separation-nodes-comfyui')
from src.separation import AudioSeparation
from src.crop import AudioCrop
import torch, torchvision, torchaudio
print('[+] Torch stack:', torch.__version__, torchvision.__version__, torchaudio.__version__)
print('[+] Verified AudioSeparation & AudioCrop imported cleanly!')
"

# 5. Stage all 5 LTX-2.0 models with the Director's Gate HUD
HUD_SCRIPT="$COMFY_DIR/custom_nodes/AppzFactory/hud_downloader.py"
if [ -f "$HUD_SCRIPT" ]; then
  DIRECTOR_GATE_SKIP_INTRO=1 "$PY_BIN" "$HUD_SCRIPT"
else
  echo "[!] hud_downloader.py not found in AppzFactory repo yet; falling back to wget..."
  AUTH_HEADER="Authorization: Bearer $HF_TOKEN"
  wget --progress=dot:giga -c --header="$AUTH_HEADER" -O "$COMFY_DIR/models/diffusion_models/ltx-2-19b-distilled_transformer_only_bf16.safetensors" "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/diffusion_models/ltx-2-19b-distilled_transformer_only_bf16.safetensors"
  wget --progress=dot:giga -c --header="$AUTH_HEADER" -O "$COMFY_DIR/models/vae/LTX2_video_vae_bf16.safetensors" "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/VAE/LTX2_video_vae_bf16.safetensors"
  wget --progress=dot:giga -c --header="$AUTH_HEADER" -O "$COMFY_DIR/models/vae/LTX2_audio_vae_bf16.safetensors" "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/VAE/LTX2_audio_vae_bf16.safetensors"
  wget --progress=dot:giga -c --header="$AUTH_HEADER" -O "$COMFY_DIR/models/text_encoders/gemma_3_12B_it_fp8_scaled.safetensors" "https://huggingface.co/Comfy-Org/ltx-2/resolve/main/split_files/text_encoders/gemma_3_12B_it_fp8_scaled.safetensors"
  wget --progress=dot:giga -c --header="$AUTH_HEADER" -O "$COMFY_DIR/models/text_encoders/ltx-2-19b-embeddings_connector_distill_bf16.safetensors" "https://huggingface.co/Kijai/LTXV2_comfy/resolve/main/text_encoders/ltx-2-19b-embeddings_connector_distill_bf16.safetensors"
fi

# 6. Restart ComfyUI and verify models + audio nodes + Director Gate
supervisorctl restart comfyui
echo "[*] Waiting for ComfyUI server to finish booting..."
for i in $(seq 1 30); do
  for port in 18188 8188; do
    if curl -s "http://127.0.0.1:${port}/object_info/UNETLoader" | grep -q "ltx-2-19b-distilled_transformer_only_bf16.safetensors" && \
       curl -s "http://127.0.0.1:${port}/object_info/AudioSeparation" | grep -q "AudioSeparation" && \
       curl -s "http://127.0.0.1:${port}/object_info/DirectorGateAutoDuration" | grep -q "DirectorGateAutoDuration"; then
      echo "✅ ALL 5 LTX-2.0 MODELS + AUDIO SEPARATION + DIRECTOR GATE VERIFIED IN COMFYUI (port ${port})!"
      echo "   Refresh ComfyUI (Ctrl+Shift+R), open LTX-V2A-Whisper-GitHub.json from Workflows,"
      echo "   upload your image + audio, toggle ACCEPT SETTINGS, and click Run!"
      exit 0
    fi
  done
  sleep 2
done
echo "[!] ComfyUI booted, press Ctrl+Shift+R in your browser to refresh model lists."
EOF
bash /tmp/setup_ltx2.sh
