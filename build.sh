#!/usr/bin/env bash
# Package a .vsix (no vsce/npm needed) and install it.
#   ./build.sh            build + install into the default profile
#   ./build.sh --no-install
# Needs: zip and VS Code's `code` CLI. Run ./test/e2e.sh first to check it end to end.
set -euo pipefail
cd "$(dirname "$0")"

app="${VSCODE_APP:-/Applications/Visual Studio Code.app}"
code_cli="${CODE:-}"
if [[ -z "$code_cli" ]]; then
  if command -v code >/dev/null 2>&1; then code_cli=code
  elif [[ -x "$app/Contents/Resources/app/bin/code" ]]; then code_cli="$app/Contents/Resources/app/bin/code"
  fi
fi

ver=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)
out="code-screenshots-$ver.vsix"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/extension"
cp -R package.json README.md LICENSE extension.js media "$tmp/extension/"
mv "$tmp/extension/LICENSE" "$tmp/extension/LICENSE.txt"
cat > "$tmp/extension.vsixmanifest" <<XML
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="code-screenshots" Version="$ver" Publisher="local"/>
    <DisplayName>Code Screenshots (local)</DisplayName>
    <Description xml:space="preserve">Turn the selected code into an image</Description>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.75.0"/>
    </Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
  </Assets>
</PackageManifest>
XML
cat > "$tmp/[Content_Types].xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".css" ContentType="text/css"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
XML
rm -f ./*.vsix
(cd "$tmp" && zip -qr - '[Content_Types].xml' extension.vsixmanifest extension) > "$out"
echo "built $out"

[[ "${1:-}" == "--no-install" ]] && exit 0
[[ -n "$code_cli" ]] || { echo "VS Code CLI not found; set CODE=/path/to/code or install $out manually" >&2; exit 1; }
"$code_cli" --install-extension "$PWD/$out" --force 2>&1 | grep -v -e DEP0169 -e trace-deprecation
echo 'Now run "Developer: Reload Window" in VS Code.'
