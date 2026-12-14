#!/usr/bin/env node
// SessionEnd hook: launches `scripts/engram-sync.js push --desde-hook --motivo <reason>` detached and
// exits at once.
//
// WHY: SessionEnd shares a 1.5 s budget and a real `push` (git pull --rebase, engram sync --all,
// commit and git push) takes 8-17 s, so the hook only starts it and leaves. The lock inside the CLI
// decides whose turn it is: a second session that closes meanwhile leaves its `push` behind and
// exits immediately, and the owner picks it up before releasing the lock.
//
// The body only runs as a program: requiring this file neither reads stdin nor launches anything.
const path = require("node:path");
const { spawn } = require("node:child_process");

const EVENTO = "end";
const MAX_BYTES = 64 * 1024;
// The read cap is a hang guard, not a delivery window: a real payload is written and closed at once.
// Kept short because process start-up on Windows jitters (measured 80-1200 ms) and this hook has to
// be gone in under 2 s (the tests' bar; settings.json gives it 5 s).
const LECTURA_MS = 150;
// The five reasons of the SessionEnd payload (code.claude.com/docs/en/hooks). Anything else, or a
// non-string, becomes `other`: free text from stdin never reaches an argv.
const RAZONES = ["clear", "resume", "logout", "prompt_input_exit", "other"];

// argv of the detached child. `start` pulls; `end` pushes with the reason as its `--motivo`.
function argumentos(evento, entrada) {
  const script = path.join(__dirname, "..", "scripts", "engram-sync.js");
  if (evento === "start") return [script, "pull", "--desde-hook"];
  const datos = entrada && typeof entrada === "object" && !Array.isArray(entrada) ? entrada : {};
  const motivo = RAZONES.includes(datos.reason) ? datos.reason : "other";
  return [script, "push", "--desde-hook", "--motivo", motivo];
}

// stdin up to 64 KB or the read cap, whichever comes first: a hook must never wait on an input that
// may never close. A truncated payload simply fails to parse, which is the same as no payload.
function leerEntrada() {
  return new Promise(resolve => {
    let datos = "";
    let cerrado = false;
    const terminar = () => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(reloj);
      resolve(datos);
    };
    const reloj = setTimeout(terminar, LECTURA_MS);
    try {
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", trozo => {
        datos += trozo;
        if (datos.length >= MAX_BYTES) {
          datos = datos.slice(0, MAX_BYTES);
          terminar();
        }
      });
      process.stdin.on("end", terminar);
      process.stdin.on("error", terminar);
    } catch {
      terminar();
    }
  });
}

// 1. read stdin, 2. honour the kill switch, 3. launch the CLI detached, 4. always exit 0.
async function main() {
  let entrada = {};
  try {
    const texto = await leerEntrada();
    // A BOM in front of the payload is real on Windows: drop it before parsing.
    const limpio = texto.replace(/^\uFEFF/, "");
    const valor = JSON.parse(limpio);
    if (valor && typeof valor === "object" && !Array.isArray(valor)) entrada = valor;
  } catch {}
  if (process.env.ENGRAM_SYNC_DISABLE === "1") return;
  try {
    spawn(process.execPath, argumentos(EVENTO, entrada), {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: process.env,
    }).unref();
  } catch {}
}

module.exports = { argumentos };

if (require.main === module) {
  main().then(
    () => process.exit(0),
    () => process.exit(0)
  );
}
