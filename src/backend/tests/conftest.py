"""The code is imported as the `backend` package, as in production, so `src/` has to be on the path."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
