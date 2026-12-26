// Runs in the webview. Reads the highlighted code VS Code put on the clipboard, and draws it on a
// canvas itself. The clipboard HTML is only ever parsed in a detached document and read as text
// and colours; it is never inserted into this page.
(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const canvas = document.getElementById("shot");
  const statusEl = document.getElementById("status");
  const copyBtn = document.getElementById("copy");
  const saveBtn = document.getElementById("save");

  const WINDOW_PAD = 18;
  const NAV_H = 30;
  const DOT = 12;
  const GUTTER_GAP = 18;
  const MAX_PX = 16000; // canvas side limit, in device pixels
  const DOTS = ["#ff5f5a", "#ffbe2e", "#2aca44"];

  let job = null; // { text, cfg } while waiting for the paste
  let timer = null;
  let info = null;
  let count = 0; // renders so far

  const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const squash = (s) => s.replace(/\s+/g, "");
  const setStatus = (text) => { statusEl.textContent = text; };

  // "color: #fff; font-weight: bold" -> { color: "#fff", "font-weight": "bold" }
  function styleOf(el) {
    const out = {};
    for (const part of (el.getAttribute("style") || "").split(";")) {
      const at = part.indexOf(":");
      if (at > 0) out[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
    }
    return out;
  }

  // VS Code's copy: <div style="base"><div><span style="color">text</span>...</div><br>...</div>
  function parseHtml(html) {
    if (!html) return null;
    const root = new DOMParser().parseFromString(html, "text/html").body.querySelector("div");
    if (!root) return null;
    const lines = [];
    for (const node of root.childNodes) {
      if (node.nodeName === "BR") { lines.push([]); continue; }
      if (node.nodeName !== "DIV") continue;
      const runs = [];
      for (const child of node.childNodes) {
        const text = child.textContent;
        if (!text) continue;
        const s = child.nodeType === 1 ? styleOf(child) : {};
        runs.push({
          text,
          color: s.color,
          bold: /bold|[6-9]00/.test(s["font-weight"] || ""),
          italic: s["font-style"] === "italic",
        });
      }
      lines.push(runs);
    }
    return { base: styleOf(root), lines };
  }

  const plain = (text) => text.split(/\r?\n/).map((line) => (line ? [{ text: line }] : []));

  // Expand tabs, drop trailing blank lines, and remove the indent every line shares.
  function tidy(lines, tabSize) {
    for (const line of lines) {
      let col = 0;
      for (const run of line) {
        let out = "";
        for (const ch of run.text.replace(/\u00a0/g, " ")) {
          if (ch === "\t") {
            const n = tabSize - (col % tabSize);
            out += " ".repeat(n);
            col += n;
          } else if (ch !== "\r" && ch !== "\n") {
            out += ch;
            col += 1;
          }
        }
        run.text = out;
      }
    }
    const textOf = (line) => line.map((r) => r.text).join("");
    while (lines.length > 1 && !textOf(lines[lines.length - 1]).trim()) lines.pop();
    const indents = lines.map(textOf).filter((t) => t.trim()).map((t) => t.match(/^ */)[0].length);
    const indent = indents.length ? Math.min(...indents) : 0;
    if (indent) {
      for (const line of lines) {
        let left = indent;
        for (const run of line) {
          if (!left) break;
          const n = Math.min(left, run.text.match(/^ */)[0].length);
          run.text = run.text.slice(n);
          left -= n;
          if (run.text) break;
        }
      }
    }
    return lines;
  }

  function draw(base, lines, cfg) {
    const size = clamp(parseFloat(base["font-size"]) || parseFloat(css("--vscode-editor-font-size")) || 12, 6, 40);
    const lineH = clamp(parseFloat(base["line-height"]) || Math.round(size * 1.5), size, size * 3);
    const family = base["font-family"] || css("--vscode-editor-font-family") || "monospace";
    const fg = base.color || css("--vscode-editor-foreground") || "#cccccc";
    const bg = base["background-color"] || css("--vscode-editor-background") || "#1e1e1e";
    const gutterColor = css("--vscode-editorLineNumber-foreground") || "#858585";
    const font = (run) => `${run.italic ? "italic " : ""}${run.bold ? "bold " : ""}${size}px ${family}`;
    const ctx = canvas.getContext("2d");
    const rendering = cfg.ligatures ? "auto" : "optimizeSpeed"; // optimizeSpeed: no ligatures
    ctx.textRendering = rendering;

    const lastNumber = cfg.startLine + lines.length - 1;
    ctx.font = font({});
    const gutter = cfg.showLineNumbers ? Math.ceil(ctx.measureText(String(lastNumber)).width) + GUTTER_GAP : 0;
    let textW = 0;
    for (const line of lines) {
      let w = 0;
      for (const run of line) {
        ctx.font = font(run);
        run.w = ctx.measureText(run.text).width;
        w += run.w;
      }
      textW = Math.max(textW, w);
    }
    const nav = cfg.showWindowControls || cfg.title ? NAV_H : 0;
    // the title sits in the middle of the bar, so leave room for the dots on both sides of it
    const dotsW = cfg.showWindowControls ? 3 * DOT + 2 * 8 + 16 : 0;
    ctx.font = font({});
    const titleW = cfg.title ? ctx.measureText(cfg.title).width + 2 * dotsW : 0;
    const winW = Math.ceil(Math.max(gutter + textW, titleW, 120)) + 2 * WINDOW_PAD;
    const winH = Math.ceil(nav + lines.length * lineH) + 2 * WINDOW_PAD;
    const pad = cfg.padding;
    const w = winW + 2 * pad;
    const h = winH + 2 * pad;
    let scale = 2;
    if (Math.max(w, h) * scale > MAX_PX) scale = 1;
    if (Math.max(w, h) > MAX_PX) return false;

    canvas.width = w * scale; // also clears the canvas and resets the context
    canvas.height = h * scale;
    canvas.style.width = w + "px";
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.textRendering = rendering;

    ctx.fillStyle = "rgba(0, 0, 0, 0)";
    ctx.fillStyle = cfg.backgroundColor; // an invalid colour is ignored, leaving it transparent
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    if (pad) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
      ctx.shadowBlur = 30 * scale;
      ctx.shadowOffsetY = 10 * scale;
    }
    ctx.fillStyle = "#1e1e1e";
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(pad, pad, winW, winH, 8);
    ctx.fill();
    ctx.restore();

    const x0 = pad + WINDOW_PAD;
    const y0 = pad + WINDOW_PAD;
    if (cfg.showWindowControls) {
      DOTS.forEach((color, i) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x0 + DOT / 2 + i * (DOT + 8), y0 + DOT / 2, DOT / 2, 0, 2 * Math.PI);
        ctx.fill();
      });
    }
    ctx.textBaseline = "middle";
    if (cfg.title) {
      ctx.font = font({});
      ctx.fillStyle = gutterColor;
      ctx.textAlign = "center";
      ctx.fillText(cfg.title, pad + winW / 2, y0 + DOT / 2);
      ctx.textAlign = "left";
    }
    lines.forEach((line, i) => {
      const y = y0 + nav + i * lineH + lineH / 2;
      if (gutter) {
        ctx.font = font({});
        ctx.fillStyle = gutterColor;
        ctx.textAlign = "right";
        ctx.fillText(String(cfg.startLine + i), x0 + gutter - GUTTER_GAP, y);
        ctx.textAlign = "left";
      }
      let x = x0 + gutter;
      for (const run of line) {
        ctx.font = font(run);
        ctx.fillStyle = fg;
        if (run.color) ctx.fillStyle = run.color;
        ctx.fillText(run.text, x, y);
        x += run.w;
      }
    });
    return true;
  }

  function finish(parsed, why) {
    clearTimeout(timer);
    const { text, cfg } = job;
    job = null;
    const lines = tidy(parsed ? parsed.lines : plain(text), cfg.tabSize);
    const ok = draw(parsed ? parsed.base : {}, lines, cfg);
    const colors = new Set();
    for (const line of lines) for (const run of line) if (run.color) colors.add(run.color);
    info = { ok, why, title: cfg.title, startLine: cfg.startLine, count: ++count, mode: parsed ? "html" : "plain", lines: lines.length, colors: colors.size, width: canvas.width, height: canvas.height };
    copyBtn.disabled = saveBtn.disabled = !ok;
    setStatus(!ok ? "The selection is too large to draw."
      : parsed ? "" : "Syntax colours weren't available, so this is plain text.");
    vscode.postMessage({ type: "rendered", info });
  }

  // Use the colours only if the HTML really holds the selection.
  function useHtml(html, text, types) {
    const parsed = parseHtml(html);
    const same = parsed && squash(parsed.lines.map((l) => l.map((r) => r.text).join("")).join("")) === squash(job.text);
    finish(same ? parsed : null, same ? "" : parsed ? "the clipboard held other HTML"
      : "no HTML on the clipboard; its text " + (squash(text) === squash(job.text) ? "was" : "was not") + " the selection (" + types + ")");
  }

  document.addEventListener("paste", (event) => {
    if (!job) return; // only the paste this script asked for
    event.preventDefault();
    vscode.postMessage({ type: "pasted" }); // the clipboard can go back to what it held
    useHtml(event.clipboardData.getData("text/html"), event.clipboardData.getData("text/plain"),
      Array.from(event.clipboardData.types).join(", "));
  });

  window.addEventListener("message", ({ data }) => {
    if (!data || typeof data.type !== "string") return;
    if (data.type === "render") {
      const c = data.cfg || {};
      job = {
        text: String(data.text),
        cfg: {
          backgroundColor: String(c.backgroundColor),
          padding: clamp(Number(c.padding) || 0, 0, 200),
          showLineNumbers: c.showLineNumbers === true,
          showWindowControls: c.showWindowControls === true,
          startLine: clamp(Math.floor(Number(c.startLine)) || 1, 1, 1e7),
          tabSize: clamp(Math.floor(Number(c.tabSize)) || 4, 1, 16),
          ligatures: c.ligatures === true,
          title: String(c.title || "").slice(0, 200),
        },
      };
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!job) return;
        vscode.postMessage({ type: "pasted" });
        finish(null, "the paste did not arrive");
      }, 600);
      document.execCommand("paste");
    } else if (data.type === "capture") {
      vscode.postMessage({ type: "captured", info, status: statusEl.textContent, data: canvas.toDataURL("image/png").split(",")[1] });
    }
  });

  copyBtn.addEventListener("click", () => {
    canvas.toBlob(async (blob) => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setStatus("Copied.");
      } catch (err) {
        setStatus("Couldn't copy the image; use Save instead.");
      }
    }, "image/png");
  });

  saveBtn.addEventListener("click", () => {
    vscode.postMessage({ type: "save", data: canvas.toDataURL("image/png").split(",")[1] });
  });

  vscode.postMessage({ type: "ready" });
})();
