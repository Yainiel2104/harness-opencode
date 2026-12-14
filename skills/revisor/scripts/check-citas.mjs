// Checks that every § citation of a review document (recorrido, terreno, matriz) exists
// in the spec, and that no citation points at a line number.
// A citation by line number (`§14.8 L2754`) is born stale: the next edit moves the text.
// A citation in the form `§<id> "<texto>"` is the instruction template, not a real citation,
// and is not extracted.
// A citation anchored `§P<n>-<letra> "…"` cites the text of one option of the blocks file, which
// the spec does not hold yet: with `--bloques` it is searched in the `Después` of that option, and
// a nested citation inside it in the place its own anchor names (another option, or the spec).
// Usage: node check-citas.mjs <spec.md> <doc.md> [<doc.md> …] [--antes <spec revisado>] [--bloques <bloques.md>]
// Exit code 1 when a citation does not check out, 2 on bad usage or an unreadable file.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// The blocks file is parsed by the script that applies it: a citation to its text has to read the
// same `Después` that a paste would write.
import { parseBlocks } from './aplicar-bloques.mjs';

// The anchor: the run of characters after § with no space and no opening quote.
const ANCHOR_TEXT = /^[^\s"“«]*/;
// Any of the three quote styles opens and closes a quoted citation: `“` and `«` close at their
// `”`/`»`, except inside a nested citation written with straight quotes (`§<id> "…"`), which is
// content of the outer one and is skipped.
const OPEN_QUOTE = new Set(['"', '“', '«']);
const CLOSE_QUOTE = new Set(['"', '”', '»']);
// A citation that opens here (`§`, its anchor, then an opening quote) is another citation:
// the close of the one being read cannot lie past it, except the nested `§<id> "…"` written
// with straight quotes: that one closes at its own `"` and is content, so the close is
// searched past it.
const OPENS_CITATION = /^§\s*[^\s"“«]*\s*["“«]/;
// A citation written inside another one's quoted text, in the strict form `§<id> "<texto>"`:
// it is content of the outer citation, and its text is searched on its own.
const NESTED_CITATION = /§\s*([^\s"“«]*)\s*"([^"]*)"/g;
// A citation anchored to one option of the blocks file: `§P3-a "…"` cites the text that option
// pastes, not the spec.
const BLOCK_ANCHOR = /^P(\d+)-([a-z])$/i;
// `§3.2 L2754` — a line number as the next token after the anchor.
const LINE_NUMBER_TOKEN = /^L(\d+)/;
// `§C9 dice "texto"`: one word between the anchor and the quote still claims that text, so it is
// read as the citation instead of passing unchecked. Two words or more are prose.
const ONE_WORD_THEN_QUOTE = /^[^\s"“«§]+\s+(?=["“«])/;
// `§L2754` — the anchor itself is a line number.
const LINE_NUMBER_ANCHOR = /^L(\d+)$/;
// `§3.2-L2755` — a line number as a word inside the anchor.
const LINE_NUMBER_WORD = /\bL(\d{2,})\b/;
// The quote may be an ellipsis chain: every piece has to appear, in order.
const ELLIPSIS = /…|\.\.\./;
// A line longer than this that has a § is not read. Citations left open overlap, so the work on
// one line grows with the square of its length, and the longest line of a real document is
// under 3.000 characters. The line is an error, never a silent skip, so it cannot pass as
// checked. The length counts UTF-16 units, the way the line is walked.
export const MAX_LINE_LENGTH = 10_000;

// Quotes compare the same whatever style the writer used, and without the markdown
// emphasis that the spec carries; line breaks collapse so a quote can cross one.
export function normalizeQuoted(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// The line number a citation points at, as digits, or null when it points nowhere. It may
// come right after the anchor (`§3.2 L2754`), be the whole anchor (`§L2754`) or be a word
// inside the anchor (`§3.2-L2755`).
function lineNumberOf(anchor, rest) {
  const loose = LINE_NUMBER_TOKEN.exec(rest);
  if (loose) return loose[1];
  const asAnchor = LINE_NUMBER_ANCHOR.exec(anchor);
  if (asAnchor) return asAnchor[1];
  const asWord = LINE_NUMBER_WORD.exec(anchor);
  return asWord ? asWord[1] : null;
}

// closesAfter[i]: where the first closing quote after i is, -1 when there is none. Built once
// per line, so a line of citations left open is not searched to its end once per citation.
function closingQuotesAfter(line) {
  const closesAfter = new Array(line.length);
  let next = -1;
  for (let i = line.length - 1; i >= 0; i--) {
    closesAfter[i] = next;
    if (CLOSE_QUOTE.has(line[i])) next = i;
  }
  return closesAfter;
}

// Walks one line and returns every citation with the span it occupies, so the same walk
// both reads the citations and cuts them out of the spec.
function scanLine(line) {
  const citations = [];
  let closesAfter = null;
  let at = line.indexOf('§');
  while (at !== -1) {
    let cursor = at + 1;
    while (cursor < line.length && /\s/.test(line[cursor])) cursor++;
    const anchor = ANCHOR_TEXT.exec(line.slice(cursor))[0];
    cursor += anchor.length;
    // `§<id> "<texto>"` is how the instructions write a citation, not one.
    if (anchor.startsWith('<')) {
      at = line.indexOf('§', at + 1);
      continue;
    }
    while (cursor < line.length && /\s/.test(line[cursor])) cursor++;
    const afterAnchor = line.slice(cursor);
    const lineNumber = lineNumberOf(anchor, afterAnchor);
    const word = lineNumber === null ? ONE_WORD_THEN_QUOTE.exec(afterAnchor)?.[0] : undefined;
    if (word) cursor += word.length;
    let quote = null;
    let end = cursor;
    let closed = false;
    if (OPEN_QUOTE.has(line[cursor])) {
      let close = -1;
      // A citation that opens with `"` closes at the first closing quote of any style:
      // `"texto”` is a mixed citation, as it was before.
      if (line[cursor] !== '"') {
        // `“` and `«` only close at a `”`/`»` when the straight quotes written before it
        // are a balanced pair (a button called "Guardar") and no other citation opens
        // first, except the nested `§C5 "…"` written with straight quotes: that one is
        // content of this citation, so the walk jumps over it and the close is searched
        // after it. Otherwise it is the mixed `“texto"`, which closes there like the
        // original script read it.
        // The loop walks on `line[i] !== undefined` so its end is a fact about the
        // character, not a second copy of the line length.
        for (let i = cursor + 1; line[i] !== undefined; i++) {
          // A straight quote is counted, never taken: an odd count is a mixed `“texto"`
          // whose close already went by.
          if (line[i] === '"') continue;
          // Another citation opens here, so the `”`/`»` is not ours. The exception is a
          // nested citation opened and closed with straight quotes (`§C5 "…"`, which is what
          // a state cell already carries): that one is content, so the walk jumps over it,
          // and the pair it writes keeps the parity of the span as it was.
          const opens = OPENS_CITATION.exec(line.slice(i));
          if (opens) {
            const quoteAt = i + opens[0].length - 1;
            const nested = line[quoteAt] === '"' ? line.indexOf('"', quoteAt + 1) : -1;
            if (nested === -1) break;
            i = nested;
            continue;
          }
          if (!CLOSE_QUOTE.has(line[i])) continue;
          // Counting the straight quotes of the span on demand keeps the parity a fact
          // of the text: the count is read, never accumulated. `split` gives one piece
          // more than quotes, so an even count of quotes leaves an odd count of pieces.
          const pieces = line.slice(cursor + 1, i).split('"').length;
          if (pieces % 2 === 1) close = i;
          break;
        }
      }
      if (close === -1) {
        closesAfter ??= closingQuotesAfter(line);
        close = closesAfter[cursor];
      }
      // A quote left open runs to the end of its line.
      quote = close === -1 ? line.slice(cursor + 1) : line.slice(cursor + 1, close);
      closed = close !== -1;
      end = close === -1 ? line.length : close + 1;
    }
    citations.push({
      start: at,
      end,
      anchor,
      quote,
      closed,
      lineNumber,
      wordBetween: Boolean(word),
    });
    // A § inside a closed quotation is content: the walk resumes after the citation, or
    // this citation's closing quote would open the next one. An unclosed quote says
    // nothing about where its text ends, so the walk resumes right after its own § and a
    // citation further down the line is still read.
    at = line.indexOf('§', closed ? end : at + 1);
  }
  return citations;
}

// A line without a § opens no citation: it costs one pass whatever its length.
const isTooLong = (line) => line.length > MAX_LINE_LENGTH && line.includes('§');

// Every citation of a text, each with its 1-based line. A line too long to read gives none.
function scanCitations(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const citations = [];
  for (let i = 0; i < lines.length; i++) {
    if (isTooLong(lines[i])) continue;
    for (const found of scanLine(lines[i])) citations.push({ ...found, line: i + 1 });
  }
  return citations;
}

// One `linea-larga` error per line too long to read.
function tooLongLines(text, doc) {
  return String(text ?? '').replace(/\r/g, '').split('\n').flatMap((line, i) => (isTooLong(line)
    ? [{ code: 'linea-larga', doc, line: i + 1, detail: `${line.length} caracteres, el tope es ${MAX_LINE_LENGTH}` }]
    : []));
}

export function extractCitations(text) {
  return scanCitations(text).map((found) => ({
    line: found.line,
    anchor: found.anchor,
    quote: found.quote,
    byLine: found.lineNumber !== null,
  }));
}

// A citation that lives inside the spec is not the text it cites: it is cut out before
// searching, so `check-citas <spec> <spec>` can still report a quote that only exists
// there. An unterminated quote is left alone: there is no end to cut at.
function stripCitations(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const stripped = lines.map((line) => {
    // Its `linea-larga` already fails the run: there is nothing to cut.
    if (isTooLong(line)) return line;
    let kept = '';
    let from = 0;
    for (const found of scanLine(line)) {
      // The space keeps the words on both sides of the cut from running together. A citation
      // with a word between anchor and quote reads like prose (`§x b "c"`), so it stays as text.
      if (found.closed && !found.wordBetween) {
        kept += `${line.slice(from, found.start)} `;
        from = found.end;
      }
    }
    return kept + line.slice(from);
  });
  return stripped.join('\n');
}

// The text of a citation that carries a nested `§<id> "…"` is not one stretch to search: it
// splits into the pieces left around each nested citation (trimmed, no empty ones) and the
// text of each one, without its quotes.
export function splitNestedQuote(quote) {
  const text = String(quote ?? '');
  const pieces = [];
  const nested = [];
  let from = 0;
  for (const match of text.matchAll(NESTED_CITATION)) {
    const piece = text.slice(from, match.index).trim();
    if (piece) pieces.push(piece);
    nested.push({ anchor: match[1], quote: match[2] });
    from = match.index + match[0].length;
  }
  const rest = text.slice(from).trim();
  if (rest) pieces.push(rest);
  return { pieces, nested };
}

// Every segment of a citation, each with the quote to look for and the anchor of the nested
// citation it comes from: the whole citation and the pieces left around its nested citations
// carry no anchor. The anchor says where the segment's text lives: it is what lets a nested
// citation of a block be searched in the place it comes from instead of in the block text.
function quoteSegments(citation, quote) {
  if (!citation.quote.includes('§')) return [{ citation, quote, anchor: null }];
  const { pieces, nested } = splitNestedQuote(citation.quote);
  return [
    ...pieces.map((piece) => ({ citation: { quote: piece }, quote: normalizeQuoted(piece), anchor: null })),
    ...nested.map((found) => ({
      citation: { quote: found.quote },
      quote: normalizeQuoted(found.quote),
      anchor: found.anchor,
    })),
  ];
}

// The pieces of an ellipsis chain are all a segment claims: a segment with no piece left to
// look for (`…`) asks for nothing, and every haystack holds nothing. It is as empty as a
// citation written with no text, and it gives the same finding.
function isEmptySegment({ citation, quote }) {
  if (!quote) return true;
  if (!ELLIPSIS.test(citation.quote)) return false;
  return citation.quote.split(ELLIPSIS).every((piece) => !normalizeQuoted(piece));
}

// The segments worth searching: one that normalizes to nothing (`§C5 ""`, or a piece that is
// only emphasis) or that is only an ellipsis claims no text, so it is dropped. It is the only
// filter: a dropped segment does not empty the citation, only a citation left with no segment
// at all is empty.
const searchableSegments = (citation, quote) => quoteSegments(citation, quote)
  .filter((segment) => !isEmptySegment(segment));

// A citation is in the haystack when every one of its searchable segments is, each with its own
// ellipsis chain: a cell that already cites `§C5 "…"` inside its own text needs both parts there.
// The segments are a parameter, never recomputed here: every search goes through the guard that
// dropped the empty ones, and `quoteSegments` runs once per citation.
function wholeQuoteIsIn(haystack, segments) {
  return segments.every((segment) => quoteIsIn(haystack, segment.citation, segment.quote));
}

// Every piece of an ellipsis chain has to appear, in the order it is written. Without an
// ellipsis the only piece is the quote already normalized: normalizing it again doubles the
// work on a line of citations left open.
function quoteIsIn(haystack, citation, quote) {
  const pieces = ELLIPSIS.test(citation.quote)
    ? citation.quote.split(ELLIPSIS).map(normalizeQuoted).filter(Boolean)
    : [quote];
  let from = 0;
  for (const piece of pieces) {
    const at = haystack.indexOf(piece, from);
    if (at === -1) return false;
    from = at + piece.length;
  }
  return true;
}

// The 1-based lines that sit under `## Recorridos`, up to the next `## ` heading. A heading inside
// a fenced block is code, not a heading.
const FENCE = /^(?:```|~~~)/;
function linesUnderWalkthroughs(text) {
  const inside = new Set();
  let fenced = false;
  let walkthroughs = false;
  String(text ?? '').replace(/\r/g, '').split('\n').forEach((line, i) => {
    if (FENCE.test(line.trim())) {
      fenced = !fenced;
    } else if (!fenced && /^##\s/.test(line)) {
      walkthroughs = /^##\s+Recorridos\s*$/.test(line);
      return;
    }
    if (walkthroughs) inside.add(i + 1);
  });
  return inside;
}

// The text an option of the blocks file pastes: the `Después` of each of its edits as one stretch,
// with the citations it carries cut out, like the spec.
function pastedText(option) {
  return normalizeQuoted(stripCitations(option.edits.map((edit) => edit.after ?? '').join('\n')));
}

// Where a segment of a block citation is searched: a piece of the citation (or the citation with
// no `§`), in the option it names; the text of a nested citation anchored `§P<n>-<letra>`, in the
// `Después` of that option; the text of a nested citation with any other anchor, in the spec,
// which is the only place that holds it. A nested citation anchored to an option that does not
// exist is not found: this branch reports `opcion-inexistente` for the citation's own anchor only.
function blockSegmentIsIn(segment, option, blocks, haystack, pasted) {
  if (segment.anchor === null) return quoteIsIn(pasted(option), segment.citation, segment.quote);
  const nested = BLOCK_ANCHOR.exec(segment.anchor);
  if (!nested) return quoteIsIn(haystack, segment.citation, segment.quote);
  const other = blocks.get(`P${nested[1]}`)?.get(nested[2].toLowerCase());
  return other ? quoteIsIn(pasted(other), segment.citation, segment.quote) : false;
}

// `before` is the spec as it was reviewed (the copy kept before applying the blocks). With it, a
// quote that is only there is valid and counted in `fromReviewed`, except under `## Recorridos`:
// a step describes what the spec does now, so citing replaced text is `cita-desactualizada`.
// `blocks` is the `findings` of the blocks file: with it, a citation anchored `§P<n>-<letra>` is
// searched in the text that option pastes and counted in `fromBlocks`.
export function checkCitations(specText, docs, specName = 'spec', { before = null, blocks = null } = {}) {
  const haystack = normalizeQuoted(stripCitations(specText));
  const reviewed = before === null ? null : normalizeQuoted(stripCitations(before));
  const errors = tooLongLines(specText, specName);
  let checked = 0;
  let fromReviewed = 0;
  let fromBlocks = 0;
  // The text each option pastes, read once: a nested citation of a block reads a second option, and
  // the same option comes back on every line of the patch.
  const pastedTexts = new Map();
  const pasted = (option) => {
    if (!pastedTexts.has(option)) pastedTexts.set(option, pastedText(option));
    return pastedTexts.get(option);
  };
  // A missing document contributes no citations and its findings carry a placeholder name.
  for (const doc of docs ?? []) {
    const name = doc?.name ?? '—';
    errors.push(...tooLongLines(doc?.text, name));
    const walkthroughLines = reviewed === null ? new Set() : linesUnderWalkthroughs(doc?.text);
    for (const citation of scanCitations(doc?.text ?? '')) {
      const hasQuote = citation.quote !== null;
      // A bare `ver §8.6` points at a place, it does not claim any text.
      if (!hasQuote && citation.lineNumber === null) continue;
      checked++;
      if (citation.lineNumber !== null) {
        errors.push({
          code: 'cita-por-linea',
          doc: name,
          line: citation.line,
          detail: `§${citation.anchor} · línea ${citation.lineNumber} (cita por número de línea)`,
        });
        continue;
      }
      const quote = normalizeQuoted(citation.quote);
      if (!quote) {
        errors.push({ code: 'cita-vacia', doc: name, line: citation.line, detail: citation.quote.trim() });
        continue;
      }
      // A citation whose segments leave nothing to search claims no text at all: `§M3 «§C5 ""»`
      // and `§M3 "…"` would find the empty string in every haystack. It is empty, not missing,
      // and the check runs before any search so every haystack inherits it. A single empty
      // segment (`§M3 «… §C5 "texto"»`) is dropped and the rest is searched.
      const segments = searchableSegments(citation, quote);
      if (segments.length === 0) {
        errors.push({ code: 'cita-vacia', doc: name, line: citation.line, detail: citation.quote.trim() });
        continue;
      }
      // A citation anchored to an option of the blocks file cites text the spec does not hold until
      // the option is pasted: each of its segments is searched where its text lives, and only there.
      if (blocks !== null) {
        const block = BLOCK_ANCHOR.exec(citation.anchor);
        if (block) {
          const option = blocks.get(`P${block[1]}`)?.get(block[2].toLowerCase());
          if (!option) {
            errors.push({
              code: 'opcion-inexistente',
              doc: name,
              line: citation.line,
              detail: `§${citation.anchor} (no hay bloque ${citation.anchor})`,
            });
            continue;
          }
          if (segments.every((segment) => blockSegmentIsIn(segment, option, blocks, haystack, pasted))) {
            fromBlocks++;
            continue;
          }
          errors.push({ code: 'cita-inexistente', doc: name, line: citation.line, detail: citation.quote.trim() });
          continue;
        }
      }
      if (wholeQuoteIsIn(haystack, segments)) continue;
      if (reviewed !== null && wholeQuoteIsIn(reviewed, segments)) {
        fromReviewed++;
        if (walkthroughLines.has(citation.line)) {
          errors.push({ code: 'cita-desactualizada', doc: name, line: citation.line, detail: citation.quote.trim() });
        }
        continue;
      }
      errors.push({
        code: 'cita-inexistente',
        doc: name,
        line: citation.line,
        detail: citation.quote.trim(),
      });
    }
  }
  return { checked, errors, fromReviewed, fromBlocks };
}

// Reads a file as LF text; an unreadable file is a usage error, not a finding.
function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  } catch {
    console.error(`no se pudo leer ${file}`);
    process.exit(2);
  }
}

// The skill calls its scripts through a junction: Node loads the real path of the module while
// argv[1] keeps the junction (and --preserve-symlinks-main loads the junction one), so both are
// accepted, or the CLI exits 0 having done nothing.
function isRunDirectly(moduleUrl) {
  try {
    const invoked = process.argv[1];
    return [invoked, fs.realpathSync(invoked)].some((file) => moduleUrl === pathToFileURL(file).href);
  } catch {
    return false;
  }
}

const USAGE = 'uso: node check-citas.mjs <spec.md> <doc.md> [<doc.md> …] [--antes <spec revisado>] [--bloques <bloques.md>]';

// The two flags may come in any order, before or after the paths. A flag with no value, or whose
// next word is another flag, is a usage error: a file is never named `--…`.
const FLAGS = new Set(['--antes', '--bloques']);
function readArgs(args) {
  const paths = [];
  const values = new Map();
  for (let i = 0; i < args.length; i++) {
    if (!FLAGS.has(args[i])) {
      paths.push(args[i]);
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) return null;
    values.set(args[i], value);
    i++;
  }
  return { paths, before: values.get('--antes') ?? null, blocks: values.get('--bloques') ?? null };
}

if (isRunDirectly(import.meta.url)) {
  const args = readArgs(process.argv.slice(2));
  const [specPath, ...docPaths] = args?.paths ?? [];
  if (!args || !specPath || docPaths.length === 0) {
    console.error(USAGE);
    process.exit(2);
  }
  const spec = readText(specPath);
  const docs = docPaths.map((file) => ({ name: file, text: readText(file) }));
  const before = args.before === null ? null : readText(args.before);
  const blocks = args.blocks === null ? null : parseBlocks(readText(args.blocks)).findings;
  const result = checkCitations(spec, docs, specPath, { before, blocks });
  for (const e of result.errors) console.log(`ERROR ${e.code} ${e.doc}:${e.line}: ${e.detail}`);
  console.log(`${result.checked} citas · ${result.errors.length} errores`
    + (before === null ? '' : ` · ${result.fromReviewed} del spec revisado`)
    + (blocks === null ? '' : ` · ${result.fromBlocks} de los bloques`));
  process.exit(result.errors.length ? 1 : 0);
}
