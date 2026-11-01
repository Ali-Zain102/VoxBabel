# VoxBabel — RQ1: End-to-End Latency Benchmark
"""
Evaluates pipeline latency across:
- 5 language pairs: en->ur, en->zh, en->ar, en->es, ur->en
- 3 utterance lengths: Short (1.5s), Medium (4s), Long (8s)
- 50 trials per combination (or CLI specified)

Produces statistical percentiles (p50, p90, p95, p99) against the < 2000 ms SLA.
"""

import argparse
import asyncio
import json
import logging
import os
import sys
import time

# Ensure backend modules can be imported
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend")))

from app.core.pipeline import run_pipeline
from metrics import compute_latency_percentiles

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("eval.latency")

LANGUAGE_PAIRS = [
    ("en", "ur"),
    ("en", "zh"),
    ("en", "ar"),
    ("en", "es"),
    ("ur", "en"),
]

# Audio sizes (16kHz 16-bit mono = 32000 bytes/sec)
UTTERANCE_DURATIONS = {
    "short": 1.5,   # 48,000 bytes
    "medium": 4.0,  # 128,000 bytes
    "long": 8.0,    # 256,000 bytes
}


def generate_test_audio(duration_sec: float) -> bytes:
    """Generate mock 16kHz 16-bit PCM speech audio bytes."""
    sample_count = int(duration_sec * 16000)
    return b"\x00\x05" * sample_count


async def benchmark_condition(
    source_lang: str,
    target_lang: str,
    duration_name: str,
    duration_sec: float,
    trials: int,
) -> dict:
    """Run specified number of pipeline trials for a single condition."""
    audio_data = generate_test_audio(duration_sec)
    total_latencies = []
    stt_latencies = []
    lid_latencies = []
    mt_latencies = []
    tts_latencies = []

    for _ in range(trials):
        start = time.perf_counter()
        result = await run_pipeline(
            audio_chunk=audio_data,
            target_languages=[target_lang],
            speaker_name="BenchmarkSpeaker",
            source_lang=source_lang,
            synthesize_speech=True,
        )
        elapsed_ms = (time.perf_counter() - start) * 1000.0

        timings = result["timings"]
        total_latencies.append(elapsed_ms)
        stt_latencies.append(timings.get("stt_ms", 0.0))
        lid_latencies.append(timings.get("lid_ms", 0.0))
        mt_latencies.append(timings.get("mt_ms", 0.0))
        tts_latencies.append(timings.get("tts_ms", 0.0))

    return {
        "pair": f"{source_lang}->{target_lang}",
        "duration": duration_name,
        "duration_sec": duration_sec,
        "trials": trials,
        "total": compute_latency_percentiles(total_latencies),
        "breakdown_mean": {
            "stt_ms": round(sum(stt_latencies) / trials, 2),
            "lid_ms": round(sum(lid_latencies) / trials, 2),
            "mt_ms": round(sum(mt_latencies) / trials, 2),
            "tts_ms": round(sum(tts_latencies) / trials, 2),
        },
    }


async def main() -> None:
    parser = argparse.ArgumentParser(description="VoxBabel RQ1 Latency Benchmark Runner")
    parser.add_argument("--trials", type=int, default=10, help="Number of trials per condition (default 10 for fast verification, 50 for full)")
    parser.add_argument("--output", type=str, default="eval/results/latency_results.json", help="Path to output JSON result")
    args = parser.parse_args()

    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    logger.info("Starting RQ1 Latency Benchmark across %d pairs and 3 durations (%d trials each)...", len(LANGUAGE_PAIRS), args.trials)

    all_results = []
    for src, tgt in LANGUAGE_PAIRS:
        for dur_name, dur_sec in UTTERANCE_DURATIONS.items():
            logger.info("Benchmarking %s->%s (%s: %.1fs)...", src, tgt, dur_name, dur_sec)
            res = await benchmark_condition(src, tgt, dur_name, dur_sec, args.trials)
            all_results.append(res)

    # Compute overall aggregate across all conditions
    overall_p50 = round(sum(r["total"]["p50"] for r in all_results) / len(all_results), 2)
    overall_p90 = round(sum(r["total"]["p90"] for r in all_results) / len(all_results), 2)
    overall_sla = round(sum(r["total"]["sla_met_pct"] for r in all_results) / len(all_results), 1)

    summary = {
        "benchmark": "RQ1: End-to-End Latency Evaluation",
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "overall_summary": {
            "mean_p50_ms": overall_p50,
            "mean_p90_ms": overall_p90,
            "sla_threshold_ms": 2000.0,
            "sla_compliance_pct": overall_sla,
        },
        "conditions": all_results,
    }

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    logger.info("RQ1 Latency Benchmark Complete!")
    logger.info("Results saved to %s", args.output)
    logger.info("Overall p50: %.2f ms | p90: %.2f ms | SLA Compliance: %.1f%%", overall_p50, overall_p90, overall_sla)


if __name__ == "__main__":
    asyncio.run(main())
