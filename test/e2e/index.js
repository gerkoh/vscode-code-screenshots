// Runs inside the throwaway VS Code window started by test/e2e.sh. Real key presses and clicks
// come from test/e2e/drive.mjs, which this asks through files in E2E_DIR.
"use strict";
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const dir = process.env.E2E_DIR;
const MARK = "code-screenshots e2e"; // stands in for "what you had on the clipboard"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, ms = 5000) {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const value = await check();
    if (value || Date.now() > end) return value || null;
  }
}

let asked = 0;
async function ask(action) {
  const n = ++asked;
  fs.writeFileSync(path.join(dir, `req-${n}`), action);
  const ack = path.join(dir, `ack-${n}`);
  if (!(await until(() => fs.existsSync(ack), 10000))) throw new Error(`driver did not answer: ${action}`);
  const answer = fs.readFileSync(ack, "utf8");
  if (answer !== "ok") throw new Error(`${action}: ${answer}`);
}

exports.run = async () => {
  const checks = {};
  const res = { ok: false, checks, tries: [] };
  const yours = await vscode.env.clipboard.readText();
  try {
    const file = (name) => vscode.Uri.file(path.join(process.env.E2E_WS, name));
    const code = await vscode.workspace.openTextDocument(file("src/app/sample.js"));
    const notes = await vscode.workspace.openTextDocument(file("notes.txt"));
    const editor = await vscode.window.showTextDocument(code, vscode.ViewColumn.One);
    await sleep(1500); // let the grammar load
    const api = await vscode.extensions.getExtension("local.code-screenshots").activate();
    await vscode.env.clipboard.writeText(MARK);
    const clipboardBack = () => until(async () => (await vscode.env.clipboard.readText()) === MARK, 3000);

    let count = 0;
    const snap = async (how = "key") => {
      const ran = api.snapsRun();
      await ask(how);
      // the whole snap, retry included
      if (!(await until(() => api.snapsRun() > ran && !api.busy(), 10000))) throw new Error("the snap never ran");
      const shot = await api.capture();
      if (!shot || !shot.info || shot.info.count === count) throw new Error("the snap never drew");
      res.tries.push(shot.info.count - count); // 2: the first copy came without colours
      count = shot.info.count;
      return shot;
    };
    await ask("hello"); // the driver connects and marks the window focused
    await sleep(500);

    // 1. a real key press snaps the selection with the theme's colours
    editor.selection = new vscode.Selection(1, 0, 8, 0); // the whole function, tab-indented body
    let shot = await snap();
    fs.writeFileSync(process.env.E2E_PNG, Buffer.from(shot.data, "base64"));
    res.first = shot.info;
    res.firstWhy = api.firstWhy();
    checks.titleIsPathFromWorkspaceFolder = shot.info.title === "src/app/sample.js";
    checks.numbersLinesAsInTheFile = shot.info.startLine === 2;
    checks.colours = shot.info.ok && shot.info.mode === "html" && shot.info.lines === 7 && shot.info.colors >= 3;
    checks.clipboardPutBack = !!(await clipboardBack());

    // 2. a real click on "Copy image" puts a PNG on the clipboard
    await ask("click #copy");
    const kinds = () => cp.execFileSync("/usr/bin/osascript", ["-e", "clipboard info"]).toString();
    checks.copyImage = !!(await until(() => /PNGf/.test(kinds()), 4000));
    res.copyStatus = (await api.capture()).status; // "Copied.", or why not
    if (!checks.copyImage) res.clipboardKinds = kinds().trim();
    await vscode.env.clipboard.writeText(MARK);

    // 3. a plain-text file, opened over the panel: the panel comes back, drawn without colours
    const plain = await vscode.window.showTextDocument(notes, { viewColumn: vscode.ViewColumn.Two, preview: false });
    plain.selection = new vscode.Selection(0, 0, 2, 0);
    shot = await snap();
    const front = vscode.window.tabGroups.all.map((g) => g.activeTab && g.activeTab.label).join(" | ");
    checks.plainText = shot.info.ok && shot.info.mode === "plain" && shot.info.lines === 2;
    checks.panelComesBack = /Code Screenshot/.test(front) || front;
    checks.clipboardPutBackAgain = !!(await clipboardBack());

    // 4. back in the code, from the command palette: a different selection replaces the image
    const again = await vscode.window.showTextDocument(code, vscode.ViewColumn.One);
    again.selection = new vscode.Selection(2, 0, 5, 0);
    shot = await snap("palette Code Screenshots: Snap Selection");
    checks.fromCommandPalette = shot.info.mode === "html" && shot.info.lines === 3;

    // 4b. with the panel showing, a new selection made by hand redraws it; one made by a script doesn't
    again.selection = new vscode.Selection(1, 0, 1, 0);
    await sleep(800);
    checks.ignoresScriptedSelection = (await api.capture()).info.count === count;
    await ask("shift-down 4");
    // it may redraw part-way if the presses come slowly; wait for the whole selection
    shot = await until(async () => {
      const s = await api.capture();
      return s && s.info.lines === 4 && !api.busy() ? s : null;
    }, 8000);
    checks.followsSelection = !!shot && shot.info.mode === "html";
    if (shot) count = shot.info.count;
    res.clipboardHeldMs = api.borrowedMs();
    checks.clipboardPutBackAfterFollow = !!(await clipboardBack());

    // 5. a selection too big for one image is refused with a message, and the next snap still works
    const big = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file("big.js")), vscode.ViewColumn.One);
    big.selection = new vscode.Selection(0, 0, 1000, 0);
    shot = await snap();
    res.tooLarge = shot.status;
    checks.tooLargeIsRefused = shot.info.ok === false && /too large/.test(shot.status);
    big.selection = new vscode.Selection(0, 0, 2, 0);
    shot = await snap();
    checks.worksAfterRefusal = shot.info.ok && shot.info.mode === "html" && shot.info.lines === 2;

    // 6. a second snap while one is running is ignored, so the clipboard is put back only once
    const ran = api.snapsRun();
    await Promise.all([1, 2].map(() => vscode.commands.executeCommand("codeScreenshots.snap")));
    checks.doublePress = api.snapsRun() === ran + 1 && (await vscode.env.clipboard.readText()) === MARK;

    // 7. Save only accepts a PNG
    checks.saveAcceptsOnlyPng = !!api.decodePng(shot.data) && api.decodePng("aGVsbG8=") === null
      && api.decodePng(42) === null;

    res.ok = Object.values(checks).every((v) => v === true);
  } catch (err) {
    res.error = String((err && err.stack) || err);
  } finally {
    await vscode.env.clipboard.writeText(yours);
  }
  fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(res, null, 2));
  fs.writeFileSync(path.join(dir, "done"), "");
};
