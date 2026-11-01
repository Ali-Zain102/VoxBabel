# VoxBabel — Shared Academic Evaluation Metrics
"""
Standard evaluation metrics for FYP research questions:
- RQ1: Latency percentiles (p50, p90, p95, p99, mean, min, max)
- RQ2: Translation quality (BLEU and METEOR scores)
- RQ3: Speech recognition error rate (Word Error Rate - WER)
"""

import math
import re
from collections import Counter
from typing import Any


def compute_latency_percentiles(latencies: list[float]) -> dict[str, float]:
    """Compute statistical percentiles from a list of latency measurements in milliseconds."""
    if not latencies:
        return {
            "count": 0,
            "mean": 0.0,
            "min": 0.0,
            "p50": 0.0,
            "p90": 0.0,
            "p95": 0.0,
            "p99": 0.0,
            "max": 0.0,
            "sla_met_pct": 100.0,
        }

    sorted_lats = sorted(latencies)
    n = len(sorted_lats)

    def percentile(p: float) -> float:
        k = (n - 1) * (p / 100.0)
        f = math.floor(k)
        c = math.ceil(k)
        if f == c:
            return sorted_lats[int(k)]
        d0 = sorted_lats[int(f)] * (c - k)
        d1 = sorted_lats[int(c)] * (k - f)
        return d0 + d1

    mean_val = sum(sorted_lats) / n
    sla_met = sum(1 for x in sorted_lats if x <= 2000.0)
    sla_pct = (sla_met / n) * 100.0

    return {
        "count": n,
        "mean": round(mean_val, 2),
        "min": round(sorted_lats[0], 2),
        "p50": round(percentile(50.0), 2),
        "p90": round(percentile(90.0), 2),
        "p95": round(percentile(95.0), 2),
        "p99": round(percentile(99.0), 2),
        "max": round(sorted_lats[-1], 2),
        "sla_met_pct": round(sla_pct, 1),
    }


def compute_bleu(candidate: str, references: list[str], max_n: int = 4) -> float:
    """Compute sentence BLEU score (0.0 to 100.0) with n-gram precision and brevity penalty."""
    cand_tokens = [w.lower() for w in re.findall(r"\w+", candidate)]
    ref_tokens_list = [[w.lower() for w in re.findall(r"\w+", ref)] for ref in references]

    if not cand_tokens or not ref_tokens_list or not any(ref_tokens_list):
        return 0.0

    cand_len = len(cand_tokens)
    ref_lens = [len(ref) for ref in ref_tokens_list]
    closest_ref_len = min(ref_lens, key=lambda ref_len: (abs(ref_len - cand_len), ref_len))

    # Brevity penalty
    if cand_len > closest_ref_len:
        bp = 1.0
    else:
        bp = math.exp(1.0 - closest_ref_len / max(cand_len, 1))

    # N-gram precisions
    precisions = []
    for n in range(1, max_n + 1):
        if len(cand_tokens) < n:
            precisions.append(0.0)
            continue

        cand_ngrams = Counter(tuple(cand_tokens[i : i + n]) for i in range(len(cand_tokens) - n + 1))
        max_ref_ngrams: Counter[tuple[str, ...]] = Counter()
        for ref in ref_tokens_list:
            ref_ngrams = Counter(tuple(ref[i : i + n]) for i in range(len(ref) - n + 1))
            for ngram, count in ref_ngrams.items():
                max_ref_ngrams[ngram] = max(max_ref_ngrams[ngram], count)

        clipped_count = sum(min(count, max_ref_ngrams[ngram]) for ngram, count in cand_ngrams.items())
        total_count = sum(cand_ngrams.values())
        precisions.append(clipped_count / max(total_count, 1))

    # Geometric mean of precisions with smoothing
    smooth = 1e-4
    log_sum = 0.0
    for p in precisions:
        log_sum += math.log(p if p > 0 else smooth)
    geo_mean = math.exp(log_sum / max_n)

    return round(bp * geo_mean * 100.0, 2)


def compute_meteor(candidate: str, reference: str) -> float:
    """Compute harmonic mean of unigram precision and recall (0.0 to 1.0)."""
    cand_tokens = [w.lower() for w in re.findall(r"\w+", candidate)]
    ref_tokens = [w.lower() for w in re.findall(r"\w+", reference)]

    if not cand_tokens or not ref_tokens:
        return 0.0

    cand_counter = Counter(cand_tokens)
    ref_counter = Counter(ref_tokens)

    overlap = sum(min(count, ref_counter[word]) for word, count in cand_counter.items())
    precision = overlap / len(cand_tokens)
    recall = overlap / len(ref_tokens)

    if precision + recall == 0.0:
        return 0.0

    # F-mean with recall weighted 9:1 (standard METEOR parameter alpha=0.9)
    alpha = 0.9
    f_mean = (precision * recall) / ((1 - alpha) * recall + alpha * precision)
    return round(f_mean, 3)


def compute_wer(hypothesis: str, reference: str) -> float:
    """Compute Word Error Rate (WER) using Levenshtein distance on words."""
    hyp_words = hypothesis.strip().split()
    ref_words = reference.strip().split()

    if not ref_words:
        return 0.0 if not hyp_words else 1.0

    d = [[0] * (len(ref_words) + 1) for _ in range(len(hyp_words) + 1)]
    for i in range(len(hyp_words) + 1):
        d[i][0] = i
    for j in range(len(ref_words) + 1):
        d[0][j] = j

    for i in range(1, len(hyp_words) + 1):
        for j in range(1, len(ref_words) + 1):
            if hyp_words[i - 1].lower() == ref_words[j - 1].lower():
                d[i][j] = d[i - 1][j - 1]
            else:
                substitution = d[i - 1][j - 1] + 1
                insertion = d[i - 1][j] + 1
                deletion = d[i][j - 1] + 1
                d[i][j] = min(substitution, insertion, deletion)

    distance = d[len(hyp_words)][len(ref_words)]
    return round(distance / len(ref_words), 3)
