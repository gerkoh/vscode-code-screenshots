# Code Screenshots

A small VS Code extension that turns the selected code into an image, with your theme's colours.

- **No dependencies and no network.** About 550 lines you can read in one sitting.
- **Use it:** select code, then run **📸 Code Screenshots: Snap Selection** from the right-click
  menu or the command palette. A panel opens with **Copy image** and **Save…**.
- **Follows your selection:** while the panel is showing, selecting something else with the
  keyboard or mouse redraws the image. Turn it off with `codeScreenshots.followSelection`.
- **Nothing is saved unless you press Save…**, and no history is kept.
- **Clipboard:** each drawing copies the selection for a moment to read its colours, then puts
  your clipboard's text back. An image or file on the clipboard is not restored, and a copy or
  paste of your own in that moment can go wrong. Close the panel, or move it to a background
  tab, when you are done.

## Install

    ./build.sh            # package a .vsix and install it into every VS Code profile
    ./build.sh --no-install

Then run **Developer: Reload Window**. Needs macOS VS Code and `zip`; set `VSCODE_APP` or `CODE`
if VS Code lives elsewhere.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `codeScreenshots.followSelection` | `true` | Redraw when you select something else while the panel is showing |
| `codeScreenshots.title` | `relative` | Title bar text: `relative` (path from the folder you have open, `app/src/a.js`), `parent` (`src/a.js`), `file` (`a.js`) or `none` |
| `codeScreenshots.backgroundColor` | `#abb8c3` | Colour around the code window, or `transparent` |
| `codeScreenshots.padding` | `48` | Space around the code window, in pixels |
| `codeScreenshots.showLineNumbers` | `true` | Show line numbers |
| `codeScreenshots.realLineNumbers` | `true` | Number lines as in the file; turn off to number them from 1 |
| `codeScreenshots.showWindowControls` | `true` | Show the three macOS-style dots |

Font, size, line height and ligatures follow your editor settings.

## Limits

- **Size:** about 880 lines or 2,000 characters across. A bigger selection is refused with a
  message; lines are not wrapped.
- **Colours:** plain-text files and multiple selections are drawn without colours. If VS Code's
  copy arrives without colours it is retried once, then drawn as plain text, and the panel says so.
- **Platforms:** built and tested on macOS only.

## How it stays safe

- The webview can load only this extension's own script and stylesheet (strict
  Content-Security-Policy, no inline code, no remote content).
- The copied HTML is parsed in a detached document and read only as text and colours. It is
  never inserted into the page; the image is drawn on a canvas.
- The colours are used only when the copied text is the selection, so the image never shows
  anything else that was on the clipboard.
- Saving goes through VS Code's save dialog, and only PNG data is written.

## Test

    ./test/e2e.sh [out.png]

Opens a throwaway VS Code window and drives it with real key presses and clicks over the DevTools
protocol, because VS Code only copies colours, and the browser only copies an image, on real
input. It checks a coloured snap, **Copy image**, a plain-text file, the command palette,
following a selection, an oversized selection, a double snap and the Save check. Needs macOS and Node 22+ (or it uses VS
Code's own).

It borrows the clipboard for about ten seconds and puts your text back at the end. Don't copy or
paste while it runs: you would paste its test text, and your copies make its clipboard checks fail.

## Credit

Inspired by [CodeSnap](https://github.com/kufii/CodeSnap) by kufii (adpyke), which is MIT
licensed. This is a separate, from-scratch implementation and is not affiliated with it.
