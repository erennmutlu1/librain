#!/usr/bin/env python3
"""Offline statistical verification for paper/main.tex.

Reads committed CSV artifacts under experiments/ with zero third-party
dependencies and prints exact means, sample SDs, exact two-sided paired
Wilcoxon signed-rank p-values, and the RQ3 2x2x2x2 fabrication-delta breakdown.
"""

import csv
import math
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def mean_sd(vals):
    n = len(vals)
    m = sum(vals) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in vals) / (n - 1)) if n > 1 else 0.0
    return m, sd


def wilcoxon_exact(x, y):
    """Exact two-sided Wilcoxon signed-rank test (exact for n <= 20, normal approx above)."""
    diffs = [a - b for a, b in zip(x, y) if abs(a - b) > 1e-12]
    n = len(diffs)
    if n == 0:
        return 0.0, 1.0, 0
    abs_d = sorted((abs(d), d > 0) for d in diffs)
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j < n and abs(abs_d[j][0] - abs_d[i][0]) < 1e-12:
            j += 1
        avg_r = (i + 1 + j) / 2.0
        for k in range(i, j):
            ranks[k] = avg_r
        i = j
    w_plus = sum(ranks[k] for k in range(n) if abs_d[k][1])
    w_minus = sum(ranks[k] for k in range(n) if not abs_d[k][1])
    w = min(w_plus, w_minus)
    total_r = sum(ranks)
    if n <= 20:
        extreme = 0
        for mask in range(1 << n):
            s = sum(ranks[k] for k in range(n) if (mask >> k) & 1)
            if min(s, total_r - s) <= w + 1e-9:
                extreme += 1
        p = extreme / (1 << n)
    else:
        # Normal approximation with tie correction and continuity correction
        mu = n * (n + 1) / 4.0
        tie_groups = defaultdict(int)
        for v, _ in abs_d:
            tie_groups[round(v, 9)] += 1
        tie_corr = sum(t * (t * t - 1) for t in tie_groups.values()) / 48.0
        sigma = math.sqrt(n * (n + 1) * (2 * n + 1) / 24.0 - tie_corr)
        z = (abs(w - mu) - 0.5) / sigma if sigma > 0 else 0.0
        p = math.erfc(z / math.sqrt(2.0))
    return w, p, n


def main():
    # 1. Phase B 10-pair three-system baseline
    rows = defaultdict(dict)
    with open(ROOT / "experiments/baseline-comparison/results/per-pair.csv") as f:
        for r in csv.DictReader(f):
            rows[r["system"]][r["pair_id"]] = {
                k: float(r[k]) for k in ["novelty", "plausibility", "coherence", "quality"]
            }

    pairs = sorted(rows["librain"].keys())
    print("=== TABLE 2: 10-PAIR BASELINE (MEAN +/- SD) ===")
    for sys in ["librain", "naive-rag", "single-llm"]:
        parts = []
        for ax in ["novelty", "plausibility", "coherence", "quality"]:
            m, sd = mean_sd([rows[sys][p][ax] for p in pairs])
            parts.append(f"{ax}={m:.4f}±{sd:.4f}")
        print(f"  {sys:10s} | " + " | ".join(parts))

    print("\n=== PAIRED EXACT WILCOXON (10 PAIRS) ===")
    for s1, s2 in [("librain", "naive-rag"), ("librain", "single-llm"), ("naive-rag", "single-llm")]:
        for ax in ["novelty", "plausibility", "coherence", "quality"]:
            w, p, n_nz = wilcoxon_exact(
                [rows[s1][p][ax] for p in pairs],
                [rows[s2][p][ax] for p in pairs],
            )
            print(f"  {s1:10s} vs {s2:10s} | {ax:12s} | n_nz={n_nz:2d} | W={w:4.1f} | p={p:.4f}")

    # 2. RQ3 Fabrication-Delta (OpenAI 160 cells)
    fab = defaultdict(lambda: [0, 0])
    tot_claimed, tot_fab = 0, 0
    with open(ROOT / "experiments/fabrication-delta/results.csv") as f:
        for r in csv.DictReader(f):
            if r["system"] != "naive-rag":
                continue
            key = (r["model"], r["corpus"], r["coercion"], r["citation_mode"])
            c, fb = int(r["claimed"]), int(r["fabricated"])
            fab[key][0] += c
            fab[key][1] += fb
            tot_claimed += c
            tot_fab += fb

    print(f"\n=== TABLE 3: RQ3 FABRICATION-DELTA (Naive-RAG total: {tot_fab}/{tot_claimed} = {100*tot_fab/tot_claimed:.1f}%, LIBRAIN: 0) ===")
    for k in sorted(fab):
        c, fb = fab[k]
        rate = 100.0 * fb / c if c else 0.0
        print(f"  {k[0]:11s} | {k[1]:7s} | {k[2]:10s} | {k[3]:10s} | {fb:2d}/{c:2d} ({rate:5.1f}%)")

    # 3. Two-panel n=30 human evaluation (paired by pair_id x rater)
    def load_paired(key_path, rater_files, panel_tag):
        key = {}
        with open(ROOT / key_path) as f:
            for r in csv.DictReader(f):
                sys = "LIBRAIN" if r["system"] == "LIBRAIN-with-fix" else r["system"]
                key[int(r["output_id"])] = (r["pair_id"], sys)
        paired = defaultdict(dict)  # (panel, rater_idx, pair_id) -> {sys: (nov, plaus, hall)}
        for r_idx, rf in enumerate(rater_files, 1):
            with open(ROOT / rf) as f:
                for r in csv.DictReader(f):
                    oid = int(r["output_id"])
                    pid, sys = key[oid]
                    nov_k = next(k for k in r if "nov" in k.lower())
                    pl_k = next(k for k in r if "plaus" in k.lower())
                    h_k = next(k for k in r if "hall" in k.lower())
                    paired[(panel_tag, r_idx, pid)][sys] = (
                        float(r[nov_k]),
                        float(r[pl_k]),
                        int(float(r[h_k])),
                    )
        return paired

    p1 = load_paired(
        "experiments/hallucination-pilot/unblind-key.csv",
        [
            "experiments/hallucination-pilot/ratings-template.csv",
            "experiments/hallucination-pilot/ratings-rater2.csv",
            "experiments/hallucination-pilot/ratings-rater3.csv",
        ],
        "P1",
    )
    p2 = load_paired(
        "experiments/hallucination-pilot/batch2-unblind-key.csv",
        [
            "experiments/hallucination-pilot/batch2-ratings-rater1.csv",
            "experiments/hallucination-pilot/batch2-ratings-rater2.csv",
            "experiments/hallucination-pilot/batch2-ratings-rater3.csv",
        ],
        "P2",
    )
    all_units = {**p1, **p2}
    keys_sorted = sorted(all_units.keys())

    print("\n=== TABLE 4: HUMAN EVAL POOLED n=30 RATINGS/SYS (MEAN +/- SD) ===")
    for sys in ["LIBRAIN", "Naive-RAG", "Single-LLM"]:
        novs = [all_units[k][sys][0] for k in keys_sorted]
        plaus = [all_units[k][sys][1] for k in keys_sorted]
        halls = [all_units[k][sys][2] for k in keys_sorted]
        mn, sdn = mean_sd(novs)
        mp, sdp = mean_sd(plaus)
        print(f"  {sys:10s} | Nov: {mn:.2f}±{sdn:.2f} | Plaus: {mp:.2f}±{sdp:.2f} | Hall: {sum(halls)}/{len(halls)}")

    print("\n=== HUMAN EVAL PAIRED WILCOXON (30 RATER-PAIR UNITS) ===")
    for s1, s2 in [("LIBRAIN", "Naive-RAG"), ("LIBRAIN", "Single-LLM")]:
        for idx, name in [(0, "novelty"), (1, "plausibility")]:
            w, p, n_nz = wilcoxon_exact(
                [all_units[k][s1][idx] for k in keys_sorted],
                [all_units[k][s2][idx] for k in keys_sorted],
            )
            print(f"  {s1:10s} vs {s2:10s} | {name:12s} | n_nz={n_nz:2d} | W={w:5.1f} | p={p:.6f}")


if __name__ == "__main__":
    main()
