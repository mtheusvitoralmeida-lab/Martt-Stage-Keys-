/**
 * Verificação automatizada do MARTT STAGE KEYS em Chromium headless.
 *
 * Sobe o bundle em http://127.0.0.1 (contexto seguro, igual ao WebView/iframe),
 * liga o motor, executa o autoteste do motor de áudio (áudio real, faders,
 * knobs, EQ, compressor, efeitos, SF2, MIDI, layers, split, presets e toque) e
 * captura telas em retrato e paisagem.
 *
 * Uso: node engine/tools/verify.mjs
 */

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const htmlPath = resolve(root, "assets", "engine", "martt-stage.html");
const artifactDir = resolve(root, "tests", "artifacts");

const PORT = 8899;
const DEBUG_PORT = 9333;

function log(...args) {
  console.log("[verify]", ...args);
}

/** Servidor estático mínimo para o bundle. */
function startServer() {
  const html = readFileSync(htmlPath);
  const server = createServer((req, res) => {
    if (req.url === "/manus-routes.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(readFileSync(resolve(root, "public", "manus-routes.json")));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  return new Promise((ok) => server.listen(PORT, "127.0.0.1", () => ok(server)));
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      /* tenta de novo */
    }
    if (Date.now() - start > timeoutMs) throw new Error(`timeout aguardando ${label}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.logs = [];
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else res(msg.result);
        return;
      }
      if (msg.method === "Runtime.consoleAPICalled") {
        const text = (msg.params.args ?? [])
          .map((a) => a.value ?? a.description ?? a.type)
          .join(" ");
        this.logs.push(`${msg.params.type}: ${text}`);
      }
      if (msg.method === "Runtime.exceptionThrown") {
        this.logs.push(
          `exception: ${msg.params.exceptionDetails?.exception?.description ?? "?"}`,
        );
      }
      if (msg.method === "Log.entryAdded") {
        const e = msg.params.entry;
        if (e.level === "error" || e.level === "warning") {
          this.logs.push(`${e.level}: ${e.text}`);
        }
      }
    });
  }

  static async attach(port) {
    const version = await waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      return res.ok ? res.json() : null;
    }, 20000, "chromium");
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", () => fail(new Error("falha ao conectar no CDP")), {
        once: true,
      });
    });
    return new CDP(ws);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timeout CDP ${method}`));
        }
      }, 120000);
    });
  }

  async evaluate(expression, { awaitPromise = false, sessionId } = {}) {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise, returnByValue: true, allowUnsafeEvalBlockedByCSP: true },
      sessionId,
    );
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? "erro ao avaliar expressão",
      );
    }
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  mkdirSync(artifactDir, { recursive: true });
  const server = await startServer();
  log(`bundle servido em http://127.0.0.1:${PORT}`);

  const chrome = spawn(
    "chromium",
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--hide-scrollbars",
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      `--remote-debugging-port=${DEBUG_PORT}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  chrome.stderr.on("data", () => {});

  let cdp;
  try {
    cdp = await CDP.attach(DEBUG_PORT);
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Log.enable", {}, sessionId);
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      sessionId,
    );

    const loaded = new Promise((ok) => {
      const handler = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.method === "Page.loadEventFired") ok();
      };
      cdp.ws.addEventListener("message", handler);
      setTimeout(ok, 20000);
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PORT}/martt-stage.html` }, sessionId);
    await loaded;
    log("página carregada");

    await waitFor(
      () => cdp.evaluate("Boolean(window.__MARTT__ && window.__MARTT__.selfTest)", { sessionId }),
      20000,
      "engine pronto",
    );

    // liga o motor (gesto do usuário)
    await cdp.evaluate("document.querySelector('.btn.power').click(); true", { sessionId });
    await waitFor(
      () => cdp.evaluate("!document.querySelector('.power-overlay')", { sessionId }),
      60000,
      "engine ligado",
    );
    log("engine ligado; executando autoteste");

    const report = await cdp.evaluate("window.__MARTT__.selfTest()", {
      awaitPromise: true,
      sessionId,
    });

    // telas por aba (retrato)
    const tabs = ["KEYS", "MIXER", "FX", "SOUND", "PRESET", "MIDI", "ZONES"];
    const shots = [];
    for (const tab of tabs) {
      await cdp.evaluate(
        `(() => { const b=[...document.querySelectorAll('.tab')].find(x=>x.textContent==='${tab}'); if(b) b.click(); return true; })()`,
        { sessionId },
      );
      await new Promise((r) => setTimeout(r, 350));
      const shot = await cdp.send(
        "Page.captureScreenshot",
        { format: "png", captureBeyondViewport: false },
        sessionId,
      );
      const file = resolve(artifactDir, `retrato-${tab.toLowerCase()}.png`);
      writeFileSync(file, Buffer.from(shot.data, "base64"));
      shots.push(file);
    }

    // paisagem
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 1180, height: 720, deviceScaleFactor: 1, mobile: false },
      sessionId,
    );
    await new Promise((r) => setTimeout(r, 500));
    await cdp.evaluate(
      "(() => { const b=[...document.querySelectorAll('.tab')].find(x=>x.textContent==='MIXER'); if(b) b.click(); return true; })()",
      { sessionId },
    );
    await new Promise((r) => setTimeout(r, 350));
    const wide = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
    writeFileSync(resolve(artifactDir, "desktop-mixer.png"), Buffer.from(wide.data, "base64"));

    // paisagem de celular
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 844, height: 390, deviceScaleFactor: 2, mobile: true },
      sessionId,
    );
    await new Promise((r) => setTimeout(r, 400));
    await cdp.evaluate(
      "(() => { const b=[...document.querySelectorAll('.tab')].find(x=>x.textContent==='KEYS'); if(b) b.click(); return true; })()",
      { sessionId },
    );
    await new Promise((r) => setTimeout(r, 350));
    const land = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
    writeFileSync(resolve(artifactDir, "paisagem-keys.png"), Buffer.from(land.data, "base64"));

    // ------------------------------------------------------------- relatório
    console.log("\n=== AUTOTESTE DO MOTOR ===");
    console.log(
      `viewport: ${report.info.viewport} (${report.info.orientacao}) · ${report.info.sampleRate} Hz · ${
        report.info.latencyMs
      } ms · ${report.info.audioWorklet ? "AudioWorklet" : "Analyser"} · ${report.info.faders} faders`,
    );
    for (const check of report.checks) {
      console.log(`${check.ok ? "PASS" : "FALHA"}  ${check.name.padEnd(28)} ${check.detail}`);
    }
    console.log(`\n${report.passed} passaram · ${report.failed} falharam`);

    // vibração bloqueada sem gesto do usuário é apenas um aviso do navegador
    const errors = cdp.logs.filter(
      (l) =>
        (l.startsWith("error") || l.startsWith("exception")) &&
        !l.includes("navigator.vibrate"),
    );
    if (errors.length > 0) {
      console.log("\n=== ERROS DE CONSOLE ===");
      for (const e of errors.slice(0, 20)) console.log(e);
    }

    const summary = {
      ok: report.ok && errors.length === 0,
      passed: report.passed,
      failed: report.failed,
      checks: report.checks,
      info: report.info,
      consoleErrors: errors,
      screenshots: [...shots, resolve(artifactDir, "desktop-mixer.png"), resolve(artifactDir, "paisagem-keys.png")],
    };

    // ------------------------------------------------ fase 2: aplicativo web
    let appOk = true;
    try {
      const dev = await fetch("http://127.0.0.1:8081/", { signal: AbortSignal.timeout(4000) });
      if (dev.ok) {
        log("verificando o aplicativo Expo (WebView/iframe) em retrato");
        // alvo novo: navegar o mesmo alvo invalidava o contexto de execução
        const appTarget = await cdp.send("Target.createTarget", { url: "about:blank" });
        const appSession = (
          await cdp.send("Target.attachToTarget", {
            targetId: appTarget.targetId,
            flatten: true,
          })
        ).sessionId;
        await cdp.send("Page.enable", {}, appSession);
        await cdp.send("Runtime.enable", {}, appSession);
        await cdp.send(
          "Emulation.setDeviceMetricsOverride",
          { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
          appSession,
        );
        await cdp.send("Page.navigate", { url: "http://127.0.0.1:8081/" }, appSession);
        const frame = await waitFor(
          () =>
            cdp.evaluate(
              `(() => {
                 const f = document.querySelector('iframe');
                 const d = f && f.contentDocument;
                 if (!d || !d.querySelector('.btn.power')) return null;
                 return { faders: d.querySelectorAll('.fader').length, teclas: d.querySelectorAll('.key.white').length, engine: Boolean(f.contentWindow.__MARTT__) };
               })()`,
              { sessionId: appSession },
            ),
          120000,
          "iframe do motor no app",
        );
        await cdp.evaluate(
          `(() => { const d = document.querySelector('iframe').contentDocument; d.querySelector('.btn.power').click(); return true; })()`,
          { sessionId: appSession },
        );
        await waitFor(
          () =>
            cdp.evaluate(
              `!document.querySelector('iframe').contentDocument.querySelector('.power-overlay')`,
              { sessionId: appSession },
            ),
          90000,
          "engine ligado no app",
        );
        const appReport = await cdp.evaluate(
          `document.querySelector('iframe').contentWindow.__MARTT__.selfTest()`,
          { awaitPromise: true, sessionId: appSession },
        );
        const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, appSession);
        writeFileSync(resolve(artifactDir, "app-retrato-keys.png"), Buffer.from(shot.data, "base64"));
        console.log("\n=== APLICATIVO (iframe/WebView) ===");
        console.log(
          `iframe: ${frame.faders} faders · ${frame.teclas} teclas · motor exposto: ${frame.engine}`,
        );
        console.log(`${appReport.passed} passaram · ${appReport.failed} falharam`);
        for (const check of appReport.checks.filter((c) => !c.ok)) {
          console.log(`FALHA  ${check.name}  ${check.detail}`);
        }
        summary.appShell = { ...frame, passed: appReport.passed, failed: appReport.failed };
        appOk = appReport.failed === 0;
        summary.screenshots.push(resolve(artifactDir, "app-retrato-keys.png"));
      }
    } catch (err) {
      appOk = false;
      summary.appShell = { error: String(err) };
      console.log("\n=== APLICATIVO (iframe/WebView) ===\nFALHA:", String(err));
    }
    summary.ok = summary.ok && appOk;
    writeFileSync(resolve(artifactDir, "selftest-report.json"), JSON.stringify(summary, null, 2));
    console.log(`\nrelatório: ${resolve(artifactDir, "selftest-report.json")}`);
    console.log(`telas: ${artifactDir}`);
    process.exitCode = summary.ok ? 0 : 1;
  } finally {
    cdp?.close();
    chrome.kill("SIGKILL");
    server.close();
  }
}

main().catch((err) => {
  console.error("[verify] falhou:", err);
  process.exitCode = 1;
});
