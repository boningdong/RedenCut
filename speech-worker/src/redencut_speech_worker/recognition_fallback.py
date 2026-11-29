"""Resolve remaining speech from bounded first-pass recognition evidence."""
from bisect import bisect_left
from itertools import accumulate, groupby
import math

from .alignment_recovery import MAX_ANCHOR_GAP, MAX_FALLBACK_DURATION, supported
from .alignment_segments import compact


def ordered_spans(items):
    offset = 0
    for item in items:
        text = compact(item["text"])
        if text:
            yield offset, offset + len(text), text, item
        offset += len(text)


def token_groups(units, tokens):
    """A shared text boundary ends a group; never split an indivisible token."""
    unit_spans = list(ordered_spans(units))
    token_spans = list(ordered_spans(tokens))
    if "".join(span[2] for span in unit_spans) != "".join(span[2] for span in token_spans):
        return
    tokens_by_end = {span[1]: index for index, span in enumerate(token_spans)}
    first_unit = first_token = 0
    for index, (_, end, _, _) in enumerate(unit_spans):
        if end not in tokens_by_end:
            continue
        last_token = tokens_by_end[end]
        group = [span[3] for span in unit_spans[first_unit:index + 1]]
        timed_tokens = [span[3] for span in token_spans[first_token:last_token + 1]]
        first_unit, first_token = index + 1, last_token + 1
        bounds = [(token.get("sourceStart"), token.get("sourceEnd")) for token in timed_tokens]
        if (all(valid_range(start, end) for start, end in bounds)
                and all(left[1] <= right[0] for left, right in zip(bounds, bounds[1:]))):
            yield group, bounds[0][0], bounds[-1][1]


def valid_range(start, end):
    return (start is not None and end is not None
            and math.isfinite(start) and math.isfinite(end) and 0 <= start < end)


def speech_runs(units, unavailable):
    def is_unresolved(unit):
        return unit["kind"] == "speech" and unit["id"] not in unavailable

    for unresolved, group in groupby(units, key=is_unresolved):
        if unresolved:
            yield list(group)


def ordered_token_timings(timings):
    """Reject both sides of a timing conflict; text order cannot identify which is right."""
    conflicts = set()
    next_start = math.inf
    for timing in reversed(timings):
        if timing["sourceEnd"] > next_start:
            conflicts.add(timing["transcriptUnitIds"][0])
        next_start = min(next_start, timing["sourceStart"])

    previous_end = -math.inf
    for timing in timings:
        if previous_end <= timing["sourceStart"] and timing["transcriptUnitIds"][0] not in conflicts:
            yield timing
        previous_end = max(previous_end, timing["sourceEnd"])


def adjacent_alignments(units, aligned_by_id):
    previous, following = {}, {}
    nearest = None
    for unit in units:
        previous[unit["id"]] = nearest
        nearest = aligned_by_id.get(unit["id"], nearest)
    nearest = None
    for unit in reversed(units):
        following[unit["id"]] = nearest
        nearest = aligned_by_id.get(unit["id"], nearest)
    return previous, following


def resolve_recognition_fallback(transcript_units, windows, aligned):
    """Keep established alignment unchanged, including timing in neighboring search windows."""
    aligned_by_id = {unit_id: timing for timing in aligned for unit_id in timing["transcriptUnitIds"]}
    previous, following = adjacent_alignments(transcript_units, aligned_by_id)
    by_start = sorted(aligned, key=lambda timing: timing["sourceStart"])
    starts = [timing["sourceStart"] for timing in by_start]
    max_ends = list(accumulate((timing["sourceEnd"] for timing in by_start), max))

    def overlaps_alignment(start, end):
        count = bisect_left(starts, end)
        return count > 0 and max_ends[count - 1] > start

    fallback = []
    for units, recognition, segment, observations in windows:
        fallback.extend(resolve_window(
            units, recognition, segment, observations, aligned_by_id,
            previous, following, overlaps_alignment,
        ))
    return fallback


def resolve_window(units, recognition, segment, observations, aligned_by_id,
                   previous, following, overlaps_alignment):
    phrase_start, phrase_end = recognition.get("sourceStart"), recognition.get("sourceEnd")
    audio = segment.get("audio")
    if audio is None or not valid_range(phrase_start, phrase_end):
        return []
    offset = segment["audioOffset"]
    silence = {
        unit_id for observation in observations if observation["reason"] == "silence"
        for unit_id in observation["transcriptUnitIds"]
    }
    unavailable = set(aligned_by_id.keys() & {unit["id"] for unit in units})

    def bounded_timing(run, start, end, limit):
        ids = [unit["id"] for unit in run]
        if silence.intersection(ids):
            return
        left, right = previous[ids[0]], following[ids[-1]]
        start, end = max(start, phrase_start, offset), min(end, phrase_end, offset + len(audio) / 16000)
        if left is not None:
            start = max(start, left["sourceEnd"])
        if right is not None:
            end = min(end, right["sourceStart"])
        if (not valid_range(start, end) or overlaps_alignment(start, end)
                or not supported(start, end, audio, offset, limit)):
            return
        anchors = [unit_id for neighbor in (left, right) if neighbor is not None
                   for unit_id in neighbor["transcriptUnitIds"]]
        granularity = "phrase"
        if len(run) == 1:
            granularity = "character" if len(run[0]["text"]) == 1 else "word"
        return {
            "transcriptUnitIds": ids,
            "sourceStart": start,
            "sourceEnd": end,
            "granularity": granularity,
            "timingOrigin": "whisper-fallback",
            **({"evidenceAnchorTextUnitIds": anchors} if anchors else {}),
        }

    token_timings = []
    for group, start, end in token_groups(units, recognition.get("tokens", [])):
        runs = list(speech_runs(group, unavailable))
        if len(runs) == 1:
            timing = bounded_timing(runs[0], start, end, MAX_FALLBACK_DURATION)
            if timing is not None:
                token_timings.append(timing)
    timings = list(ordered_token_timings(token_timings))
    unavailable.update(unit_id for timing in timings for unit_id in timing["transcriptUnitIds"])

    speech = [unit["id"] for unit in units if unit["kind"] == "speech"]
    positions = {unit_id: index for index, unit_id in enumerate(speech)}
    for run in speech_runs(units, unavailable):
        first, last = positions[run[0]["id"]], positions[run[-1]["id"]]
        left = aligned_by_id.get(speech[first - 1]) if first else None
        right = aligned_by_id.get(speech[last + 1]) if last + 1 < len(speech) else None
        # Without token evidence, never infer a leading run or bridge other
        # unresolved speech in the residual phrase.
        if left is None or (right is None and last != len(speech) - 1):
            continue
        timing = bounded_timing(
            run, left["sourceEnd"], right["sourceStart"] if right else phrase_end, MAX_ANCHOR_GAP
        )
        if timing is not None and all(
            other["sourceEnd"] <= timing["sourceStart"]
            if positions[other["transcriptUnitIds"][0]] < first
            else timing["sourceEnd"] <= other["sourceStart"]
            for other in timings
        ):
            timings.append(timing)
    return sorted(timings, key=lambda timing: positions[timing["transcriptUnitIds"][0]])
