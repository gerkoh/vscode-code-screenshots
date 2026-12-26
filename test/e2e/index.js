// Runs inside the throwaway VS Code window started by test/e2e.sh.
"use strict";
const vscode = require("vscode");
const fs = require("fs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The selection in the HTML VS Code's "copy with syntax highlighting" produces.
function vscodeHtml(text) {
  const colour = (word) => /^(function|const|for|of|if|return)$/.test(word) ? "#569cd6"
    : /^[`"]/.test(word) ? "#ce9178" : /^\d+$/.test(word) ? "#b5cea8" : "#d4d4d4";
  const lines = text.split("\n").map((line) => line === "" ? "<br>" : "<div>"
    + line.replace(/\t/g, "    ").split(/(`[^`]*`|"[^"]*"|\b\w+\b)/).filter(Boolean)
      .map((part) => `<span style="color: ${colour(part)};">${esc(part)}</span>`).join("") + "</div>");
  return `<meta charset='utf-8'><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Menlo, Monaco, 'Courier New', monospace;font-weight: normal;font-size: 12px;line-height: 18px;white-space: pre;">${lines.join("")}</div>`;
}

exports.run = async () => {
  const res = { ok: false };
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(process.env.E2E_FILE));
    const editor = await vscode.window.showTextDocument(doc);
    await sleep(1500); // let the grammar load
    editor.selection = new vscode.Selection(1, 0, 8, 0); // the whole function, tab-indented body
    const api = await vscode.extensions.getExtension("local.code-screenshots").activate();
    const before = await vscode.env.clipboard.readText();

    // 1. the real path. VS Code only copies colours on a real user action, so in this
    //    scripted window the snap is expected to fall back to plain text.
    await vscode.commands.executeCommand("codeScreenshots.snap");
    const real = await api.capture();
    res.real = real && real.info;
    res.clipboardRestored = (await vscode.env.clipboard.readText()) === before;

    // 2. the colour path, with HTML in VS Code's format
    api.useHtml(vscodeHtml(doc.getText(editor.selection)));
    await vscode.commands.executeCommand("codeScreenshots.snap");
    const shot = await api.capture();
    if (!shot) throw new Error("no capture");
    const png = Buffer.from(shot.data, "base64");
    fs.writeFileSync(process.env.E2E_PNG, png);
    res.coloured = shot.info;
    res.ok = !!real && real.info.ok && real.info.lines === 7 && res.clipboardRestored
      && shot.info.ok && shot.info.mode === "html" && shot.info.lines === 7 && shot.info.colors >= 3
      && png.subarray(1, 4).toString() === "PNG";
  } catch (err) {
    res.error = String((err && err.stack) || err);
  }
  fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(res, null, 2));
};
