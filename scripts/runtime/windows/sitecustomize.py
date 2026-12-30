"""Limit native audio DLL lookup to this interpreter's managed runtime."""
import os
import sys
from pathlib import Path

_bin = Path(sys.executable).resolve().parents[1] / "bin"
_audio_libraries = os.add_dll_directory(str(_bin))
