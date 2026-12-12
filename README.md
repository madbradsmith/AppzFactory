# ComfyUI Director Gate (Auto-Duration for LTX-2.0)

Zero-bloat ComfyUI custom node that:
1. Reads your uploaded audio duration automatically and snaps it to LTX-2.0's `8n + 1` frame rule (`frame_count`, `duration_sec`, `end_time`, and `fps`).
2. Enforces a hard **Accept** lock (`accept_settings`) before touching the GPU so you never burn a take on stale settings.
3. Automatically flips the **Director's Controls** group from Yellow (Review) to Green (Locked In) when accepted.

## Install
Clone or unzip into `ComfyUI/custom_nodes/comfyui-director-gate/` and restart ComfyUI.
