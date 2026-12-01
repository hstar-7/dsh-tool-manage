#!/usr/bin/env bash
# Documentation checks for the project knowledge layer.
#
# Checks: frontmatter and required fields, per-doc budget, total doc count,
# relative Markdown links, the single-index rows, and the AGENTS.md doc tree.
# The script is dependency-free; run it from the repository root:
#
#   bash scripts/check-docs.sh
#
# Set BUDGET_BYTES to a smaller value to exercise a failure path.
set -euo pipefail

DOCS="${DOCS:-docs}"
INDEX="${INDEX:-AGENTS.md}"
BUDGET_BYTES="${BUDGET_BYTES:-10240}"
MAX_DOCS="${MAX_DOCS:-50}"
MAX_INDEX_ROWS="${MAX_INDEX_ROWS:-50}"
KIND_ENUM="${KIND_ENUM:-decision|registry|domain|environment|external|index}"

fail=0
note() { printf '%s\n' "$*"; }
bad() { printf 'FAIL: %s\n' "$*" >&2; fail=$((fail + 1)); }

[ -d "$DOCS" ] || { bad "missing docs directory: $DOCS"; exit 1; }
[ -f "$INDEX" ] || { bad "missing entry index: $INDEX"; exit 1; }
[ -f "$DOCS/decisions/registry.md" ] || bad "missing docs/decisions/registry.md"
[ -f "$DOCS/_gaps.md" ] || bad "missing docs/_gaps.md"

fm_field() {
  awk -v k="$2" '
    /^---[[:space:]]*$/ { if (fm) exit; fm=1; next }
    fm {
      line=$0
      if (index(line, k ":") == 1) { sub("^" k ":[ ]*", "", line); print line; exit }
    }
  ' "$1"
}

fm_list() {
  awk -v k="$2" '
    /^---[[:space:]]*$/ { if (fm) exit; fm=1; next }
    fm {
      if ($0 ~ "^" k ":") { in_list=1; next }
      if (in_list && $0 ~ /^[[:space:]]+-[[:space:]]+/) {
        line=$0
        sub(/^[[:space:]]+-[[:space:]]+/, "", line)
        print line
        next
      }
      if (in_list && $0 !~ /^[[:space:]]*$/) in_list=0
    }
  ' "$1"
}

count=0
while IFS= read -r d; do
  count=$((count + 1))

  bytes=$(wc -c < "$d")
  if [ "$bytes" -gt "$BUDGET_BYTES" ]; then
    bad "$d is ${bytes} bytes, over the ${BUDGET_BYTES}-byte budget"
  fi

  if [ "$(head -n 1 "$d")" != "---" ]; then
    bad "$d: missing frontmatter"
    continue
  fi

  kind=$(fm_field "$d" kind)
  status=$(fm_field "$d" status)
  owner=$(fm_field "$d" owner)
  checked=$(fm_field "$d" last_check)

  [ -n "$kind" ] || bad "$d: missing kind"
  if [ -n "$kind" ] && ! printf '%s' "$kind" | grep -Eq "^($KIND_ENUM)$"; then
    bad "$d: kind '$kind' is not in $KIND_ENUM"
  fi
  [ -n "$status" ] || bad "$d: missing status"
  [ -n "$owner" ] || bad "$d: missing owner"
  if ! printf '%s' "$checked" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'; then
    bad "$d: last_check must be YYYY-MM-DD (got '$checked')"
  fi

  if [ -z "$(fm_list "$d" answers)" ]; then
    bad "$d: missing answers list"
  fi

  sources="$(fm_list "$d" sources)"
  if [ -z "$sources" ]; then
    bad "$d: missing sources list"
  fi
  while IFS= read -r src; do
    [ -n "$src" ] || continue
    case "$src" in
      http://* | https://* | cmd:* | 未验证) continue ;;
    esac
    if [ ! -e "$src" ]; then
      bad "$d: source does not exist: $src"
    fi
  done <<< "$sources"

  while IFS= read -r link; do
    [ -n "$link" ] || continue
    case "$link" in
      http://* | https://* | '#'*) continue ;;
    esac
    path="${link%%#*}"
    [ -n "$path" ] || continue
    if [ ! -e "$(dirname "$d")/$path" ] && [ ! -e "$path" ]; then
      bad "$d: broken relative link: $link"
    fi
  done < <(grep -oE '\]\([^)]+\.md\)' "$d" | sed -E 's/^\]\(//; s/\)$//')
done < <(find "$DOCS" -name '*.md' -type f | sort)

if [ "$count" -gt "$MAX_DOCS" ]; then
  bad "docs count ${count} exceeds MAX_DOCS=${MAX_DOCS}"
fi

index_rows=$(grep -c '^|' "$INDEX" || true)
if [ "$index_rows" -lt 5 ]; then
  bad "$INDEX: expected at least 5 table rows (header + separator + entries), found ${index_rows}"
fi
if [ "$index_rows" -gt "$MAX_INDEX_ROWS" ]; then
  bad "$INDEX: ${index_rows} table rows exceeds MAX_INDEX_ROWS=${MAX_INDEX_ROWS}"
fi

actual="$(find "$DOCS" -name '*.md' -type f | sort)"
listed="$(grep -oE 'docs/[A-Za-z0-9_./-]+\.md' "$INDEX" | sort -u || true)"
if [ -z "$listed" ]; then
  bad "$INDEX: doc tree lists no docs/*.md paths"
else
  while IFS= read -r d; do
    [ -n "$d" ] || continue
    if ! grep -Fxq "$d" <<< "$listed"; then
      bad "$INDEX: doc tree is missing $d"
    fi
  done <<< "$actual"
  while IFS= read -r d; do
    [ -n "$d" ] || continue
    if [ ! -f "$d" ]; then
      bad "$INDEX: doc tree lists a missing file: $d"
    fi
  done <<< "$listed"
fi

note "docs=${count} budget=${BUDGET_BYTES} max_docs=${MAX_DOCS} index_rows=${index_rows}"
if [ "$fail" -gt 0 ]; then
  note "FAIL: ${fail} problem(s)"
  exit 1
fi
note "Docs checks passed."
