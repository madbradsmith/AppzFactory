from .director_gate import DirectorGateAutoDuration

NODE_CLASS_MAPPINGS = {
    "DirectorGateAutoDuration": DirectorGateAutoDuration,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "DirectorGateAutoDuration": "Director Gate (Auto-Duration)",
}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
