// Sends real key presses and mouse clicks to the VS Code window under test, over the DevTools
// protocol. VS Code only copies colours, and the browser only writes an image to the clipboard,
// on real user input, which the extension API cannot fake.
//   node drive.mjs PORT DIR     answers DIR/req-N (an action) with DIR/ack-N, until DIR/done
import fs from "node:fs";

const [port, dir] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error("no DevTools socket")); });
  let id = 0;
  const pending = new Map();
  const contexts = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
    else if (d.method === "Runtime.executionContextCreated") contexts.push(d.params.context.id);
  };
  const send = (method, params = {}) => new Promise((ok) => { pending.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression, contextId) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, contextId })).result?.result?.value;
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }); // act focused even behind other apps
  return { send, evaluate, contexts, close: () => ws.close() };
}

let page;
async function workbench() {
  if (!page) {
    const target = (await targets()).find((t) => t.type === "page" && /workbench/.test(t.url));
    if (!target) throw new Error("no workbench window");
    page = await connect(target);
  }
  return page;
}

async function key() {
  const p = await workbench();
  const f8 = { key: "F8", code: "F8", windowsVirtualKeyCode: 119, nativeVirtualKeyCode: 100 };
  await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...f8 });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", ...f8 });
}

// Runs a command the way a person does: F1, type its name, Enter.
async function palette(name) {
  const p = await workbench();
  const press = async (k) => {
    await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...k });
    await p.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  };
  await press({ key: "F1", code: "F1", windowsVirtualKeyCode: 112, nativeVirtualKeyCode: 122 });
  await sleep(500);
  await p.send("Input.insertText", { text: name });
  await sleep(700);
  await press({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 });
}

// Extends the selection downwards the way a person does: Shift+Down.
async function shiftDown(times) {
  const p = await workbench();
  const down = { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 125, modifiers: 8 };
  for (let i = 0; i < times; i++) {
    await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...down });
    await p.send("Input.dispatchKeyEvent", { type: "keyUp", ...down });
    await sleep(40);
  }
}

// Clicks an element inside the visible webview, at its real position in the window.
async function click(selector) {
  const p = await workbench();
  const frame = JSON.parse(await p.evaluate(`JSON.stringify([...document.querySelectorAll("iframe")]
    .filter((f) => f.src.startsWith("vscode-webview://") && getComputedStyle(f).visibility === "visible")
    .map((f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map((r) => [r.x, r.y])[0] || null)`));
  if (!frame) throw new Error("no visible webview");
  for (const target of (await targets()).filter((t) => t.url.startsWith("vscode-webview://") && t.type !== "service_worker")) {
    const view = await connect(target);
    await view.send("Runtime.enable");
    await sleep(200);
    for (const context of view.contexts) {
      const at = await view.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
        if (!e || e.disabled) return null; const r = e.getBoundingClientRect();
        return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`, context);
      if (!at) continue;
      const [x, y] = JSON.parse(at);
      const mouse = { x: frame[0] + x, y: frame[1] + y, button: "left", clickCount: 1 };
      await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...mouse });
      await p.send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
      await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
      await sleep(300); // let the click's own work finish before this connection closes
      view.close();
      return;
    }
    view.close();
  }
  throw new Error(`nothing to click for ${selector}`);
}

for (let n = 1; !fs.existsSync(`${dir}/done`); ) {
  if (!fs.existsSync(`${dir}/req-${n}`)) { await sleep(50); continue; }
  const action = fs.readFileSync(`${dir}/req-${n}`, "utf8");
  let result = "ok";
  try {
    if (action === "hello") await workbench();
    else if (action === "key") await key();
    else if (action.startsWith("click ")) await click(action.slice(6));
    else if (action.startsWith("palette ")) await palette(action.slice(8));
    else if (action.startsWith("shift-down ")) await shiftDown(Number(action.slice(11)));
    else throw new Error("unknown action");
  } catch (err) {
    result = String(err.message || err);
  }
  fs.writeFileSync(`${dir}/ack-${n}`, result);
  n++;
}
process.exit(0);
