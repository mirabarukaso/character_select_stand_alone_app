#!/usr/bin/env python3
"""
Compare tag categories (group) between danbooru_e621_merged.csv (EN)
and danbooru_e621_merged_zh_cn.csv (ZH) for tags present in both files.

Read-only: never modifies any file.

Usage:
  python scripts/python/tag-zh-sync/compare_groups.py
  python scripts/python/tag-zh-sync/compare_groups.py --samples 10
  python scripts/python/tag-zh-sync/compare_groups.py --pair 4:1
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter, defaultdict
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))

from sync_zh_tags import DEFAULT_EN, DEFAULT_ZH, load_en, load_zh  # noqa: E402

GROUP_LABELS = {
    0: "Dan:General",
    1: "Dan:Artist",
    3: "Dan:Copyright",
    4: "Dan:Character",
    5: "Dan:Meta",
    7: "E621:General",
    8: "E621:Artist",
    9: "E621:Contributor",
    10: "E621:Copyright",
    11: "E621:Character",
    12: "E621:Species",
    14: "E621:Meta",
    15: "E621:Lore",
}


def label(g: int) -> str:
    return f"{g}({GROUP_LABELS.get(g, '?')})"


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Compare tag group between EN and ZH CSVs")
    p.add_argument("--en", type=Path, default=DEFAULT_EN, help="English merged CSV")
    p.add_argument("--zh", type=Path, default=DEFAULT_ZH, help="Chinese CSV")
    p.add_argument("--samples", type=int, default=5, help="Sample tags per (zh_group -> en_group) pair")
    p.add_argument("--pair", default=None, help="Filter to a single pair like '4:1' (zh_group:en_group)")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not args.en.exists():
        print(f"ERROR: EN not found: {args.en}", file=sys.stderr)
        return 1
    if not args.zh.exists():
        print(f"ERROR: ZH not found: {args.zh}", file=sys.stderr)
        return 1

    en = load_en(args.en)
    zh_rows = load_zh(args.zh)

    both = 0
    same = 0
    zh_only = 0
    mismatches: dict[tuple[int, int], list[tuple[str, str, int]]] = defaultdict(list)

    for prompt, zh_group, zh_text in zh_rows:
        en_entry = en.get(prompt)
        if en_entry is None:
            zh_only += 1
            continue
        both += 1
        en_group, heat = en_entry
        if zh_group == en_group:
            same += 1
        else:
            mismatches[(zh_group, en_group)].append((prompt, zh_text, heat))

    diff_total = both - same
    print(f"EN tags: {len(en)}")
    print(f"ZH rows: {len(zh_rows)}")
    print(f"In both: {both}  (same group: {same}, diff group: {diff_total})")
    print(f"ZH only (not in EN): {zh_only}")

    if not mismatches:
        print("All shared tags have identical groups.")
        return 0

    pair_filter: tuple[int, int] | None = None
    if args.pair:
        try:
            a, b = args.pair.split(":", 1)
            pair_filter = (int(a), int(b))
        except ValueError:
            print(f"ERROR: invalid --pair {args.pair!r}, expected e.g. 4:1", file=sys.stderr)
            return 1

    counts = Counter({k: len(v) for k, v in mismatches.items()})
    print("\nMismatches by ZH -> EN group:")
    for (zg, eg), cnt in counts.most_common():
        if pair_filter and (zg, eg) != pair_filter:
            continue
        print(f"  {label(zg)} -> {label(eg)}: {cnt}")
        if args.samples > 0:
            rows = sorted(mismatches[(zg, eg)], key=lambda x: x[2], reverse=True)
            for prompt, zh_text, heat in rows[: args.samples]:
                print(f"      {prompt} | zh={zh_text} (heat={heat})")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
