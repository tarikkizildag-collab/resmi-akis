#!/usr/bin/env bash
# Veri klasörünü "data" dalına tek commit olarak kaydeder (geçmiş şişmez; yalnızca değişen dosyalar gider).
set -euo pipefail
cd "${DATA_DIR:-data}"
if [ ! -d .git ]; then git init -q -b data; fi
git config user.name "resmi-akis-bot"
git config user.email "actions@users.noreply.github.com"
git add -A
msg="veri $(date -u +%FT%TZ)"
if git rev-parse -q --verify HEAD >/dev/null; then git commit -q --amend --allow-empty -m "$msg"; else git commit -q -m "$msg"; fi
for i in 1 2 3; do
  if git push -q -f "https://x-access-token:${GH_TOKEN}@github.com/${GH_REPO}.git" HEAD:data; then git rev-parse HEAD; exit 0; fi
  sleep $((i * 4))
done
exit 1
