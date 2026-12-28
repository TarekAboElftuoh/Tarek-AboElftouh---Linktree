/**
 * Hallmark Anti-AI-Slop Design Linter (sloplint)
 * Audits index.html, src/**\/*.ts, src/styles/**\/*.css and api/**\/*.js.
 * Inspired by Nutlope/hallmark.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MAX_LINES = 240;

function walk(dir, extension) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const name = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(name, extension);
    return entry.name.endsWith(extension) ? [name] : [];
  });
}

const load = (name) => ({ name, text: fs.readFileSync(path.join(ROOT, name), 'utf8') });

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('[ERROR] index.html not found.');
  process.exit(1);
}

const page = load('index.html');
const scripts = walk('src', '.ts').map(load);
const styles = walk('src/styles', '.css').map(load);
const api = walk('api', '.js').map(load);
const all = [page, ...scripts, ...styles, ...api];
const html = page.text;
const css = [html, ...styles.map((file) => file.text)].join('\n');

// Every match as "file:line".
function find(files, pattern) {
  return files.flatMap(({ name, text }) =>
    Array.from(text.matchAll(new RegExp(pattern.source, 'gi')), (match) => {
      return `${name}:${text.slice(0, match.index).split('\n').length}`;
    })
  );
}

const ban = (files, pattern) => () => {
  const hits = find(files, pattern);
  return { passed: !hits.length, detail: hits.length ? hits.join(', ') : 'None found.' };
};

const need = (passed, ok, missing) => () => ({
  passed: Boolean(passed),
  detail: passed ? ok : missing
});

function personSchema() {
  const blocks = html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi);
  try {
    const nodes = Array.from(blocks, (m) => JSON.parse(m[1])).flatMap((d) => d['@graph'] || [d]);
    const person = nodes.find((node) => node['@type'] === 'Person');
    return { passed: Boolean(person), detail: person ? `Person: ${person.name}` : 'No Person.' };
  } catch (_) {
    return { passed: false, detail: 'JSON-LD syntax is invalid.' };
  }
}

function lineBudget() {
  const long = all
    .map(({ name, text }) => ({ name, lines: text.replace(/\n$/, '').split('\n').length }))
    .filter((file) => file.lines > MAX_LINES)
    .map((file) => `${file.name} (${file.lines})`);
  const detail = long.length ? long.join(', ') : `${all.length} files within ${MAX_LINES}.`;
  return { passed: !long.length, detail };
}

const gates = [
  ['No transition: all', ban(all, /transition(-property)?\s*:\s*["']?all\b/)],
  ['No cursor: none', ban(all, /cursor\s*[:=]\s*["']?none\b/)],
  [
    'No HTML string sinks in src/',
    ban(scripts, /\b(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write/)
  ],
  ['No inline event handlers in index.html', ban([page], /<[a-z][^>]*?\son[a-z]+\s*=/)],
  [`Max ${MAX_LINES} lines per source file`, lineBudget],
  [':focus-visible present', need(css.includes(':focus-visible'), 'Visible keyboard focus.', 'No :focus-visible rule.')],
  [
    'prefers-reduced-motion present',
    need(/@media[^{]*prefers-reduced-motion\s*:\s*reduce/.test(css), 'Motion preference query.', 'No reduced-motion query.')
  ],
  ['JSON-LD Person', personSchema],
  ['Fluid type with clamp()', need((css.match(/clamp\(/g) || []).length >= 3, '3 or more.', 'Fewer than 3.')],
  [
    'Viewport and overflow bounds',
    need(/overflow-x:\s*(hidden|clip)/.test(css) && html.includes('name="viewport"'), 'Both set.', 'One is missing.')
  ]
];

console.log('\nHALLMARK DESIGN LINTER (sloplint.js)\n');

let failed = 0;
for (const [name, check] of gates) {
  const { passed, detail } = check();
  if (!passed) failed += 1;
  const tag = passed ? '\x1b[32m[PASS]\x1b[0m' : '\x1b[31m[FAIL]\x1b[0m';
  console.log(`${tag} ${name}\n       ${detail}`);
}

console.log(failed ? `\n${failed} gate(s) failed.\n` : `\nAll ${gates.length} gates passed.\n`);
process.exitCode = failed ? 1 : 0;
