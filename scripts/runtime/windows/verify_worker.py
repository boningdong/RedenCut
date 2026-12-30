"""Verify a staged or relocated Windows worker using its own isolated interpreter."""
import base64
import ctypes
import hashlib
import importlib
import importlib.metadata
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import wave

ROOT = Path(sys.executable).resolve().parents[1]
BIN = ROOT / "bin"
MEDIA = re.compile(r"(?:lib)?(?:avcodec|avdevice|avfilter|avformat|avutil|swresample|swscale|mp3lame|x26[45]).*\.dll", re.I)


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def require(condition, detail):
    if not condition:
        raise RuntimeError(f"Windows worker verification failed: {detail}")


def inventory():
    files = json.loads((ROOT / "inventory.json").read_text())
    expected = {ROOT / name: sha for name, sha in files.items() if not name.startswith("sdk/")}
    for path, sha in expected.items():
        require(path.is_file() and digest(path) == sha, path)
    media = {p.resolve() for p in expected if MEDIA.fullmatch(p.name)}
    require(len(media) == 8 and all(p.parent == BIN for p in media), media)
    for path in ROOT.rglob("*"):
        require(path.name.lower() != "av.libs", path)
        if MEDIA.fullmatch(path.name):
            require(path in media, path)
    pin = json.loads((ROOT / "worker-inputs.json").read_text())["pyav"]
    dist = importlib.metadata.distribution("av")
    require(dist.version == pin["version"] and dist.metadata["License-Expression"] == "BSD-3-Clause", pin)
    require(digest(ROOT / "build_pyav.py") == pin["recipeSha256"], "PyAV recipe")
    require(any(str(p).endswith("/licenses/LICENSE.txt") and p.locate().is_file() for p in dist.files), "PyAV license")
    for record in dist.files:
        if record.suffix == ".pyd" or str(record).endswith("/licenses/LICENSE.txt"):
            encoded = base64.urlsafe_b64encode(bytes.fromhex(digest(record.locate()))).decode().rstrip("=")
            require(record.hash and record.hash.mode == "sha256" and record.hash.value == encoded, record)
    print(json.dumps({"pyav": pin, "media": [str(p) for p in sorted(media)]}), flush=True)
    return media


def loaded_media():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    modules = (ctypes.c_void_p * 2048)()
    size = ctypes.c_ulong()
    process = ctypes.c_void_p(-1)
    if not kernel.K32EnumProcessModules(process, modules, ctypes.sizeof(modules), ctypes.byref(size)):
        raise ctypes.WinError(ctypes.get_last_error())
    require(size.value <= ctypes.sizeof(modules), "module list truncated")
    paths = set()
    for handle in modules[:size.value // ctypes.sizeof(ctypes.c_void_p)]:
        name = ctypes.create_unicode_buffer(32768)
        length = kernel.GetModuleFileNameW(ctypes.c_void_p(handle), name, len(name))
        require(0 < length < len(name), handle)
        path = Path(name.value)
        if MEDIA.fullmatch(path.name):
            paths.add(path.resolve())
    return paths


def decode(path, order):
    if order == "torchcodec":
        from torchcodec.decoders import AudioDecoder
    import av
    from torchcodec.decoders import AudioDecoder
    importlib.import_module("faster_whisper")

    modules = sorted(Path(av.__file__).parent.rglob("*.pyd"))
    require(len(modules) == 48, modules)
    for module in modules:
        relative = module.relative_to(Path(av.__file__).parent.parent)
        importlib.import_module(".".join(relative.parts).split(".cp311-")[0])
    with av.open(str(path)) as container:
        frames = list(container.decode(audio=0))
    require(sum(f.samples for f in frames) == 16000 and all(f.sample_rate == 16000 for f in frames), "PyAV rate/count")
    samples = AudioDecoder(str(path)).get_all_samples()
    require(samples.sample_rate == 16000 and samples.data.numel() == 16000, "TorchCodec rate/count")
    signal = b"".join(f.to_ndarray().tobytes() for f in frames)
    with wave.open(str(path)) as wav:
        require(signal == wav.readframes(16000), "PyAV signal")
    require((samples.data.flatten()[::2] == 0.25).all() and (samples.data.flatten()[1::2] == -0.25).all(), "TorchCodec signal")
    return av


def probe(order, path):
    media = inventory()
    av = decode(path, order)
    loaded = loaded_media()
    require(loaded == media, loaded.symmetric_difference(media))
    version = json.loads((ROOT / "inputs.json").read_text())["ffmpeg"]["version"]
    require(av.ffmpeg_version_info == version, av.ffmpeg_version_info)
    codec = ctypes.CDLL(str(next(p for p in loaded if p.name.startswith("avcodec-"))))
    codec.avcodec_license.restype = codec.avcodec_configuration.restype = ctypes.c_char_p
    license_text = codec.avcodec_license().decode()
    flags = codec.avcodec_configuration().decode().split()
    require(license_text == "LGPL version 2.1 or later", license_text)
    require({"--disable-gpl", "--disable-nonfree", "--disable-version3", "--enable-libmp3lame"} <= set(flags), flags)
    require(not {"libx264", "libx265"} & av.codecs_available, "unexpected encoder")
    print(json.dumps({"first": order, "ffmpeg": version, "license": license_text, "flags": flags,
                      "loaded": {str(p): digest(p) for p in sorted(loaded)}, "samples": 16000}))


def verify():
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "signal.wav"
        with wave.open(str(path), "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", ""))
            wav.writeframes(b"\x00\x20\x00\xe0" * 8000)
        system = os.environ["SystemRoot"]
        env = dict(SystemRoot=system, PATH=str(Path(system) / "System32"), TEMP=temp, TMP=temp,
                   USERPROFILE=temp, LOCALAPPDATA=temp, APPDATA=temp)
        for first in ["av", "torchcodec"]:
            subprocess.run([sys.executable, "-B", "-I", "-X", "utf8", __file__, first, path],
                           env=env, cwd=temp, check=True, timeout=180)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        verify()
    else:
        probe(sys.argv[1], Path(sys.argv[2]))
