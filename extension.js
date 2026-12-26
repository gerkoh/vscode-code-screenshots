// Code Screenshots: draws the selected code on a canvas in a webview panel.
// The colours come from VS Code's own "copy with syntax highlighting", read back by the webview.
// No npm packages, no network; the webview may only load the two files in media/.
"use strict";
const vscode = require("vscode");
const os = require("os");
const path = require("path");

const MAX_TEXT = 200000; // characters
const MAX_PNG = 50 * 1024 * 1024; // bytes
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let panel;
let ready = false;
let lastSaveUri;
let testHtml; // test/e2e only: HTML to draw instead of reading the clipboard
const waiters = new Map();

// Resolves with the next message of this type from the webview, or null after `ms`.
function waitFor(type, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiters.delete(type); resolve(null); }, ms);
    waiters.set(type, (msg) => { clearTimeout(timer); waiters.delete(type); resolve(msg); });
  });
}

function html(webview, media) {
  const uri = (file) => webview.asWebviewUri(vscode.Uri.joinPath(media, file));
  const csp = `default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource};`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${uri("webview.css")}">
<title>Code Screenshot</title>
</head>
<body>
<div id="bar">
  <button id="copy" disabled>Copy image</button>
  <button id="save" disabled>Save…</button>
  <span id="status"></span>
</div>
<div id="scroll"><canvas id="shot" width="1" height="1"></canvas></div>
<script src="${uri("webview.js")}"></script>
</body>
</html>`;
}

async function save(data) {
  if (typeof data !== "string" || data.length > MAX_PNG * 1.4) return;
  const png = Buffer.from(data, "base64");
  if (png.length > MAX_PNG || !png.subarray(0, 8).equals(PNG_MAGIC)) return;
  const uri = await vscode.window.showSaveDialog({
    filters: { Images: ["png"] },
    defaultUri: lastSaveUri || vscode.Uri.file(path.join(os.homedir(), "Desktop", "code.png")),
  });
  if (!uri) return;
  lastSaveUri = uri;
  await vscode.workspace.fs.writeFile(uri, png);
}

async function showPanel(context) {
  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside, true);
  } else {
    const media = vscode.Uri.joinPath(context.extensionUri, "media");
    ready = false;
    panel = vscode.window.createWebviewPanel(
      "codeScreenshots", "📸 Code Screenshot",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [media] });
    panel.onDidDispose(() => { panel = undefined; ready = false; });
    // a hidden webview is unloaded; it says "ready" again when it comes back
    panel.onDidChangeViewState(() => { if (panel && !panel.visible) ready = false; });
    panel.webview.onDidReceiveMessage((msg) => {
      if (!msg || typeof msg.type !== "string") return;
      if (msg.type === "ready") ready = true;
      if (msg.type === "save") save(msg.data);
      const waiter = waiters.get(msg.type);
      if (waiter) waiter(msg);
    });
    panel.webview.html = html(panel.webview, media);
  }
  if (!ready) await waitFor("ready", 5000);
  return ready;
}

async function snap(context) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    vscode.window.showInformationMessage("Code Screenshots: select some code first.");
    return;
  }
  const text = editor.document.getText(editor.selection);
  if (text.length > MAX_TEXT) {
    vscode.window.showWarningMessage("Code Screenshots: the selection is too long to snap.");
    return;
  }
  const settings = vscode.workspace.getConfiguration("codeScreenshots", editor.document.uri);
  const cfg = {
    backgroundColor: String(settings.get("backgroundColor", "#abb8c3")),
    padding: Number(settings.get("padding", 48)),
    showLineNumbers: settings.get("showLineNumbers", true) === true,
    showWindowControls: settings.get("showWindowControls", true) === true,
    startLine: settings.get("realLineNumbers", false) === true ? editor.selection.start.line + 1 : 1,
    tabSize: Number(editor.options.tabSize) || 4,
  };

  // VS Code has no API for token colours, so borrow the clipboard and put its text back after.
  const before = await vscode.env.clipboard.readText();
  // Now and then the copy arrives without colours, so try once more before settling for plain text.
  const tries = editor.document.languageId === "plaintext" ? 1 : 2;
  try {
    for (let i = 0; i < tries; i++) {
      await vscode.commands.executeCommand("editor.action.clipboardCopyWithSyntaxHighlightingAction");
      if (!(await showPanel(context))) {
        vscode.window.showErrorMessage("Code Screenshots: the preview did not load.");
        return;
      }
      const rendered = waitFor("rendered", 3000);
      panel.webview.postMessage({ type: "render", text, cfg, html: testHtml });
      const reply = await rendered;
      if (!reply || !reply.info || reply.info.mode === "html") break;
    }
  } finally {
    await vscode.env.clipboard.writeText(before);
  }
}

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand("codeScreenshots.snap", () => snap(context)));
  // used by test/e2e only: the PNG currently shown, as base64, plus what was drawn
  return {
    useHtml: (html) => { testHtml = html; },
    capture: async () => {
      if (!panel || !ready) return null;
      const reply = waitFor("captured", 5000);
      panel.webview.postMessage({ type: "capture" });
      return reply;
    },
  };
}

module.exports = { activate };
