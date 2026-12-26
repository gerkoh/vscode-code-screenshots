#!/usr/bin/env bash
# Opens a throwaway VS Code window (separate profile) with only this extension and drives it with
# real key presses and clicks: snap with colours, Copy image, plain text, the command palette, a
# selection that is too big, a double snap and the Save check. It uses the clipboard while it runs and puts your text back after.
#   ./test/e2e.sh [out.png]     keep the first image to look at it
#   E2E_SETTINGS='{"workbench.colorTheme":"..."}' E2E_EXTENSIONS="/path/to/theme-extension" ./test/e2e.sh
# Needs macOS and Node 22+ (or it uses VS Code's own).
set -euo pipefail
app="${VSCODE_APP:-/Applications/Visual Studio Code.app}"
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/ext" "$tmp/ws/src/app" "$tmp/ud/User" "$tmp/steps"
echo '[{"key":"f8","command":"codeScreenshots.snap","when":"editorTextFocus"}]' > "$tmp/ud/User/keybindings.json"
[[ -n "${E2E_SETTINGS:-}" ]] && echo "$E2E_SETTINGS" > "$tmp/ud/User/settings.json"
for e in ${E2E_EXTENSIONS:-}; do ln -s "$e" "$tmp/ext/"; done
cat > "$tmp/ws/src/app/sample.js" <<'JS'
// sample for the end-to-end test
function greet(names) {
	const out = [];
	for (const name of names) {
		if (name.length > 3) out.push(`hello, ${name}!`);
	}

	return out.join("\n");
}

console.log(greet(["Ada", "Grace"]));
JS
printf 'first line of notes\nsecond line of notes\nthird\n' > "$tmp/ws/notes.txt"
for i in $(seq 1 1000); do echo "const value$i = $i;"; done > "$tmp/ws/big.js"

port=$((20000 + RANDOM % 20000))
E2E_OUT="$tmp/out.json" E2E_PNG="${1:-$tmp/out.png}" E2E_WS="$tmp/ws" E2E_DIR="$tmp/steps" \
  "$app/Contents/MacOS/Code" --remote-debugging-port="$port" --user-data-dir="$tmp/ud" --extensions-dir="$tmp/ext" \
  --extensionDevelopmentPath="$here" --extensionTestsPath="$here/test/e2e/index.js" \
  --disable-workspace-trust --skip-welcome --skip-release-notes "$tmp/ws" >"$tmp/log" 2>&1 &
code_pid=$!
if node -e 'process.exit(typeof WebSocket === "function" ? 0 : 1)' 2>/dev/null; then
  node "$here/test/e2e/drive.mjs" "$port" "$tmp/steps" &
else
  ELECTRON_RUN_AS_NODE=1 "$app/Contents/MacOS/Code" "$here/test/e2e/drive.mjs" "$port" "$tmp/steps" &
fi
drive_pid=$!
# gives up after 90 s; its output is closed so a pipe reading this script doesn't wait for it
( sleep 90; touch "$tmp/steps/done"; kill "$code_pid" 2>/dev/null ) >/dev/null 2>&1 & watchdog=$!
wait "$code_pid" 2>/dev/null || true
touch "$tmp/steps/done"; wait "$drive_pid" 2>/dev/null || true
kill "$watchdog" 2>/dev/null || true
[[ -f "$tmp/out.json" ]] || { echo "no result; VS Code log:"; tail -30 "$tmp/log"; exit 1; }
cat "$tmp/out.json"; echo
grep -q '^  "ok": true' "$tmp/out.json"
