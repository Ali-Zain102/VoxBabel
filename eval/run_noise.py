# VoxBabel — RQ3: Noise Robustness Benchmark
"""
Evaluates speech recognition and pipeline resilience under acoustic noise:
- Clean (SNR > 30 dB)
- Moderate Noise (15 dB SNR)
- Heavy Noise (5 dB SNR)
With and without VAD preprocessing, measuring Word Error Rate (WER).
"""

import argparse
import asyncio
import json
import logging
import math
import os
import random
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend")))

from app.core.pipeline import run_pipeline
from app.core.vad import SimpleVAD
from metrics import compute_wer

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("eval.noise")

# Reference sentences for WER comparison
AUDIO_REFERENCES = [
    "Hello, this is a simulated transcription of the audio stream.",
    "Can you hear my voice clearly in this video meeting?",
    "Real time voice translation enables global communication.",
]


def add_noise(audio_bytes: bytes, snr_db: float | None) -> bytes:
    """Add simulated Gaussian noise to 16-bit PCM audio bytes to match specified SNR dB."""
    if snr_db is None:
        return audio_bytes  # Clean audio

    # Calculate noise amplitude factor from SNR: SNR = 20 * log10(signal_amp / noise_amp)
    noise_factor = 10.0 ** (-snr_db / 20.0)

    # Process samples
    sample_count = len(audio_bytes) // 2
    out_bytes = bytearray(len(audio_bytes))

    for i in range(sample_count):
        idx = i * 2
        sample = int.from_bytes(audio_bytes[idx : idx + 2], byteorder="little", signed=True)
        noise = int(32767.0 * noise_factor * (random.random() * 2.0 - 1.0) * 0.1)
        noisy_sample = max(-32768, min(32767, sample + noise))
        out_bytes[idx : idx + 2] = noisy_sample.to_bytes(2, byteorder="little", signed=True)

    return bytes(out_bytes)


async def evaluate_noise_condition(
    snr_name: str,
    snr_db: float | None,
    use_vad: bool,
    trials: int,
) -> dict:
    """Evaluate pipeline speech transcription WER under specific SNR condition."""
    vad = SimpleVAD(energy_threshold=150.0)
    clean_audio = b"\x00\x08" * 24000  # 1.5 seconds at 16kHz

    wer_scores = []
    processed_count = 0
    filtered_silence_count = 0

    for i in range(trials):
        noisy_audio = add_noise(clean_audio, snr_db)

        # Preprocessing filter
        if use_vad and not vad.is_speech(noisy_audio):
            filtered_silence_count += 1
            continue

        res = await run_pipeline(
            audio_chunk=noisy_audio,
            target_languages=["ur"],
            speaker_name="NoiseTester",
        )
        hyp = res["transcript"]
        ref = AUDIO_REFERENCES[i % len(AUDIO_REFERENCES)]

        wer = compute_wer(hyp, ref)
        wer_scores.append(wer)
        processed_count += 1

    mean_wer = round(sum(wer_scores) / max(len(wer_scores), 1), 3)

    return {
        "condition": snr_name,
        "snr_db": snr_db,
        "vad_preprocessing": use_vad,
        "trials": trials,
        "processed_count": processed_count,
        "filtered_count": filtered_silence_count,
        "mean_wer": mean_wer,
    }


async def main() -> None:
    parser = argparse.ArgumentParser(description="VoxBabel RQ3 Noise Robustness Runner")
    parser.add_argument("--trials", type=int, default=10, help="Number of trials per condition")
    parser.add_argument("--output", type=str, default="eval/results/noise_results.json", help="Path to output JSON")
    args = parser.parse_args()

    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    logger.info("Starting RQ3 Noise Robustness Evaluation (clean, 15dB, 5dB SNR)...")

    conditions = [
        ("Clean (>30dB)", None, True),
        ("Moderate Noise (15dB)", 15.0, True),
        ("Heavy Noise (5dB)", 5.0, True),
        ("Heavy Noise (5dB) - No VAD", 5.0, False),
    ]

    results = []
    for name, snr, vad_flag in conditions:
        logger.info("Testing condition: %s...", name)
        res = await evaluate_noise_condition(name, snr, vad_flag, args.trials)
        results.append(res)

    summary = {
        "benchmark": "RQ3: Acoustic Noise Robustness Evaluation",
        "conditions": results,
    }

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    logger.info("RQ3 Noise Evaluation Complete!")
    logger.info("Results saved to %s", args.output)
    for r in results:
        logger.info("Condition: %-28s | Mean WER: %.3f", r["condition"], r["mean_wer"])


if __name__ == "__main__":
    asyncio.run(main())
