# Code Screenshots

A small VS Code extension that turns the selected code into an image, with your theme's colours.

- **No dependencies and no network.** It is about 400 lines you can read in one sitting.
- **Use it:** select code, then run **📸 Code Screenshots: Snap Selection** (also in the editor's
  right-click menu). A panel opens with **Copy image** and **Save…**.
- **Clipboard:** it briefly copies the selection to read its colours, then puts your clipboard's
  text back. An image or file on the clipboard is not restored.

## Install

    ./build.sh            # package a .vsix and install it into VS Code
    ./build.sh --no-install

Then run **Developer: Reload Window**. Needs macOS VS Code and `zip`; set `VSCODE_APP` or `CODE`
if VS Code lives elsewhere.

`./test/e2e.sh [out.png]` checks it end to end in a throwaway VS Code window. VS Code only copies
colours on a real user action, so the test snaps plain text for real and checks the colours with
a sample in VS Code's format.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `codeScreenshots.backgroundColor` | `#abb8c3` | Colour around the code window, or `transparent` |
| `codeScreenshots.padding` | `48` | Space around the code window, in pixels |
| `codeScreenshots.showLineNumbers` | `true` | Show line numbers |
| `codeScreenshots.realLineNumbers` | `false` | Number lines as in the file instead of from 1 |
| `codeScreenshots.showWindowControls` | `true` | Show the three macOS-style dots |

## How it stays safe

- The webview can load only this extension's own script and stylesheet (strict
  Content-Security-Policy, no inline code, no remote content).
- The copied HTML is parsed in a detached document and read only as text and colours. It is
  never inserted into the page; the image is drawn on a canvas.
- Saving goes through VS Code's save dialog, and only PNG data is written.

## Credit

Inspired by [CodeSnap](https://github.com/kufii/CodeSnap) by kufii (adpyke), which is MIT
licensed. This is a separate, from-scratch implementation and is not affiliated with it.
