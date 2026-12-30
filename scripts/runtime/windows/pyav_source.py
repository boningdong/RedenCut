"""Resolve exactly the Windows source distribution from the verified speech lock."""
import json
import re
import sys
import tomllib
from pathlib import Path


def source(worker):
    project = tomllib.loads((worker / "pyproject.toml").read_text(encoding="utf8"))
    lock = tomllib.loads((worker / "uv.lock").read_text(encoding="utf8"))
    pattern = re.compile(r"av==(\d+\.\d+\.\d+); sys_platform == 'win32'")
    version, = [m[1] for dep in project["project"]["dependencies"] if (m := pattern.fullmatch(dep))]
    archive = f"av-{version}.tar.gz"
    package, = [p for p in lock["package"] if p["name"] == "av" and p["version"] == version]
    dist = package["sdist"]
    digest = dist["hash"].removeprefix("sha256:")
    if (not re.fullmatch(r"https://files\.pythonhosted\.org/packages/[a-f0-9/]+/" + re.escape(archive), dist["url"])
            or dist["hash"] != f"sha256:{digest}" or not re.fullmatch("[a-f0-9]{64}", digest)):
        raise ValueError("Invalid PyAV source")
    return dict(version=version, archive=archive, url=dist["url"], sha256=digest)


if __name__ == "__main__":
    print(json.dumps(source(Path(sys.argv[1]))))
