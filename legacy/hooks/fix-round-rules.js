// fix-round-rules.js — pure rule used by agent-model-guard.js.
//
// WHY: in Atenea (Oct 2026) 45% of the decisive findings were regressions introduced
// by the previous fix round. Fix dispatches that skip the fix contract
// (docs/contrato-arreglo.md) never listed what else shares the state being changed.
// The orchestrator is the one who forgets, so the hook enforces it at dispatch time.
//
// Decision 15: both extra rounds of this harness were already visible in the brief, so a
// fix dispatch also needs 'Plan revisado: aprobado' (the brief was reviewed before dispatch).
//
// The rule never looks at severities: a Minor-only round needs the same safety net.
// It must not throw; the caller also wraps it, because a broken rule fails open.

const fs = require('fs');
const os = require('os');
const path = require('path');
const CONTRACT_DOC = path.join(os.homedir(), '.claude', 'docs', 'contrato-arreglo.md').replace(/\\/g, '/');

// A fix ROUND, not the word "fix": a plan task called "Fix login bug" is an implementer.
const FIX_ROUND = [
  /\bfix(es|ing|ed)?[\s_-]+round[\s_-]*\d/i,
  // "fix" glued by a hyphen to another word ("fix-round-rules") is a name, not a fix.
  /\bround[\s_-]*\d+[\s_:.-]+(of[\s_-]+)?fix(es)?\b(?![-_]\w)/i,
  // "ronda de correcciones" alone is domain vocabulary (game, Tribu exams): it needs a
  // number or an ordinal ("Ronda 2: correcciones", "Segunda ronda de correcciones").
  /\bronda[\s_-]*\d+[\s_:.-]+(de\s+)?(arreglos?|correcci\w+)\b/i,
  /\b(primera|segunda|tercera|cuarta|quinta|\d+[ªao]?)\s+ronda\s+de\s+(arreglos?|correcci\w+)\b/i,
  /\bronda\s+de\s+(arreglos?\b|correcci\w+\s+\d)/i,
  /\b(arreglos?|correcciones)\s+(de\s+)?(la\s+)?ronda\b/i,
  /\b(fix(es|ing)?|address(ing)?|apply(ing)?)\s+(the\s+)?(\d+\s+)?((confirmed|critical|important|minor|review|judge|judgment(-day)?|jd)[\s-]+)*findings\b(?![\s-]+(filter|page|panel|view|list|table|tab|component|screen|section|endpoint|query|model)s?\b)/i,
  // "issues" is too common alone ("Fix issues with login", "Fix critical issues in payment
  // flow"): it needs a review qualifier before it or a review source after it.
  /\b(fix(es|ing)?|address(ing)?|apply(ing)?)\s+(the\s+)?(\d+\s+)?((critical|important|minor)[\s-]+)*(confirmed|review|judge|judgment(-day)?|jd)[\s-]+issues\b/i,
  /\b(fix(es|ing)?|address(ing)?|apply(ing)?)\s+(the\s+)?(\d+\s+)?((critical|important|minor)[\s-]+)*issues\s+(from|of)\s+(the\s+)?(review|judges?|judgment(-day)?|jd)\b/i,
  /\b(apply(ing)?|address(ing)?)\s+(the\s+)?(review|judge|judgment(-day)?|jd)[\s-]+fix(es)?\b/i,
  // Only at the start: "judge the JD fix agent diff" or "Update jd-fix-agent.md" is not a fix.
  /^\s*(jd|judgment(-day)?)[\s_-]+fix[\s_-]+agent\b(?![-.]\w)/i,
  /\b(arregl\w*|correg\w*|corrig\w*)\s+(los\s+)?(\d+\s+)?hallazgos\b/i,
  /\b(minor|fix)\s+wave\b/i,
  /\bola\s+de\s+(minor|arreglos?)\b/i,
];
// Mirrors REVIEW_DESCRIPTION in agent-model-guard.js: a dispatch that opens like a
// review is never a fix, even when it talks about a fix round (re-review of round 2).
const REVIEW_OPENING = /^\s*(re-?review|final\b.*\breview|review|judge|revis)/i;
const FIX_AGENT_TYPE = 'jd-fix-agent';
const CONTRACT_FILE = 'contrato-arreglo.md';
const SEVERITIES = /Severidades: C=(\d+) I=(\d+) M=(\d+)/;
// Only "aprobado" right after the colon counts, and the word must be followed by "(" or the
// end of the line: "no aprobado", "pendiente", "aprobado?" or "aprobado, con notas" must not pass.
const PLAN_REVIEWED = /^[ \t]{0,3}Plan revisado:[ \t]*aprobado(?=[ \t]*(\(|\r?$))/im;
// Tolerates a trailing colon, up to 3 spaces of indent, any casing and the \r of CRLF files.
const MUST_KEEP = /^[ \t]{0,3}#{2,3}[ \t]+must keep working[ \t]*:?[ \t\r]*$/im;

const HEADING = /^[ \t]{0,3}#{1,6}[ \t]/;
// A template placeholder like "{one line per scenario...}" or "<scenario>" is not a scenario.
const PLACEHOLDER = /^[ \t]*([-*][ \t]+)?[{<][^\r\n]*[}>][ \t\r]*$/;
// The judgment-day template lives inside a code block: its closing fence is not a scenario.
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
// A header line written right after the section is not a scenario either.
const HEADER_LINE = /^[ \t]{0,3}(Contrato|Severidades|Plan revisado):/i;
// The heading alone proves nothing: the raw judgment-day template carries it above a
// placeholder. Some section (the contract asks for one per item) must hold a real line
// before the next heading. One pass over the lines: a body of 180 KB stays linear.
function hasFilledMustKeep(text) {
  let inside = false;
  for (const line of text.split('\n')) {
    if (HEADING.test(line)) { inside = MUST_KEEP.test(line); continue; }
    if (!inside || !line.trim()) continue;
    if (!FENCE.test(line) && !PLACEHOLDER.test(line) && !HEADER_LINE.test(line)) return true;
  }
  return false;
}

function textsToScan({ toolName, input }) {
  if (toolName === 'SendMessage') {
    const firstLine = String(input.message || '').split('\n', 1)[0];
    return [String(input.summary || ''), firstLine];
  }
  return [String(input.description || '')];
}

function bodyOf({ toolName, input }) {
  const body = toolName === 'SendMessage' ? input.message : input.prompt;
  return typeof body === 'string' ? body : '';
}

function isFixDispatch({ toolName, input } = {}) {
  if (!input || typeof input !== 'object') return false;
  if (toolName !== 'SendMessage' && input.subagent_type === FIX_AGENT_TYPE) return true;
  // summary is optional in SendMessage: without one, the message's first line opens it.
  const opening = toolName === 'SendMessage'
    ? String(input.summary || '') || String(input.message || '').split('\n', 1)[0]
    : input.description;
  if (REVIEW_OPENING.test(String(opening || ''))) return false;
  return textsToScan({ toolName, input }).some(text => FIX_ROUND.some(re => re.test(text)));
}

// Drive letter not glued to a previous letter, so "https://" is not read as drive "s:".
// Searched ANYWHERE in the token: the old regex found paths glued to markup ("**C:/..**",
// "brief=C:/...") and an anchored version regressed that.
const DRIVE = /(?:^|[^A-Za-z])([A-Za-z]:[\\/])/;
// Git Bash writes /c/Users/... for C:/Users/...
const BASH = /(?:^|[^\w.])\/([A-Za-z])\/(.+)$/;

function candidate(raw) {
  let p = null;
  const d = DRIVE.exec(raw);
  if (d) p = raw.slice(d.index + d[0].length - d[1].length);
  else {
    const m = BASH.exec(raw);
    if (m) p = `${m[1].toUpperCase()}:/${m[2]}`;
  }
  if (!p) return null;
  p = p.replace(/[.,;:!?*_~`'")\]}>]+$/, '');
  return /\.md$/i.test(p) ? p : null;
}

const CONTRACT_PATH = /[\\/]contrato-arreglo\.md$/i;

// Linear on purpose: a regex scanned from every "X:/" start was quadratic (9 s on 180 KB).
function briefPaths(body) {
  const found = new Map();
  const add = (r, at) => {
    const p = candidate(r.trim());
    // The header always names the contract; it is never a brief, and counting it would
    // spend a slot of the cap on every dispatch.
    if (!p || CONTRACT_PATH.test(p)) return;
    if (!(found.has(p) && found.get(p) <= at)) found.set(p, at);
  };
  // One scan per quote kind: a prose apostrophe ("Here's") must not shift the pairs of
  // the double quotes or backticks. Quoted paths may contain spaces ("Red Kainet").
  for (const re of [/"([^"\r\n]{4,400})"/g, /`([^`\r\n]{4,400})`/g, /'([^'\r\n]{4,400})'/g]) {
    for (const m of body.matchAll(re)) add(m[1], m.index);
  }
  for (const m of body.matchAll(/[^\s"'`<>|()[\]]+/g)) add(m[0], m.index);
  // The cap bounds file reads inside a hook with a 10 s timeout. It keeps the first 50 by
  // position in the body, whichever scan found them: a bare path must not lose to quoted
  // ones named after it.
  return [...found].sort((x, y) => x[1] - y[1]).slice(0, 50).map(([p]) => p);
}

// The brief usually lives in a separate .md file the prompt points to, so a missing
// section in the body is not enough to reject: look inside the files it names.
// Each brief file is read once: a second pass would double the reads inside a 10 s hook.
function textsWithBriefs(body) {
  const texts = [body];
  for (const file of briefPaths(body)) {
    try { texts.push(fs.readFileSync(file, 'utf8')); } catch { /* missing counts as absent */ }
  }
  return texts;
}

const REVIEW_HINT = " Si es una revisión y no un arreglo, empieza la descripción (o el summary, en un SendMessage) con 'Review:'.";

const NO_CONTRACT =
  'Despacho de arreglo sin contrato. Abre el prompt con las líneas Contrato y Severidades de la cabecera de ' +
  `${CONTRACT_DOC} y vuelve a ` +
  'despacharlo. El contrato es lo que evita que el arreglo rompa otra cosa o deje el hallazgo a medias.' +
  REVIEW_HINT;

const NO_MUST_KEEP =
  "Despacho de arreglo sin '## Must keep working', o con la sección vacía o sin rellenar. Antes de despachar, haz la Parte A de " +
  `${CONTRACT_DOC}: causa raíz, quién más lee o escribe ese estado, ` +
  'y un escenario por línea que tiene que seguir funcionando. Ponlo en el prompt o en el brief .md que el prompt nombra.' +
  REVIEW_HINT;

const NO_PLAN_REVIEW =
  "Despacho de arreglo sin 'Plan revisado: aprobado'. Antes de despachar, manda el brief al revisor que encontró " +
  `los hallazgos (Parte A, paso 7 de ${CONTRACT_DOC}): que diga si cada ítem ` +
  'cierra su hallazgo, qué rompe y qué salida falta en Must keep working. Con su OK, agrega la línea al prompt del ' +
  'despacho: en el brief .md no cuenta, porque puede ser el de una ronda anterior.' +
  REVIEW_HINT;

// null when allowed; otherwise the deny reason to show the orchestrator.
function fixRoundViolation({ toolName, input } = {}) {
  if (!isFixDispatch({ toolName, input })) return null;
  const body = bodyOf({ toolName, input });
  if (!body.includes(CONTRACT_FILE) || !SEVERITIES.test(body)) return NO_CONTRACT;
  const texts = textsWithBriefs(body);
  if (!texts.some(hasFilledMustKeep)) return NO_MUST_KEEP;
  // Only the prompt: a brief named for context can be an earlier round's, approved for that
  // round, while this round's brief never went through Part A step 7.
  if (!PLAN_REVIEWED.test(body)) return NO_PLAN_REVIEW;
  return null;
}

module.exports = { isFixDispatch, fixRoundViolation };
