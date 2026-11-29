import unittest

import numpy as np

from redencut_speech_worker.recognition_fallback import resolve_recognition_fallback


def unit(text, index, kind="speech"):
    return {"id": str(index), "text": text, "kind": kind}


def timing(index, start, end):
    return {"transcriptUnitIds": [str(index)], "sourceStart": start, "sourceEnd": end}


def evidence(text, start, end):
    return {"text": text, "sourceStart": start, "sourceEnd": end}


def fallback(units, aligned, tokens=(), *, phrase=(0, 4), audio=None, observations=()):
    recognition = {} if phrase is None else dict(evidence("", *phrase), tokens=tokens)
    window = {"audioOffset": 0, "audio": np.ones(4 * 16000) if audio is None else audio}
    return resolve_recognition_fallback(units, [(units, recognition, window, observations)], aligned)


def bounds(resolved):
    return [(item["transcriptUnitIds"], item["sourceStart"], item["sourceEnd"]) for item in resolved]


class RecognitionFallbackTest(unittest.TestCase):
    def test_repeated_units_use_ordered_token_evidence_clamped_to_neighbors(self):
        units = [unit("我", 1), unit("啊", 2), unit("啊", 3), unit("走", 4)]
        aligned = [timing(1, 0, 1), timing(3, 1.5, 2), timing(4, 3, 4)]
        result = fallback(units, aligned, [
            {"text": " 我"}, evidence("啊", .8, 1.6), evidence("啊", 1.7, 1.9), {"text": "走"},
        ])
        self.assertEqual([(["2"], 1, 1.5)], bounds(result))
        self.assertEqual(["1", "3"], result[0]["evidenceAnchorTextUnitIds"])
        self.assertEqual("whisper-fallback", result[0]["timingOrigin"])
        self.assertEqual(timing(3, 1.5, 2), aligned[1])

    def test_multiple_subword_tokens_must_support_the_whole_word(self):
        units = [unit("café", 1)]
        self.assertEqual([], fallback(units, [], [evidence("ca", .25, .5), {"text": "fe\u0301"}]))
        result = fallback(units, [], [evidence("ca", .25, .5), evidence("fe\u0301", .5, .75)])
        self.assertEqual([(["1"], .25, .75)], bounds(result))
        self.assertEqual("word", result[0]["granularity"])

    def test_indivisible_token_keeps_one_shared_group(self):
        units = [unit("你", 1), unit("好", 2)]
        result = fallback(units, [], [evidence("你好", .25, .75)])
        self.assertEqual([(["1", "2"], .25, .75)], bounds(result))
        self.assertEqual("phrase", result[0]["granularity"])

    def test_rejects_both_individually_valid_token_groups_that_run_backward(self):
        units = [unit("先", 1), unit("后", 2)]
        tokens = [evidence("先", 1.25, 1.5), evidence("后", .5, .75)]
        self.assertEqual([], fallback(units, [], tokens, phrase=(0, 2)))

    def test_rejects_conflicting_groups_without_discarding_ordered_neighbors(self):
        units = [unit("前", 1), unit("甲", 2), unit("乙", 3), unit("后", 4), unit("续", 5)]
        tokens = [
            evidence("前", .1, .4), evidence("甲", 1.25, 1.5), evidence("乙", .5, .75),
            evidence("后", 2, 2.5), evidence("续", 2.5, 3),
        ]
        self.assertEqual(
            [(["1"], .1, .4), (["4"], 2, 2.5), (["5"], 2.5, 3)],
            bounds(fallback(units, [], tokens)),
        )

    def test_uses_independently_anchored_bounds_after_discarding_conflicting_tokens(self):
        units = [unit("前", 1), unit("甲", 2), unit("乙", 3), unit("后", 4), unit("续", 5)]
        aligned = [timing(1, 0, .25), timing(4, 1.75, 2)]
        tokens = [
            {"text": "前"}, evidence("甲", 1.25, 1.5), evidence("乙", .5, .75),
            {"text": "后"}, evidence("续", 2.1, 2.5),
        ]
        self.assertEqual(
            [(["2", "3"], .25, 1.75), (["5"], 2.1, 2.5)],
            bounds(fallback(units, aligned, tokens)),
        )

    def test_mismatched_tokens_can_fall_back_to_a_coarse_middle_gap(self):
        units = [unit("我", 1), unit("就", 2), unit("走", 3)]
        aligned = [timing(1, 0, 1), timing(3, 2, 3)]
        result = fallback(units, aligned, [evidence("我又走", 1.3, 1.7)])
        self.assertEqual([(["2"], 1, 2)], bounds(result))

    def test_phrase_only_tail_stops_at_original_phrase_end_or_end_of_audio(self):
        units = [unit("就", 1), unit("走", 2), unit("了", 3), unit("。", 4, "punctuation")]
        aligned = [timing(1, 0, 1.75)]
        self.assertEqual([(["2", "3"], 1.75, 2.5)], bounds(fallback(units, aligned, phrase=(0, 2.5))))
        audio = np.ones(2 * 16000)
        self.assertEqual([(["2", "3"], 1.75, 2)], bounds(fallback(units, aligned, audio=audio)))
        self.assertEqual([], fallback(units, aligned, phrase=None))

    def test_rejects_unanchored_or_excessively_coarse_ranges(self):
        units = [unit("就", 1), unit("走", 2)]
        self.assertEqual([], fallback(units, [], phrase=(0, 1)))
        self.assertEqual([], fallback(units, [timing(2, .5, 1)], phrase=(0, 1)))
        self.assertEqual([], fallback(units, [timing(1, 0, 1)]))

    def test_does_not_share_one_fallback_across_punctuation(self):
        units = [unit("我", 1), unit("走", 2), unit("，", 3, "punctuation"), unit("你", 4)]
        self.assertEqual([], fallback(
            units, [timing(1, 0, .5)], [{"text": "我"}, evidence("走，你", .6, 1.6)]
        ))

    def test_rejects_silence_evidence_and_audio_that_cannot_support_a_range(self):
        units = [unit("我", 1), unit("走", 2)]
        aligned = [timing(1, 0, 1)]
        tokens = [{"text": "我"}, evidence("走", 1.25, 1.5)]
        self.assertEqual([], fallback(units, aligned, tokens, audio=np.zeros(4 * 16000)))
        self.assertEqual([], fallback(
            units, aligned, tokens, observations=[{"transcriptUnitIds": ["2"], "reason": "silence"}]
        ))

    def test_checks_unrelated_alignment_from_neighboring_padded_windows(self):
        units = [unit("先", 1), unit("走", 2), unit("了", 3), unit("下", 4)]
        # An earlier canonical unit's padded alignment crosses the next window,
        # even though the immediate left neighbor ends before the candidate.
        aligned = [timing(1, .4, 2.1), timing(2, .75, 1.5), timing(4, 2.5, 3)]
        window = {"audioOffset": 1.25, "audio": np.ones(2 * 16000)}
        recognition = dict(evidence("了下", 1.5, 3), tokens=[evidence("了", 1.6, 2), {"text": "下"}])
        self.assertEqual([], resolve_recognition_fallback(
            units, [(units[2:], recognition, window, [])], aligned
        ))
