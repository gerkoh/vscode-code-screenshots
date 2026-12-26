#!/usr/bin/env bash
# Opens a throwaway VS Code window (separate profile) with only this extension, snaps a selection,
# and checks the image. It briefly uses the clipboard and puts its text back.
#   ./test/e2e.sh [out.png]     keep the image to look at it
set -euo pipefail
app="${VSCODE_APP:-/Applications/Visual Studio Code.app}"
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/ext" "$tmp/ws" "$tmp/ud/User"
cat > "$tmp/ws/sample.js" <<'JS'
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
E2E_OUT="$tmp/out.json" E2E_PNG="${1:-$tmp/out.png}" E2E_FILE="$tmp/ws/sample.js" \
  "$app/Contents/MacOS/Code" --user-data-dir="$tmp/ud" --extensions-dir="$tmp/ext" \
  --extensionDevelopmentPath="$here" --extensionTestsPath="$here/test/e2e/index.js" \
  --disable-workspace-trust --skip-welcome --skip-release-notes "$tmp/ws" >"$tmp/log" 2>&1 || true
[[ -f "$tmp/out.json" ]] || { echo "no result; VS Code log:"; tail -30 "$tmp/log"; exit 1; }
cat "$tmp/out.json"; echo
grep -q '^  "ok": true' "$tmp/out.json"
