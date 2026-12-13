from .director_gate import DirectorGateAutoDuration
from .storyboard_node import DirectorGateStoryboard

NODE_CLASS_MAPPINGS = {
    "DirectorGateAutoDuration": DirectorGateAutoDuration,
    "DirectorGateStoryboard": DirectorGateStoryboard,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "DirectorGateAutoDuration": "Director Gate (Auto-Duration)",
    "DirectorGateStoryboard": "Director's Gate Storyboard Grid",
}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
