# Tag ZH Sync

Sync `data/danbooru_e621_merged_zh_cn.csv` against `data/danbooru_e621_merged.csv`:

1. Update **category / group** when the English CSV changed it  
2. **Remove** artist / contributor name tags (groups `1` / `8` / `9`) from the zh CSV — no translation  
3. **Append** other tags missing from the Chinese CSV  
4. Translate new tags with a local **llama.cpp** OpenAI-compatible server  
   (default [Llama Chat](http://127.0.0.1:58080/) → `/v1/chat/completions`)

Uses only the Python standard library.

## Run

From the repo root (llama server already running on `58080`):

```bat
python scripts/python/tag-zh-sync/sync_zh_tags.py --dry-run --limit 20
python scripts/python/tag-zh-sync/sync_zh_tags.py --limit 100
python scripts/python/tag-zh-sync/sync_zh_tags.py
```

Useful flags:

| Flag | Meaning |
|------|---------|
| `--dry-run` | Print plan / samples; do not write the zh CSV |
| `--limit N` | Only process the first N missing tags (by English heat) |
| `--no-translate` | Append with cached / underscore→space text; skip LLM |
| `--base-url` | Default `http://127.0.0.1:58080` |
| `--batch-size` | Tags per LLM call (default `20`) |
| `--cache` | JSONL cache (default `.translate_cache.jsonl` next to the script) |
| `--translate N` | Translate at most N uncached tags into the cache only (does **not** write zh CSV; run `--apply-cache` when ready) |
| `--apply-cache` | Append only missing tags that already have a cached translation; no LLM calls. Before writing, duplicate zh rows are removed (first kept). After a successful write, the cache is archived to a timestamped `.bak.jsonl` copy and cleared |

Examples:

```bat
python scripts/python/tag-zh-sync/sync_zh_tags.py --translate 200
python scripts/python/tag-zh-sync/sync_zh_tags.py --apply-cache
```

First real write creates `danbooru_e621_merged_zh_cn.csv.bak` once.

## Cache bracket fixer

`fix_cache_brackets.py` checks only the `zh` field of `.translate_cache.jsonl` and fixes rows that are missing a **right** bracket. It never changes the zh CSV.

```bat
python scripts/python/tag-zh-sync/fix_cache_brackets.py                 # list only
python scripts/python/tag-zh-sync/fix_cache_brackets.py --review        # y / e / n / q per row
python scripts/python/tag-zh-sync/fix_cache_brackets.py --apply         # append all missing ）
python scripts/python/tag-zh-sync/fix_cache_brackets.py --drop-identical  # delete rows where zh == prompt
```

- Only "more `（`/`(` than `）`/`)`" rows are changed (appends `）`, or `)` for ASCII openers).  
- Rows with an extra right bracket are only counted, not changed.  
- `--drop-identical` removes only exact matches (`prompt` == `zh` after trimming); deleted tags are re-translated on the next sync run.  
- A `.bak-brackets` backup of the cache is created once before the first write.

## Notes

- Groups **1 / 8 / 9** (Danbooru artist, E621 artist, contributor) are proper names: never translated, never appended, and any existing zh rows for them are deleted.  
- Missing tags are appended in English **heat** order (popular first).  
- Existing zh row order is preserved; only the group field is rewritten when it drifts.  
- Translations are cached in JSONL so interrupted runs can resume.
- If the LLM returns a malformed batch (wrong count / unparsable), that batch is **skipped**: nothing is cached or written for those tags, so they stay missing and are retried on the next run.
