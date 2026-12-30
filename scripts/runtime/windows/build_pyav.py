"""Build the locked sdist's generated C with the audio component's LLVM-MinGW."""
import base64
import hashlib
import json
import subprocess
import sys
import sysconfig
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zipfile import ZipFile, ZipInfo


def compile_modules(source, sdk, clang):
    generated = source / "src"
    helper = Path("av/filter/loudnorm_impl.c")
    modules = sorted(p.relative_to(generated) for p in generated.rglob("*.c"))
    modules.remove(helper)
    if len(modules) != 48:
        raise ValueError("Unexpected PyAV source layout")
    # CPython's Windows pyconfig.h infers MS_WIN64 only under MSVC.
    flags = [clang, "-shared", "-O2", "-DMS_WIN64", "-DNDEBUG", "-Wl,--no-insert-timestamp",
             "-I", sysconfig.get_path("include"), "-I", sdk / "include",
             "-I", source / "av/filter", "-L", sdk / "lib"]
    libraries = [Path(sys.base_prefix) / "libs/python311.lib",
                 *sorted((sdk / "lib").glob("lib*.dll.a"))]
    print(subprocess.check_output([clang, "--version"], text=True), flags, libraries, flush=True)

    def build(module):
        output = module.with_suffix(sysconfig.get_config_var("EXT_SUFFIX"))
        output.parent.mkdir(parents=True, exist_ok=True)
        inputs = [generated / module]
        if module == Path("av/filter/loudnorm.c"):
            inputs.append(source / helper)
        subprocess.run([*flags, *inputs, *libraries, "-o", output], check=True)
        return output

    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(build, modules))


def write_wheel(source, version, extensions):
    tag = "cp311-cp311-win_amd64"
    info = f"av-{version}.dist-info"
    records = []
    with ZipFile(f"av-{version}-{tag}.whl", "x") as wheel:
        def add(name, content):
            wheel.writestr(ZipInfo(name), content)
            digest = base64.urlsafe_b64encode(hashlib.sha256(content).digest()).decode().rstrip("=")
            records.append(f"{name},sha256={digest},{len(content)}\n")

        for path in extensions:
            add(path.as_posix(), path.read_bytes())
        for path in sorted((source / "av").rglob("*")):
            if path.suffix in {".py", ".pyx", ".pxd", ".pyi", ".typed", ".h", ".c"}:
                add(path.relative_to(source).as_posix(), path.read_bytes())
        add(f"{info}/METADATA", (source / "PKG-INFO").read_bytes())
        for name in ["LICENSE.txt", "AUTHORS.py", "AUTHORS.rst"]:
            add(f"{info}/licenses/{name}", (source / name).read_bytes())
        add(f"{info}/WHEEL", f"Wheel-Version: 1.0\nGenerator: RedenCut\nRoot-Is-Purelib: false\nTag: {tag}\n".encode())
        wheel.writestr(ZipInfo(f"{info}/RECORD"), "".join(records) + f"{info}/RECORD,,\n")


if __name__ == "__main__":
    version, sdk, compiler = sys.argv[1:]
    source = Path(f"av-{version}")
    extensions = compile_modules(source, Path(sdk), compiler)
    write_wheel(source, version, extensions)
    print(json.dumps([p.as_posix() for p in extensions]))
