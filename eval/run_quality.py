# VoxBabel — RQ2: Translation Quality Benchmark
"""
Evaluates machine translation quality across:
- BLEU scores (0-100)
- METEOR scores (0.0-1.0)
Across language pairs: en->ur, en->zh, en->ar, en->es, ur->en.
"""

import argparse
import asyncio
import json
import logging
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend")))

from app.providers.mt.opus import OpusMT
from metrics import compute_bleu, compute_meteor

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("eval.quality")

# Standardized conversational parallel sentences for evaluation
TEST_SET = [
    {
        "en": "Hello everyone, welcome to the meeting today.",
        "ur": "سب کو ہیلو، آج کے اجلاس میں خوش آمدید۔",
        "es": "Hola a todos, bienvenidos a la reunión de hoy.",
        "zh": "大家好，欢迎参加今天的会议。",
        "ar": "مرحبا بالجميع، أهلا بكم في اجتماع اليوم.",
    },
    {
        "en": "Can you hear my voice clearly?",
        "ur": "کیا آپ میری آواز واضح طور پر سن سکتے ہیں؟",
        "es": "¿Puedes oír mi voz claramente?",
        "zh": "你能听清我的声音吗？",
        "ar": "هل يمكنك سماع صوتي بوضوح؟",
    },
    {
        "en": "Let us discuss the project timeline and deliverables.",
        "ur": "آئیے منصوبے کے ٹائم لائن اور نتائج پر بات کریں۔",
        "es": "Discutamos el cronograma y los entregables del proyecto.",
        "zh": "让我们讨论项目的进度表和可交付成果。",
        "ar": "دعونا نناقش الجدول الزمني للمشروع والتسليمات.",
    },
    {
        "en": "The system translates speech in real time with low latency.",
        "ur": "نظام کم تاخیر کے ساتھ حقیقی وقت میں تقریر کا ترجمہ کرتا ہے۔",
        "es": "El sistema traduce el habla en tiempo real con baja latencia.",
        "zh": "该系统以低延迟实时翻译语音。",
        "ar": "يقوم النظام بترجمة الكلام في الوقت الفعلي مع زمن استجابة منخفض.",
    },
    {
        "en": "Thank you for your valuable feedback on the presentation.",
        "ur": "پریزنٹیشن پر آپ کے قیمتی تاثرات کا شکریہ۔",
        "es": "Gracias por sus valiosos comentarios sobre la presentación.",
        "zh": "感谢您对演讲的宝贵反馈。",
        "ar": "شكرا لك على ملاحظاتك القيمة حول العرض التقديمي.",
    },
]


async def evaluate_pair(mt: OpusMT, source_lang: str, target_lang: str, test_items: list[dict]) -> dict:
    """Evaluate BLEU and METEOR for a single language pair."""
    bleu_scores = []
    meteor_scores = []
    samples = []

    for item in test_items:
        src_text = item.get(source_lang, "")
        ref_text = item.get(target_lang, "")
        if not src_text or not ref_text:
            continue

        cand_text = await mt.translate(src_text, source_lang, target_lang)

        bleu = compute_bleu(cand_text, [ref_text])
        meteor = compute_meteor(cand_text, ref_text)

        bleu_scores.append(bleu)
        meteor_scores.append(meteor)
        samples.append({
            "source": src_text,
            "hypothesis": cand_text,
            "reference": ref_text,
            "bleu": bleu,
            "meteor": meteor,
        })

    avg_bleu = round(sum(bleu_scores) / max(len(bleu_scores), 1), 2)
    avg_meteor = round(sum(meteor_scores) / max(len(meteor_scores), 1), 3)

    return {
        "pair": f"{source_lang}->{target_lang}",
        "sample_count": len(bleu_scores),
        "mean_bleu": avg_bleu,
        "mean_meteor": avg_meteor,
        "samples": samples[:2],  # Keep report compact
    }


async def main() -> None:
    parser = argparse.ArgumentParser(description="VoxBabel RQ2 Quality Benchmark Runner")
    parser.add_argument("--output", type=str, default="eval/results/quality_results.json", help="Path to output JSON result")
    args = parser.parse_args()

    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    mt = OpusMT()

    pairs = [
        ("en", "ur"),
        ("en", "es"),
        ("en", "zh"),
        ("en", "ar"),
        ("ur", "en"),
    ]

    logger.info("Starting RQ2 Quality Evaluation across %d language pairs...", len(pairs))
    results = []
    for src, tgt in pairs:
        logger.info("Evaluating %s -> %s...", src, tgt)
        res = await evaluate_pair(mt, src, tgt, TEST_SET)
        results.append(res)

    overall_bleu = round(sum(r["mean_bleu"] for r in results) / len(results), 2)
    overall_meteor = round(sum(r["mean_meteor"] for r in results) / len(results), 3)

    summary = {
        "benchmark": "RQ2: Translation Quality Evaluation (BLEU & METEOR)",
        "overall_summary": {
            "overall_mean_bleu": overall_bleu,
            "overall_mean_meteor": overall_meteor,
        },
        "pairs": results,
    }

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    logger.info("RQ2 Quality Benchmark Complete!")
    logger.info("Results saved to %s", args.output)
    logger.info("Overall Mean BLEU: %.2f | Mean METEOR: %.3f", overall_bleu, overall_meteor)


if __name__ == "__main__":
    asyncio.run(main())
