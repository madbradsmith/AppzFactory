from .director_gate import DirectorGateAutoDuration
from .storyboard_node import DirectorGateStoryboard
from .director_deck_node import LAMBDirectorDeck
from .dailies_wall_node import LAMBDailiesWall
from . import vast_bridge  # noqa: F401 (registers /lamb/gpu/* routes)
from . import resolve_exporter  # noqa: F401 (registers /lamb/resolve/export route)
from . import evolum_frontdoor  # noqa: F401 (registers /evolum/* routes)

NODE_CLASS_MAPPINGS = {
    "DirectorGateAutoDuration": DirectorGateAutoDuration,
    "DirectorGateStoryboard": DirectorGateStoryboard,
    "LAMBDirectorDeck": LAMBDirectorDeck,
    "LAMBDailiesWall": LAMBDailiesWall,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "DirectorGateAutoDuration": "Director Gate (Auto-Duration)",
    "DirectorGateStoryboard": "Director's Gate Storyboard Grid",
    "LAMBDirectorDeck": "LAMB Director's Deck (Level 1 — 12-Shot Console)",
    "LAMBDailiesWall": "LAMB Dailies Output Wall (Level 1 — Live Monitor)",
}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
