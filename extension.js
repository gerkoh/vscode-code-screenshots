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
let busy = false;
let snapsRun = 0;
let firstWhy = ""; // test/e2e only: why the first try of the last snap had no colours
let borrowedMs = 0; // test/e2e only: from reading the clipboard to putting it back, last snap
let lastSaveUri;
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
  <span id="status" role="status" aria-live="polite"></span>
</div>
<div id="scroll"><canvas id="shot" width="1" height="1" role="img" aria-label="Code screenshot"></canvas></div>
<script src="${uri("webview.js")}"></script>
</body>
</html>`;
}

// What to write in the image's title bar. Never the full path, which would show your home folder.
function titleFor(document, mode) {
  if (mode === "none") return "";
  const parts = document.uri.path.split("/").filter(Boolean);
  if (document.isUntitled || mode === "file") return parts.slice(-1).join("");
  if (mode === "relative") {
    const relative = vscode.workspace.asRelativePath(document.uri, false).replace(/\\/g, "/");
    if (!path.isAbsolute(relative) && !/^[a-z]+:/i.test(relative)) return relative; // else: outside the workspace
  }
  return parts.slice(-2).join("/"); // "parent", or a file outside the workspace: its folder, then the file
}

// The webview's base64 image as bytes, or null unless it is a PNG of a sane size.
function decodePng(data) {
  if (typeof data !== "string" || data.length > MAX_PNG * 1.4) return null;
  const png = Buffer.from(data, "base64");
  return png.length <= MAX_PNG && png.subarray(0, 8).equals(PNG_MAGIC) ? png : null;
}

async function save(data) {
  const png = decodePng(data);
  if (!png) return;
  const uri = await vscode.window.showSaveDialog({
    filters: { Images: ["png"] },
    defaultUri: lastSaveUri || vscode.Uri.file(path.join(os.homedir(), "Desktop", "code.png")),
  });
  if (!uri) return;
  try {
    await vscode.workspace.fs.writeFile(uri, png);
    lastSaveUri = uri;
  } catch (err) {
    vscode.window.showErrorMessage(`Code Screenshots: couldn't save the image. ${err.message || err}`);
  }
}

async function showPanel(context, live) {
  if (live) return !!panel && panel.visible && ready; // following a selection never opens or moves it
  if (panel) {
    panel.reveal(panel.viewColumn, true); // where it already is, not a new column
  } else {
    const media = vscode.Uri.joinPath(context.extensionUri, "media");
    ready = false;
    panel = vscode.window.createWebviewPanel(
      "codeScreenshots", "Code Screenshot",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      // kept alive in a background tab, so the image is still there when you come back
      { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true });
    panel.iconPath = { light: vscode.Uri.joinPath(media, "camera-light.svg"), dark: vscode.Uri.joinPath(media, "camera-dark.svg") };
    panel.onDidDispose(() => { panel = undefined; ready = false; });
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
  return ready && !!panel;
}

// live: redrawing for a new selection while the panel is showing, so it stays quiet and in place
async function snap(context, live = false) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    if (!live) vscode.window.showInformationMessage("Code Screenshots: select some code first.");
    return;
  }
  const text = editor.document.getText(editor.selection);
  if (text.length > MAX_TEXT) {
    if (!live) vscode.window.showWarningMessage("Code Screenshots: the selection is too long to snap.");
    return;
  }
  if (live && !(await showPanel(context, true))) return;
  if (busy) return; // a second snap would save the first one's copy as "your clipboard"
  busy = true;
  snapsRun++;
  firstWhy = "";
  try {
    const settings = vscode.workspace.getConfiguration("codeScreenshots", editor.document.uri);
    const ligatures = vscode.workspace.getConfiguration("editor", editor.document.uri).get("fontLigatures", false);
    const cfg = {
      backgroundColor: String(settings.get("backgroundColor", "#abb8c3")),
      padding: Number(settings.get("padding", 48)),
      showLineNumbers: settings.get("showLineNumbers", true) === true,
      showWindowControls: settings.get("showWindowControls", true) === true,
      startLine: settings.get("realLineNumbers", true) === true ? editor.selection.start.line + 1 : 1,
      tabSize: Number(editor.options.tabSize) || 4,
      ligatures: ligatures !== false,
      title: titleFor(editor.document, String(settings.get("title", "relative"))),
    };

    // VS Code has no API for token colours, so borrow the clipboard and put its text back after.
    const started = Date.now();
    const before = await vscode.env.clipboard.readText();
    let borrowed = false;
    const giveBack = async () => {
      if (!borrowed) return;
      borrowed = false;
      await vscode.env.clipboard.writeText(before);
      borrowedMs = Date.now() - started;
    };
    try {
      // Now and then the copy arrives without colours, so try once more before settling for plain
      // text. Plain-text files and multiple selections never have colours.
      const tries = editor.document.languageId === "plaintext" || editor.selections.length > 1 ? 1 : 2;
      for (let i = 0; i < tries; i++) {
        // the copy acts on whichever input has the keyboard, which may be a chat or search box;
        // when following a selection, the editor you are selecting in already has it
        if (!live) await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
        borrowed = true;
        await vscode.commands.executeCommand("editor.action.clipboardCopyWithSyntaxHighlightingAction");
        if (!(await showPanel(context, live))) {
          if (!live) vscode.window.showErrorMessage("Code Screenshots: the preview did not load.");
          return;
        }
        const pasted = waitFor("pasted", 1000);
        const rendered = waitFor("rendered", 3000);
        panel.webview.postMessage({ type: "render", text, cfg });
        await pasted;
        await giveBack(); // as soon as the panel has read the copy, before it draws
        const reply = await rendered;
        if (!reply || !reply.info || reply.info.mode === "html") break;
        firstWhy = firstWhy || reply.info.why;
      }
    } finally {
      await giveBack();
    }
  } finally {
    busy = false;
  }
}

function activate(context) {
  // While the panel is showing, redraw when you select something else with the keyboard or mouse.
  let followTimer;
  const follow = (event) => {
    const kinds = vscode.TextEditorSelectionChangeKind;
    if (!panel || !panel.visible || (event.kind !== kinds.Keyboard && event.kind !== kinds.Mouse)) return;
    const editor = event.textEditor;
    if (editor !== vscode.window.activeTextEditor || editor.selection.isEmpty) return;
    if (!vscode.workspace.getConfiguration("codeScreenshots", editor.document.uri).get("followSelection", true)) return;
    clearTimeout(followTimer);
    const run = () => {
      if (busy) followTimer = setTimeout(run, 150);
      else snap(context, true).catch(() => {});
    };
    followTimer = setTimeout(run, 300); // once the selection has settled
  };
  context.subscriptions.push(
    vscode.commands.registerCommand("codeScreenshots.snap", () => snap(context)),
    vscode.window.onDidChangeTextEditorSelection(follow),
    { dispose: () => { clearTimeout(followTimer); if (panel) panel.dispose(); } });
  if (context.extensionMode !== vscode.ExtensionMode.Test) return undefined;
  // test/e2e only: the PNG currently shown (base64) with what was drawn, and the save check
  return {
    decodePng,
    snapsRun: () => snapsRun,
    busy: () => busy,
    firstWhy: () => firstWhy,
    borrowedMs: () => borrowedMs,
    capture: async () => {
      if (!panel || !ready) return null;
      const reply = waitFor("captured", 5000);
      panel.webview.postMessage({ type: "capture" });
      return reply;
    },
  };
}

module.exports = { activate };
