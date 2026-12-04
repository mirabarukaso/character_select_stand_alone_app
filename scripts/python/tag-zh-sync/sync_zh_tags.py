#!/usr/bin/env python3
"""
Sync danbooru_e621_merged_zh_cn.csv against danbooru_e621_merged.csv.

- Update category (group) for tags already present in the zh CSV
- Drop artist / contributor name tags (groups 1, 8, 9) from the zh CSV
- Append other tags missing from the zh CSV
- Translate new tags via a local llama.cpp OpenAI-compatible server
  (default: http://127.0.0.1:58080/v1/chat/completions)

Usage (from repo root):
  python scripts/python/tag-zh-sync/sync_zh_tags.py
  python scripts/python/tag-zh-sync/sync_zh_tags.py --dry-run
  python scripts/python/tag-zh-sync/sync_zh_tags.py --limit 20
  python scripts/python/tag-zh-sync/sync_zh_tags.py --no-translate
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_EN = REPO_ROOT / "data" / "danbooru_e621_merged.csv"
DEFAULT_ZH = REPO_ROOT / "data" / "danbooru_e621_merged_zh_cn.csv"
DEFAULT_BASE = "http://127.0.0.1:58080"
DEFAULT_CACHE = Path(__file__).resolve().parent / ".translate_cache.jsonl"
DEFAULT_IGNORE = Path(__file__).resolve().parent / ".ignore_tags.txt"

# Artist (Danbooru/E621) + Contributor — proper names; no zh translation row.
NAME_GROUPS = frozenset({1, 8, 9})
_CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
_ASCII_LETTER_RE = re.compile(r"[A-Za-z]")


def is_name_group(group: int) -> bool:
    return int(group) in NAME_GROUPS


def has_cjk(text: str) -> bool:
    return bool(_CJK_RE.search(text or ""))


def is_symbol_or_number_tag(prompt: str) -> bool:
    """Tags with no ASCII letters (e.g. '2026', '3:4', '+++', ';<') need no translation."""
    return not _ASCII_LETTER_RE.search(prompt or "")


def load_ignore(path: Path) -> set[str]:
    if not path.exists():
        return set()
    out: set[str] = set()
    with path.open("r", encoding="utf-8-sig") as fh:
        for line in fh:
            s = line.strip()
            if s and not s.startswith("#"):
                out.add(s)
    return out


def append_ignore(path: Path, prompt: str) -> None:
    with path.open("a", encoding="utf-8") as fh:
        fh.write(f"{prompt}\n")


def parse_en_line(line: str) -> tuple[str, int, int] | None:
    line = line.strip()
    if not line:
        return None
    parts = line.split(",", 2)
    if len(parts) < 2:
        return None
    prompt = parts[0].strip()
    if not prompt:
        return None
    try:
        group = int(parts[1].strip())
    except ValueError:
        return None
    heat = 0
    if len(parts) >= 3:
        heat_part = parts[2].split(",", 1)[0].strip().strip('"')
        try:
            heat = int(heat_part)
        except ValueError:
            heat = 0
    return prompt, group, heat


def parse_zh_line(line: str) -> tuple[str, int, str] | None:
    line = line.strip().lstrip("\ufeff")
    if not line:
        return None
    parts = line.split(",", 2)
    if len(parts) < 2:
        return None
    prompt = parts[0].strip().lstrip("\ufeff")
    if not prompt:
        return None
    try:
        group = int(parts[1].strip())
    except ValueError:
        return None
    zh = parts[2].strip() if len(parts) >= 3 else ""
    return prompt, group, zh


def load_en(path: Path) -> dict[str, tuple[int, int]]:
    """prompt -> (group, heat)"""
    out: dict[str, tuple[int, int]] = {}
    with path.open("r", encoding="utf-8", newline="") as fh:
        for line in fh:
            parsed = parse_en_line(line)
            if not parsed:
                continue
            prompt, group, heat = parsed
            out[prompt] = (group, heat)
    return out


def load_zh(path: Path) -> list[tuple[str, int, str]]:
    """Preserve file order: [(prompt, group, zh), ...]"""
    rows: list[tuple[str, int, str]] = []
    # utf-8-sig strips a leading BOM if present.
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        for line in fh:
            parsed = parse_zh_line(line)
            if parsed:
                rows.append(parsed)
    return rows


def write_zh(path: Path, rows: list[tuple[str, int, str]]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as fh:
        for prompt, group, zh in rows:
            # Escape is unnecessary for current data; keep simple CSV-ish lines.
            safe_zh = zh.replace("\r", " ").replace("\n", " ").strip()
            fh.write(f"{prompt},{group},{safe_zh}\n")
    tmp.replace(path)


def load_cache(path: Path) -> dict[str, str]:
    cache: dict[str, str] = {}
    if not path.exists():
        return cache
    with path.open("r", encoding="utf-8-sig") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            prompt = str(obj.get("prompt") or "").strip()
            zh = str(obj.get("zh") or "").strip()
            if prompt and zh:
                cache[prompt] = fix_brackets(zh, prompt)
    return cache


def archive_and_clear_cache(path: Path) -> None:
    """Save a timestamped backup copy of the cache file, then clear it."""
    if not path.exists():
        return
    raw = path.read_bytes()
    if not raw.strip():
        return
    stamp = time.strftime("%Y%m%d_%H%M%S")
    backup = path.with_name(f"{path.stem}.{stamp}.bak{path.suffix}")
    backup.write_bytes(raw)
    path.write_text("", encoding="utf-8")
    print(f"Cache archived to {backup} and cleared {path}")


def append_cache(path: Path, prompt: str, zh: str) -> None:
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps({"prompt": prompt, "zh": zh}, ensure_ascii=False) + "\n")


def http_json(method: str, url: str, payload: dict | None = None, timeout: float = 180.0) -> dict:
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = resp.read().decode("utf-8")
    return json.loads(body) if body else {}


def resolve_model(base_url: str, explicit: str | None) -> str:
    if explicit:
        return explicit
    models = http_json("GET", f"{base_url.rstrip('/')}/v1/models", timeout=30)
    data = models.get("data") or models.get("models") or []
    if not data:
        raise RuntimeError("No models reported by llama server /v1/models")
    first = data[0]
    return str(first.get("id") or first.get("model") or first.get("name") or "")


def extract_message_text(message: dict) -> str:
    content = (message.get("content") or "").strip()
    if content:
        return content
    # Qwen3 / thinking models sometimes park text in reasoning_content when content is empty.
    reasoning = (message.get("reasoning_content") or "").strip()
    return reasoning


_OPEN_BRACKETS = ("（", "(")
_CLOSE_BRACKETS = ("）", ")")


def fix_brackets(zh: str, prompt: str) -> str:
    """
    Make bracket groups in the translation complete, based on the English prompt.

    - Unclosed openers in zh get a closing '）' appended (e.g. '褶边（解剖学' -> '褶边（解剖学）').
    - If the prompt has a '(qualifier)' but zh has no bracket at all, append
      the qualifier(s) from the prompt as '（qualifier）'.
    Tags without brackets are returned unchanged.
    """
    text = zh
    opens = sum(text.count(c) for c in _OPEN_BRACKETS)
    closes = sum(text.count(c) for c in _CLOSE_BRACKETS)
    if opens > closes:
        text = text + "）" * (opens - closes)
    if "(" in prompt and opens == 0 and closes == 0:
        qualifiers = re.findall(r"\(([^()]*)\)", prompt)
        if qualifiers:
            text = text + "".join(f"（{q.replace('_', ' ')}）" for q in qualifiers)
    return text


def clean_translation(text: str, prompt: str) -> str:
    t = (text or "").strip()
    # Only strip wrapping quotes / backticks. Do NOT strip brackets here.
    t = t.strip("`\"'“”‘’")
    t = t.replace("\r", " ").replace("\n", " ").strip()
    # Drop accidental "tag -> zh" leftovers (only when prompt itself doesn't contain the sep).
    for sep in ("->", "→", ":", "："):
        if sep in t and sep not in prompt and prompt.replace("_", " ") in t.replace("_", " "):
            t = t.split(sep, 1)[-1].strip()
    if not t or t.lower() == prompt.lower():
        return fix_brackets(prompt.replace("_", " "), prompt)
    return fix_brackets(t, prompt)


def translate_batch(
    prompts: list[str],
    *,
    base_url: str,
    model: str,
    temperature: float,
    max_tokens: int,
    retries: int,
) -> list[str]:
    """Translate a batch of tags; returns one Simplified Chinese string per prompt."""
    numbered = "\n".join(f"{i + 1}. {p}" for i, p in enumerate(prompts))
    system = (
        "You translate Danbooru / e621 tag names into concise Simplified Chinese. "
        "Keep meaning faithful; use common booru Chinese wording when known. "
        "Reply with ONLY a JSON array of strings — same length and order as the input tags. "
        "No markdown fences, no explanation."
    )
    user = (
        f"/no_think\nTranslate these {len(prompts)} tags into Simplified Chinese.\n"
        f"Return a JSON array with exactly {len(prompts)} strings.\n\n"
        f"{numbered}"
    )
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": False,
    }
    url = f"{base_url.rstrip('/')}/v1/chat/completions"
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            resp = http_json("POST", url, payload, timeout=300)
            message = (resp.get("choices") or [{}])[0].get("message") or {}
            raw = extract_message_text(message)
            # Prefer JSON array parse. Items may be plain strings or {"prompt","zh"} objects.
            start = raw.find("[")
            end = raw.rfind("]")
            if start >= 0 and end > start:
                arr = json.loads(raw[start : end + 1])
                if isinstance(arr, list) and len(arr) == len(prompts):
                    by_prompt: dict[str, str] = {}
                    positional: list[str | None] = []
                    for item in arr:
                        if isinstance(item, dict):
                            zh_value = item.get("zh")
                            key = str(item.get("prompt") or "").strip()
                            if key and zh_value is not None:
                                by_prompt[key] = str(zh_value)
                            positional.append(str(zh_value) if zh_value is not None else None)
                        elif isinstance(item, str):
                            positional.append(item)
                        else:
                            positional.append(None)
                    results: list[str] = []
                    for i, prompt in enumerate(prompts):
                        value = by_prompt.get(prompt)
                        if value is None:
                            value = positional[i]
                        if value is None or not str(value).strip():
                            raise ValueError(f"Missing zh for {prompt!r} in response: {raw[:240]!r}")
                        results.append(clean_translation(str(value), prompt))
                    return results
            # Fallback: one line per tag.
            lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
            # Strip leading "1. " numbering if present.
            cleaned_lines = []
            for ln in lines:
                if ln[:2].isdigit() and ". " in ln[:5]:
                    ln = ln.split(". ", 1)[1]
                cleaned_lines.append(ln)
            if len(cleaned_lines) == len(prompts):
                return [clean_translation(cleaned_lines[i], prompts[i]) for i in range(len(prompts))]
            raise ValueError(f"Unexpected model response shape: {raw[:240]!r}")
        except Exception as exc:  # noqa: BLE001 — retries cover transient LLM / JSON issues
            last_err = exc
            time.sleep(min(2 * attempt, 8))
    assert last_err is not None
    raise last_err


def sync(
    *,
    en_path: Path,
    zh_path: Path,
    base_url: str,
    model: str | None,
    batch_size: int,
    limit: int | None,
    no_translate: bool,
    dry_run: bool,
    temperature: float,
    max_tokens: int,
    cache_path: Path,
    ignore_path: Path,
    retries: int,
    translate_count: int | None = None,
    apply_cache: bool = False,
) -> int:
    if not en_path.exists():
        print(f"ERROR: English CSV not found: {en_path}", file=sys.stderr)
        return 1
    if not zh_path.exists():
        print(f"ERROR: Chinese CSV not found: {zh_path}", file=sys.stderr)
        return 1

    print(f"Loading EN: {en_path}")
    en = load_en(en_path)
    print(f"  {len(en)} tags")
    print(f"Loading ZH: {zh_path}")
    zh_rows = load_zh(zh_path)
    print(f"  {len(zh_rows)} tags")

    # Deduplicate zh rows by prompt before anything else (keep first occurrence).
    seen_prompts: set[str] = set()
    deduped_rows: list[tuple[str, int, str]] = []
    dup_zh = 0
    for row in zh_rows:
        if row[0] in seen_prompts:
            dup_zh += 1
            continue
        seen_prompts.add(row[0])
        deduped_rows.append(row)
    zh_rows = deduped_rows
    if dup_zh:
        print(f"Duplicate zh rows removed: {dup_zh}")

    zh_index = {prompt: i for i, (prompt, _, _) in enumerate(zh_rows)}
    group_updates = 0
    for prompt, (group, _heat) in en.items():
        idx = zh_index.get(prompt)
        if idx is None:
            continue
        old_prompt, old_group, old_zh = zh_rows[idx]
        if old_group != group:
            zh_rows[idx] = (old_prompt, group, old_zh)
            group_updates += 1

    # Drop artist / contributor name rows (1 / 8 / 9). Prefer English group when known.
    kept_rows: list[tuple[str, int, str]] = []
    removed_names = 0
    for prompt, group, zh in zh_rows:
        effective_group = en[prompt][0] if prompt in en else group
        if is_name_group(effective_group) or is_name_group(group):
            removed_names += 1
            continue
        kept_rows.append((prompt, group, zh))
    zh_rows = kept_rows
    zh_index = {prompt: i for i, (prompt, _, _) in enumerate(zh_rows)}

    ignored = load_ignore(ignore_path)
    missing = [
        p for p in en
        if p not in zh_index
        and not is_name_group(en[p][0])
        and p not in ignored
        and not is_symbol_or_number_tag(p)
    ]
    # Prefer higher-heat tags first among new ones.
    missing.sort(key=lambda p: en[p][1], reverse=True)
    if limit is not None:
        missing = missing[: max(0, limit)]

    skipped_names = sum(1 for p, (g, _) in en.items() if is_name_group(g))
    print(f"Group updates: {group_updates}")
    print(f"Removed name tags (groups 1/8/9) from zh: {removed_names}")
    print(f"EN name tags skipped (not appended): {skipped_names}")
    print(f"Ignore list: {len(ignored)} entries ({ignore_path})")
    print(f"Missing tags to append: {len(missing)}")

    cache = load_cache(cache_path)
    print(f"Translate cache: {len(cache)} entries ({cache_path})")

    translated: list[tuple[str, int, str]] = []
    failed_batches = 0
    skipped_tags = 0
    if apply_cache:
        # Only apply what is already in the cache. No LLM calls, no new translations.
        cached_hits = [p for p in missing if p in cache]
        print(f"Apply cache: {len(cached_hits)} of {len(missing)} missing tags have a cached translation")
        for prompt in cached_hits:
            group, _ = en[prompt]
            translated.append((prompt, group, cache[prompt]))
    elif missing and no_translate:
        for prompt in missing:
            group, _ = en[prompt]
            zh = cache.get(prompt) or prompt.replace("_", " ")
            translated.append((prompt, group, zh))
    elif missing:
        uncached = [p for p in missing if p not in cache]
        pending = uncached if translate_count is None else uncached[: max(0, translate_count)]
        print(
            f"Translate this run: {len(pending)} "
            f"(uncached missing: {len(uncached)}, cached hits: {len(missing) - len(uncached)})"
        )
        if pending:
            resolved_model = resolve_model(base_url, model)
            print(f"LLM: {base_url}  model={resolved_model}")
        else:
            resolved_model = ""

        for i in range(0, len(pending), batch_size):
            batch = pending[i : i + batch_size]
            done = i + len(batch)
            print(f"  translating {done}/{len(pending)} ...", flush=True)
            try:
                zh_list = translate_batch(
                    batch,
                    base_url=base_url,
                    model=resolved_model,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    retries=retries,
                )
            except Exception as exc:  # noqa: BLE001
                # Bad / malformed LLM output: skip this batch entirely.
                # Nothing is cached or written; these tags stay missing and retry next run.
                failed_batches += 1
                skipped_tags += len(batch)
                print(f"  WARN batch skipped ({len(batch)} tags, not written): {exc}", file=sys.stderr)
                continue
            for prompt, zh in zip(batch, zh_list, strict=True):
                if not has_cjk(zh):
                    # No Chinese characters returned (untranslated / proper noun / symbol):
                    # discard from cache and record in ignore list so it won't loop.
                    if prompt not in ignored:
                        ignored.add(prompt)
                        if not dry_run:
                            append_ignore(ignore_path, prompt)
                    continue
                cache[prompt] = zh
                if not dry_run:
                    append_cache(cache_path, prompt, zh)

        # Only tags that have a translation (cache hit or translated this run) are appended.
        for prompt in missing:
            if prompt not in cache:
                continue
            group, _ = en[prompt]
            translated.append((prompt, group, cache[prompt]))

        if failed_batches:
            print(f"Skipped {failed_batches} failed batch(es), {skipped_tags} tag(es) left missing for next run")

        if translate_count is not None:
            print(f"Cache updated ({len(cache)} entries). Not writing zh CSV; run with --apply-cache when ready.")
            return 0

    new_rows = zh_rows + translated
    print(f"Output rows: {len(new_rows)} (kept {len(zh_rows)} + new {len(translated)})")

    if dry_run:
        print("Dry-run: not writing zh CSV")
        if removed_names:
            print(f"Would remove {removed_names} name-tag zh rows (groups 1/8/9)")
        if translated:
            print("Sample new rows:")
            for row in translated[:10]:
                print(f"  {row[0]},{row[1]},{row[2]}")
        return 0

    backup = zh_path.with_suffix(zh_path.suffix + ".bak")
    if not backup.exists():
        backup.write_bytes(zh_path.read_bytes())
        print(f"Backup: {backup}")
    write_zh(zh_path, new_rows)
    print(f"Wrote {zh_path}")

    if apply_cache:
        archive_and_clear_cache(cache_path)
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Sync / translate danbooru_e621_merged_zh_cn.csv")
    p.add_argument("--en", type=Path, default=DEFAULT_EN, help="English merged CSV")
    p.add_argument("--zh", type=Path, default=DEFAULT_ZH, help="Chinese CSV to update")
    p.add_argument("--base-url", default=DEFAULT_BASE, help="llama.cpp / Llama Chat base URL")
    p.add_argument("--model", default=None, help="Model id (default: first from /v1/models)")
    p.add_argument("--batch-size", type=int, default=20, help="Tags per LLM request")
    p.add_argument("--limit", type=int, default=None, help="Only append/translate first N missing tags")
    p.add_argument("--no-translate", action="store_true", help="Append without calling the LLM")
    p.add_argument("--dry-run", action="store_true", help="Report changes; do not write zh CSV")
    p.add_argument("--temperature", type=float, default=0.2)
    p.add_argument("--max-tokens", type=int, default=1024)
    p.add_argument("--retries", type=int, default=3)
    p.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="JSONL translation cache")
    p.add_argument("--ignore", type=Path, default=DEFAULT_IGNORE, help="Ignore list (one tag per line)")
    p.add_argument(
        "--translate",
        type=int,
        default=None,
        metavar="N",
        help="Translate at most N uncached tags into the cache (does not write zh CSV; run --apply-cache later)",
    )
    p.add_argument(
        "--apply-cache",
        action="store_true",
        help="Append only missing tags that already have a cached translation (no LLM)",
    )
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return sync(
        en_path=args.en,
        zh_path=args.zh,
        base_url=args.base_url,
        model=args.model,
        batch_size=max(1, args.batch_size),
        limit=args.limit,
        no_translate=args.no_translate,
        dry_run=args.dry_run,
        temperature=args.temperature,
        max_tokens=args.max_tokens,
        cache_path=args.cache,
        ignore_path=args.ignore,
        retries=max(1, args.retries),
        translate_count=args.translate,
        apply_cache=args.apply_cache,
    )


if __name__ == "__main__":
    raise SystemExit(main())
