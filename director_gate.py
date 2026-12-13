import math


class DirectorGateAutoDuration:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "audio": ("AUDIO",),
                "fps": ("FLOAT", {"default": 24.0, "min": 8.0, "max": 60.0, "step": 1.0}),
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

    RETURN_TYPES = ("AUDIO", "STRING", "FLOAT", "INT", "FLOAT")
    RETURN_NAMES = ("audio", "end_time", "duration_sec", "frame_count", "fps")
    FUNCTION = "execute"
    CATEGORY = "DirectorControls"

    def execute(self, audio, fps, accept_settings):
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

        return (audio, end_time, duration_sec, frame_count, float(fps))
