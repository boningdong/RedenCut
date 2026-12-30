import tempfile
import unittest
from pathlib import Path

from pyav_source import source


class SourceTests(unittest.TestCase):
    def test_only_exact_windows_sdist(self):
        worker = Path(__file__).resolve().parents[3] / "speech-worker"
        pin = source(worker)
        self.assertEqual(pin["version"], "15.1.0")
        lock = (worker / "uv.lock").read_text(encoding="utf8")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "pyproject.toml").write_bytes((worker / "pyproject.toml").read_bytes())
            for old, new in [(pin["sha256"], "invalid"), (pin["version"], "99.0.0"),
                             (pin["url"], "http://example.org/av.tar.gz")]:
                with self.subTest(old=old):
                    (root / "uv.lock").write_text(lock.replace(old, new), encoding="utf8")
                    with self.assertRaises(ValueError):
                        source(root)


if __name__ == "__main__":
    unittest.main()
