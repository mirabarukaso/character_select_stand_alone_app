#!/usr/bin/env python3
"""
Check the translate cache (.translate_cache.jsonl) and fix translations
whose zh is missing a RIGHT bracket. Only the zh field is looked at.

Only "missing right bracket" rows are fixed (more '（' / '(' than '）' / ')').
Rows with an extra right bracket are reported but never changed.

List only (default, no changes):
  python scripts/python/tag-zh-sync/fix_cache_brackets.py

Review one by one (y = append, e = edit, n / Enter = skip, q = save & quit):
  python scripts/python/tag-zh-sync/fix_cache_brackets.py --review

Append every missing right bracket (backup written first):
  python scripts/python/tag-zh-sync/fix_cache_brackets.py --apply

Delete rows where zh is identical to prompt (backup written first):
  python scripts/python/tag-zh-sync/fix_cache_brackets.py --drop-identical

Use another cache file:
  python scripts/python/tag-zh-sync/fix_cache_brackets.py --cache path/to/file.jsonl
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_CACHE = SCRIPT_DIR / ".translate_cache.jsonl"
DEFAULT_IGNORE = SCRIPT_DIR / ".ignore_tags.txt"
_CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")


def missing_right(zh: str) -> tuple[int, int]:
    """Return (missing fullwidth '）', missing ASCII ')') counts."""
    full = zh.count("（") - zh.count("）")
    ascii_ = zh.count("(") - zh.count(")")
    return max(0, full), max(0, ascii_)


def suggest(zh: str) -> str:
    full, ascii_ = missing_right(zh)
    return zh + "）" * full + ")" * ascii_


def extra_right(zh: str) -> bool:
    return zh.count("）") > zh.count("（") or zh.count(")") > zh.count("(")


def load_entries(path: Path) -> list[dict]:
    """Keep every original line so unrelated lines are written back unchanged."""
    entries: list[dict] = []
    # utf-8-sig tolerates a BOM on the first line (written by some editors / PowerShell).
    with path.open("r", encoding="utf-8-sig") as fh:
        for raw in fh:
            line = raw.rstrip("\r\n")
            if not line.strip():
                entries.append({"raw": raw, "obj": None})
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                entries.append({"raw": raw, "obj": None})
                continue
            entries.append({"raw": raw, "obj": obj if isinstance(obj, dict) else None})
    return entries


def find_issues(entries: list[dict]) -> tuple[list[int], int]:
    issues: list[int] = []
    extra = 0
    for idx, entry in enumerate(entries):
        obj = entry["obj"]
        if not obj:
            continue
        zh = str(obj.get("zh") or "")
        if not zh:
            continue
        full, ascii_ = missing_right(zh)
        if full or ascii_:
            issues.append(idx)
        elif extra_right(zh):
            extra += 1
    return issues, extra


def is_identical(obj: dict) -> bool:
    prompt = str(obj.get("prompt") or "").strip()
    zh = str(obj.get("zh") or "").strip()
    return bool(prompt) and prompt == zh


def drop_identical(path: Path, entries: list[dict]) -> int:
    kept = [e for e in entries if not (e["obj"] and is_identical(e["obj"]))]
    removed = len(entries) - len(kept)
    if removed == 0:
        print("No identical rows.")
        return 0
    backup_once(path)
    write_entries(path, kept)
    print(f"Removed {removed} identical row(s): {path}")
    return removed


def drop_no_cjk(path: Path, entries: list[dict], ignore_path: Path) -> int:
    kept: list[dict] = []
    dropped: list[str] = []
    for e in entries:
        obj = e["obj"]
        if obj and not _CJK_RE.search(str(obj.get("zh") or "")):
            prompt = str(obj.get("prompt") or "").strip()
            if prompt:
                dropped.append(prompt)
            continue
        kept.append(e)
    if not dropped:
        print("No non-CJK rows.")
        return 0
    backup_once(path)
    write_entries(path, kept)
    existing = set()
    if ignore_path.exists():
        existing = {
            ln.strip() for ln in ignore_path.read_text(encoding="utf-8-sig").splitlines()
            if ln.strip() and not ln.strip().startswith("#")
        }
    added = [p for p in dropped if p not in existing]
    if added:
        with ignore_path.open("a", encoding="utf-8") as fh:
            for p in added:
                fh.write(f"{p}\n")
    print(f"Removed {len(dropped)} non-CJK row(s) from cache; added {len(added)} to {ignore_path}")
    return len(dropped)


def write_entries(path: Path, entries: list[dict]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as fh:
        for entry in entries:
            obj = entry["obj"]
            if obj is None:
                fh.write(entry["raw"] if entry["raw"].endswith("\n") else entry["raw"] + "\n")
            else:
                fh.write(json.dumps(obj, ensure_ascii=False) + "\n")
    tmp.replace(path)


def backup_once(path: Path) -> None:
    backup = path.with_suffix(path.suffix + ".bak-brackets")
    if not backup.exists():
        shutil.copyfile(path, backup)
        print(f"Backup: {backup}")


def set_zh(entry: dict, zh: str) -> None:
    entry["obj"]["zh"] = zh


def list_issues(entries: list[dict], issues: list[int], extra: int, limit: int) -> None:
    print(f"Cache lines: {len(entries)}")
    print(f"Missing right bracket: {len(issues)}")
    print(f"Extra right bracket (not changed): {extra}")
    for idx in issues[:limit]:
        obj = entries[idx]["obj"]
        zh = str(obj.get("zh") or "")
        print(f"  line {idx + 1}: {obj.get('prompt')}  |  {zh}  ->  {suggest(zh)}")
    if len(issues) > limit:
        print(f"  ... {len(issues) - limit} more (use --limit to show more)")


def apply_all(path: Path, entries: list[dict], issues: list[int]) -> int:
    if not issues:
        print("Nothing to change.")
        return 0
    backup_once(path)
    for idx in issues:
        zh = str(entries[idx]["obj"].get("zh") or "")
        set_zh(entries[idx], suggest(zh))
    write_entries(path, entries)
    print(f"Updated {len(issues)} cache line(s): {path}")
    return len(issues)


def review(path: Path, entries: list[dict], issues: list[int]) -> None:
    changed = 0
    total = len(issues)
    try:
        for n, idx in enumerate(issues, start=1):
            obj = entries[idx]["obj"]
            zh = str(obj.get("zh") or "")
            print(f"\n({n}/{total}) {obj.get('prompt')}")
            print(f"  current: {zh}")
            print(f"  suggest: {suggest(zh)}")
            choice = input("  [y] apply  [e] edit  [n] skip  [q] save & quit > ").strip().lower()
            if choice == "q":
                break
            if choice == "y":
                set_zh(entries[idx], suggest(zh))
                changed += 1
            elif choice == "e":
                new_zh = input("  new zh> ").strip()
                if new_zh and new_zh != zh:
                    set_zh(entries[idx], new_zh)
                    changed += 1
    except (KeyboardInterrupt, EOFError):
        print("\nInterrupted; saving changes made so far.")
    finally:
        if changed:
            backup_once(path)
            write_entries(path, entries)
            print(f"Saved {changed} change(s) to {path}")
        else:
            print("No changes made; file not written.")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Fix missing right brackets in translate cache zh")
    p.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="JSONL cache file")
    p.add_argument("--ignore", type=Path, default=DEFAULT_IGNORE, help="Ignore list file")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--review", action="store_true", help="confirm each row")
    mode.add_argument("--apply", action="store_true", help="append all missing right brackets")
    mode.add_argument("--drop-identical", action="store_true", help="delete rows where zh == prompt")
    mode.add_argument("--drop-no-cjk", action="store_true", help="delete rows without Chinese and add to ignore list")
    p.add_argument("--limit", type=int, default=100, help="max lines to print in list mode")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not args.cache.exists():
        print(f"ERROR: cache not found: {args.cache}", file=sys.stderr)
        return 1
    entries = load_entries(args.cache)
    issues, extra = find_issues(entries)
    if args.drop_no_cjk:
        drop_no_cjk(args.cache, entries, args.ignore)
    elif args.drop_identical:
        drop_identical(args.cache, entries)
    elif args.review:
        review(args.cache, entries, issues)
    elif args.apply:
        apply_all(args.cache, entries, issues)
    else:
        list_issues(entries, issues, extra, args.limit)
        identical = sum(1 for e in entries if e["obj"] and is_identical(e["obj"]))
        print(f"Identical prompt == zh rows: {identical}  (use --drop-identical to delete)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
