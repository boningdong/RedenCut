from typing import Any, Dict
import math


class ProtocolError(ValueError):
    pass


def parse_timing_bounds(item, *, allow_empty):
    for key in ("sourceStart", "sourceEnd"):
        if key in item and (type(item[key]) not in (int, float)
                or not math.isfinite(item[key]) or item[key] < 0):
            raise ProtocolError("invalid recognition timing")
    start, end = item.get("sourceStart"), item.get("sourceEnd")
    if start is not None and end is not None and (start > end or (start == end and not allow_empty)):
        raise ProtocolError("invalid recognition range")


def parse_request(value: Any) -> Dict[str, Any]:
    if not isinstance(value, dict):
        raise ProtocolError("request must be an object")
    expected = {
        "protocolVersion", "jobId", "audioPath", "language",
        "transcriptUnits", "models", "config",
    }
    phase = value.get("phase")
    if phase not in (None, "alignment", "diarization"):
        raise ProtocolError("unsupported phase")
    if phase == "diarization":
        expected -= {"language", "transcriptUnits"}
        if "alignmentSegments" in value:
            raise ProtocolError("diarization must omit alignment inputs")
    if set(value) - {"modelPaths", "alignmentSegments", "phase"} != expected:
        raise ProtocolError("request contains missing or unknown fields")
    if value["protocolVersion"] != 1:
        raise ProtocolError("unsupported protocol version")
    if not all(isinstance(value[key], str) and value[key] for key in (("jobId", "audioPath") if phase == "diarization" else ("jobId", "audioPath", "language"))):
        raise ProtocolError("jobId, audioPath, and language are required strings")
    if not isinstance(value.get("transcriptUnits", []), list):
        raise ProtocolError("transcriptUnits must be an array")
    for unit in value.get("transcriptUnits", []):
        if not isinstance(unit, dict) or set(unit) != {"id", "text", "kind"}:
            raise ProtocolError("invalid transcript unit")
        if unit["kind"] not in ("speech", "punctuation"):
            raise ProtocolError("invalid transcript unit kind")
    if "alignmentSegments" in value:
        if not isinstance(value["alignmentSegments"], list):
            raise ProtocolError("alignmentSegments must be an array")
        for segment in value["alignmentSegments"]:
            if (not isinstance(segment, dict) or "text" not in segment
                    or set(segment) - {"text", "sourceStart", "sourceEnd", "tokens"}
                    or not isinstance(segment["text"], str)):
                raise ProtocolError("invalid alignment segment")
            parse_timing_bounds(segment, allow_empty=True)
            tokens = segment.get("tokens", [])
            if not isinstance(tokens, list):
                raise ProtocolError("recognition tokens must be an array")
            for token in tokens:
                if (not isinstance(token, dict) or not isinstance(token.get("text"), str)
                        or set(token) - {"text", "sourceStart", "sourceEnd"}):
                    raise ProtocolError("invalid recognition token")
                parse_timing_bounds(token, allow_empty=False)
    if not isinstance(value["models"], dict) or (set(value["models"]) - {"diarization"} != (set() if phase == "diarization" else {"alignment"})):
        raise ProtocolError("invalid model selection")
    if not isinstance(value["config"], dict) or (set(value["config"]) - {"speakerRecognitionEnabled"} != {"device"}):
        raise ProtocolError("invalid worker config")
    if value["config"]["device"] not in ("cpu", "cuda", "mps"):
        raise ProtocolError("unsupported device")
    enabled = value["config"].get("speakerRecognitionEnabled", True)
    if not isinstance(enabled, bool):
        raise ProtocolError("speakerRecognitionEnabled must be boolean")
    if phase != "alignment" and (enabled or phase == "diarization") and not value["models"].get("diarization"):
        raise ProtocolError("diarization model required when enabled")
    if "modelPaths" in value and (not isinstance(value["modelPaths"], dict) or not all(isinstance(k, str) and isinstance(v, str) and v for k, v in value["modelPaths"].items())):
        raise ProtocolError("invalid managed model paths")
    return value
