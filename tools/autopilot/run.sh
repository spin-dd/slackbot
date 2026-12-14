#!/usr/bin/env bash
# spec-loop の autopilot を長期トークンで回すための包み（HANDOFF.md の手順 1〜6 をまとめたもの）。
#
#   tools/autopilot/run.sh token          長期トークンを登録する（初回だけ。claude setup-token の出力を貼る）
#   tools/autopilot/run.sh chat           長期トークンで対話の claude を起動する（要求・仕様の続きと autopilot の線を決める）
#   tools/autopilot/run.sh loop           外側のループを回す（台帳が running の間）
#   tools/autopilot/run.sh status         台帳の状態と、止まった理由・次にすることを出す
#   tools/autopilot/run.sh resume         台帳を running に戻してからループを回す（next を済ませた後）
#
# 環境変数で変えられるもの:
#   AUTOPILOT_ACCOUNT  長期トークンのアカウント名（既定 alt）
#   AUTOPILOT_VERSION  正本の版（既定 1）
#   AUTOPILOT_MAX_USD  ループの費用の上限（既定 50。none で上限なし）
#   AUTOPILOT_MODEL    外側のループが起こす claude のモデル（既定 opus。アカウントの既定のモデルに任せない）
#
# どのサブコマンドも、最初に build/autopilot/settings.json を今の spec-loop の場所で作り直す
# （プラグインを更新しても作り直しを忘れないため）。外側のループも、claude を起こすたびに
# run.sh _launch を通して作り直す（回している途中にプラグインが更新されても権限が当たるように）。
set -euo pipefail

ACCOUNT="${AUTOPILOT_ACCOUNT:-alt}"
VERSION="${AUTOPILOT_VERSION:-1}"
MAX_USD="${AUTOPILOT_MAX_USD:-50}"
MODEL="${AUTOPILOT_MODEL:-opus}"

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$ROOT"

latest() { ls -d "$HOME"/.claude/plugins/cache/claude-code-setup/"$1"/*/ 2>/dev/null | sort -V | tail -1; }
DL_ROOT="$(latest dev-loop)"; SL_ROOT="$(latest spec-loop)"
[ -n "$DL_ROOT" ] || { echo "dev-loop プラグインが見つからない（長期トークンの起動口が要る）" >&2; exit 2; }
[ -n "$SL_ROOT" ] || { echo "spec-loop プラグインが見つからない" >&2; exit 2; }
LAUNCH="$DL_ROOT/skills/dev-loop/scripts/launch-with-long-token.sh"
SL="${SL_ROOT%/}/scripts"
SETTINGS="$ROOT/build/autopilot/settings.json"

make_settings() {
  mkdir -p "$(dirname "$SETTINGS")"
  sed "s|@SPEC_LOOP_ROOT@|${SL_ROOT%/}|g" "$ROOT/tools/autopilot/settings.template.json" > "$SETTINGS"
  # spec-loop のスクリプトは scaffold.py を除いて 1 本ずつ許可する（前方一致の 1 行では点検に当たらず、
  # 点検の一覧に無いスクリプトもある）。回している途中にプラグインが更新されると、次の起動は新しい版の
  # スクリプトを呼ぶので、インストールされているすべての版を許可し、どの版の scaffold.py も拒む。
  # 連携の照合先（~/Projects/refs）の git -C も許可する（最後のコミットの日付を取る）。
  python3 - "$SETTINGS" "$(dirname "${SL_ROOT%/}")" "$HOME/Projects/refs" "$ROOT" <<'PY'
import json, pathlib, sys
path, versions, refs, root = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4]
d = json.load(open(path))
allow, deny = d["permissions"]["allow"], d["permissions"]["deny"]
for scripts in sorted(versions.glob("*/scripts")):
    for f in sorted(scripts.iterdir()):
        if f.name == "scaffold.py":
            rule = f"Bash(python3 {f}:*)"
            if rule not in deny:
                deny.append(rule)
        elif f.suffix in (".py", ".mjs"):
            allow.append(f"Bash({'node' if f.suffix == '.mjs' else 'python3'} {f}:*)")
allow.append(f"Bash(git -C {refs}/:*)")
# エージェントは git -C <正本> <操作> の形でも打つ。許可している git の操作だけを、正本を名指した形でも許す
# （git -C <正本>:* のように広げると、deny の git push --force などに当たらなくなるので広げない）。
for sub in ("status", "diff", "log", "show", "switch", "pull", "add", "commit", "push", "restore",
            "checkout HEAD --", "checkout --", "branch --list", "rev-parse"):
    allow.append(f"Bash(git -C {root} {sub}:*)")
for bad in ("tag", "push --tags", "push --follow-tags", "push --force", "push -f", "reset --hard"):
    deny.append(f"Bash(git -C {root} {bad}:*)")
json.dump(d, open(path, "w"), ensure_ascii=False, indent=2)
PY
}

need_token() {
  if ! bash "$LAUNCH" --account "$ACCOUNT" --status >/dev/null 2>&1; then
    echo "長期トークン（--account $ACCOUNT）が登録されていない。先に: $0 token" >&2
    exit 2
  fi
}

ledger() { python3 "$SL/autopilot-ledger.py" "$@"; }

need_ledger() {
  set +e; ledger status "$VERSION" >/dev/null 2>&1; local code=$?; set -e
  case $code in
    0) ;;
    3) echo "台帳が stopped。$0 status で next を見て済ませ、$0 resume で再開する" >&2; exit 3 ;;
    5) echo "台帳は done（仕様レビューを抜けた）。回すものは無い" >&2; exit 0 ;;
    *) echo "台帳が無いか読めない。先に $0 chat で /spec-loop:autopilot $VERSION を起動して線を決める" >&2; exit 4 ;;
  esac
}

run_loop() {
  need_token
  need_ledger
  echo "spec-loop: $SL_ROOT"
  local cap=()
  if [ "$MAX_USD" = none ]; then
    echo "アカウント: $ACCOUNT ／ 版: $VERSION ／ 費用の上限: なし"
  else
    echo "アカウント: $ACCOUNT ／ 版: $VERSION ／ 費用の上限: \$$MAX_USD"
    cap=(--max-total-usd "$MAX_USD")
  fi
  exec caffeinate -i python3 "$SL/autopilot-loop.py" "$VERSION" \
    --claude "bash $ROOT/tools/autopilot/run.sh _launch" \
    ${cap[@]+"${cap[@]}"} \
    -- --settings "$SETTINGS"
}

make_settings

case "${1:-}" in
  token)
    echo "別のタブで 'claude setup-token' を打ち、表示されたトークンを貼る"
    bash "$LAUNCH" --account "$ACCOUNT" --store-token
    bash "$LAUNCH" --account "$ACCOUNT" --status
    ;;
  chat)
    need_token
    echo "起動したら /status で 'Auth token: CLAUDE_CODE_OAUTH_TOKEN' を確かめる"
    exec bash "$LAUNCH" --account "$ACCOUNT" --settings "$SETTINGS"
    ;;
  loop)
    run_loop
    ;;
  _launch)
    # 外側のループが claude を起こすときの口（人は打たない）。上の make_settings で、起こすたびに
    # settings を今インストールされている spec-loop で作り直してから、長期トークンで起動する。
    # モデルもここで渡す（トークンのアカウントの既定のモデルに任せると、入れ替えたときに周の途中で書き手が変わる）。
    # 起こすたびにここを通るので、回している途中に変えても次の起動から当たる。
    shift
    exec bash "$LAUNCH" --account "$ACCOUNT" --model "$MODEL" "$@"
    ;;
  status)
    ledger status "$VERSION" || true
    ;;
  resume)
    ledger set "$VERSION" status=running reason= next=
    run_loop
    ;;
  *)
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
