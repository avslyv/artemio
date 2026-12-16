import { highlightText, languages } from '../../../node_modules/prism-code-editor/dist/prism/index.js';
import '../../../node_modules/prism-code-editor/dist/prism/languages/index.js';
import hljs from '../../../node_modules/@highlightjs/cdn-assets/es/highlight.min.js';
import oneC from '../../../node_modules/@highlightjs/cdn-assets/es/languages/1c.min.js';
import angelscript from '../../../node_modules/@highlightjs/cdn-assets/es/languages/angelscript.min.js';
import arcade from '../../../node_modules/@highlightjs/cdn-assets/es/languages/arcade.min.js';
import capnproto from '../../../node_modules/@highlightjs/cdn-assets/es/languages/capnproto.min.js';
import ceylon from '../../../node_modules/@highlightjs/cdn-assets/es/languages/ceylon.min.js';
import clean from '../../../node_modules/@highlightjs/cdn-assets/es/languages/clean.min.js';
import clojure from '../../../node_modules/@highlightjs/cdn-assets/es/languages/clojure.min.js';
import clojureRepl from '../../../node_modules/@highlightjs/cdn-assets/es/languages/clojure-repl.min.js';
import dns from '../../../node_modules/@highlightjs/cdn-assets/es/languages/dns.min.js';
import dts from '../../../node_modules/@highlightjs/cdn-assets/es/languages/dts.min.js';
import gams from '../../../node_modules/@highlightjs/cdn-assets/es/languages/gams.min.js';
import gauss from '../../../node_modules/@highlightjs/cdn-assets/es/languages/gauss.min.js';
import hy from '../../../node_modules/@highlightjs/cdn-assets/es/languages/hy.min.js';
import isbl from '../../../node_modules/@highlightjs/cdn-assets/es/languages/isbl.min.js';
import julia from '../../../node_modules/@highlightjs/cdn-assets/es/languages/julia.min.js';
import juliaRepl from '../../../node_modules/@highlightjs/cdn-assets/es/languages/julia-repl.min.js';
import ldif from '../../../node_modules/@highlightjs/cdn-assets/es/languages/ldif.min.js';
import livecodeserver from '../../../node_modules/@highlightjs/cdn-assets/es/languages/livecodeserver.min.js';
import lsl from '../../../node_modules/@highlightjs/cdn-assets/es/languages/lsl.min.js';
import maxima from '../../../node_modules/@highlightjs/cdn-assets/es/languages/maxima.min.js';
import mercury from '../../../node_modules/@highlightjs/cdn-assets/es/languages/mercury.min.js';
import mipsasm from '../../../node_modules/@highlightjs/cdn-assets/es/languages/mipsasm.min.js';
import nestedtext from '../../../node_modules/@highlightjs/cdn-assets/es/languages/nestedtext.min.js';
import nodeRepl from '../../../node_modules/@highlightjs/cdn-assets/es/languages/node-repl.min.js';
import openscad from '../../../node_modules/@highlightjs/cdn-assets/es/languages/openscad.min.js';
import pgsql from '../../../node_modules/@highlightjs/cdn-assets/es/languages/pgsql.min.js';
import pony from '../../../node_modules/@highlightjs/cdn-assets/es/languages/pony.min.js';
import reasonml from '../../../node_modules/@highlightjs/cdn-assets/es/languages/reasonml.min.js';
import routeros from '../../../node_modules/@highlightjs/cdn-assets/es/languages/routeros.min.js';
import scilab from '../../../node_modules/@highlightjs/cdn-assets/es/languages/scilab.min.js';
import thrift from '../../../node_modules/@highlightjs/cdn-assets/es/languages/thrift.min.js';
import x86asm from '../../../node_modules/@highlightjs/cdn-assets/es/languages/x86asm.min.js';
import zephir from '../../../node_modules/@highlightjs/cdn-assets/es/languages/zephir.min.js';

for (const [language, grammar] of Object.entries({
  '1c': oneC,
  angelscript, arcade, capnproto, ceylon, clean, clojure, 'clojure-repl': clojureRepl,
  dns, dts, gams, gauss, hy, isbl, julia, 'julia-repl': juliaRepl, ldif, livecodeserver, lsl,
  maxima, mercury, mipsasm, nestedtext, 'node-repl': nodeRepl, openscad, pgsql, pony,
  reasonml, routeros, scilab, thrift, x86asm, zephir,
})) {
  hljs.registerLanguage(language, grammar);
}

const languageAliases = new Map([
  ['c++', 'cpp'], ['c#', 'csharp'], ['f#', 'fsharp'], ['vb.net', 'vbnet'],
  ['golang', 'go'], ['rs', 'rust'], ['obj-c', 'objectivec'], ['objective-c', 'objectivec'],
  ['python3', 'python'], ['py3', 'python'], ['node', 'javascript'], ['nodejs', 'javascript'],
  ['ps1', 'powershell'], ['console', 'shell-session'], ['terminal', 'shell-session'],
]);

const plainLanguages = new Set(['ascii', 'none', 'plain', 'plain-text', 'plaintext', 'text', 'txt']);
const detectionLanguages = [
  'bash', 'cpp', 'csharp', 'css', 'diff', 'go', 'java', 'javascript', 'json',
  'kotlin', 'lua', 'php', 'python', 'ruby', 'rust', 'sql', 'swift', 'xml', 'yaml',
];

function lookup(label) {
  const language = languageAliases.get(label) ?? label;
  if (Object.hasOwn(languages, language) || hljs.getLanguage(language)) return language;
}

const languageNames = new Map(Object.entries({
  '1c': '1C', abap: 'ABAP', fsharp: 'F#', jsx: 'JSX', tsx: 'TSX', ini: 'INI', markup: 'HTML',
  json5: 'JSON5', toml: 'TOML', xml: 'XML', graphql: 'GraphQL', hcl: 'HCL', php: 'PHP',
  powershell: 'PowerShell', pgsql: 'PostgreSQL', openscad: 'OpenSCAD',
  'shell-session': 'Shell session',
}));
const choicesByAlias = new Map();
const prismChoices = new Map();
function addLanguage(id) {
  const name = languageNames.get(id) || hljs.getLanguage(id)?.name || id[0].toUpperCase() + id.slice(1);
  return { id, name, aliases: new Set([id]) };
}
function addAlias(choice, alias) {
  choice.aliases.add(alias);
  choicesByAlias.set(alias, choice);
}
for (const [id, grammar] of Object.entries(languages)) {
  if (plainLanguages.has(id)) continue;
  if (!prismChoices.has(grammar)) prismChoices.set(grammar, addLanguage(id));
  addAlias(prismChoices.get(grammar), id);
}
for (const id of hljs.listLanguages()) {
  if (plainLanguages.has(id)) continue;
  const aliases = [id, ...(hljs.getLanguage(id).aliases || [])];
  const existing = aliases.map(alias => choicesByAlias.get(alias)).find(Boolean);
  const choice = choicesByAlias.get(id) || existing || addLanguage(id);
  for (const alias of aliases) if (!choicesByAlias.has(alias)) addAlias(choice, alias);
}
for (const [alias, id] of languageAliases) {
  const choice = choicesByAlias.get(id);
  if (choice) addAlias(choice, alias);
}

export const codeLanguageChoices = [...new Set(choicesByAlias.values())]
  .map(({ id, name, aliases }) => ({ id, name, search: [name, ...aliases].join(' ').toLowerCase() }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

export function codeLanguageName(id) {
  return choicesByAlias.get(id)?.name;
}

export function codeLanguageId(id) {
  const label = id?.trim().toLowerCase();
  return plainLanguages.has(label) ? 'plain' : choicesByAlias.get(label)?.id;
}

export function highlightCode(source, language) {
  try {
    if (Object.hasOwn(languages, language)) return highlightText(source, language);
    if (hljs.getLanguage(language)) return hljs.highlight(source, { language, ignoreIllegals: true }).value;
  } catch { /* Leave the original code visible when a grammar fails. */ }
  return null;
}

function detect(code) {
  // Score only a sample, since a growing fence is rendered on every streamed update.
  const sample = code.slice(0, 2048).trim();
  if (sample.startsWith('{') || sample.startsWith('[')) {
    try {
      JSON.parse(sample);
      return 'json';
    } catch { /* Let the grammars score incomplete JSON or another language. */ }
  }
  if (sample.length < 12) return;
  const { language, relevance, secondBest } = hljs.highlightAuto(sample, detectionLanguages);
  if (relevance >= 3 && relevance > (secondBest?.relevance ?? 0)) return language;
}

export function resolveCodeLanguage(text, lang, codeBlockStyle) {
  const label = (lang || '').trim().split(/\s+/, 1)[0].toLowerCase()
    .replace(/^\{\./, '').replace(/\}$/, '').replace(/^language-/, '');
  const extension = label.includes('.') ? label.split('.').at(-1) : '';
  if (plainLanguages.has(label) || plainLanguages.has(extension)) return 'plain';
  return label ? lookup(label) || (extension && lookup(extension))
    : codeBlockStyle !== 'indented' && detect(text);
}

export function renderCode({ text, lang, escaped, codeBlockStyle }) {
  if (escaped) return false;
  try {
    const language = resolveCodeLanguage(text, lang, codeBlockStyle);
    if (!language || language === 'plain') return false;
    const code = highlightCode(text.replace(/\n$/, ''), language);
    return code === null ? false : `<pre><code class="language-${language}">${code}\n</code></pre>\n`;
  } catch {
    return false;
  }
}
