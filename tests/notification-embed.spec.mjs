import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

// The dashboard's notification card: the page shows the title and message the dashboard puts in its address, as plain
// text, and the general card when the address carries neither. It never reads the inbox (only the dashboard may).
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const english = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).interface;
const source = readFileSync(new URL('../src/app/embed/notification/default/page.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const exports = {};
const fetched = [];
vm.runInNewContext(code, {
  exports,
  fetch: async (url) => { fetched.push(String(url)); throw new Error('no inbox'); },
  require: (name) => {
    if (name === 'next-intl/server') return { getTranslations: async () => (key) => english[key] ?? key };
    if (name === 'lucide-react') return {
      Bell: () => React.createElement('i', { 'data-icon': 'bell' }),
      StickyNote: () => React.createElement('i', { 'data-icon': 'note' }),
    };
    return require(name);
  },
});

async function render(query) {
  return renderToStaticMarkup(await exports.default({ searchParams: Promise.resolve(query) }));
}

test('the notification shows its own title and message from the address', async () => {
  const html = await render({ notification_id: 'n1', surface_id: 'default', title: 'Buy milk', message: 'Due at 18:00' });
  assert.match(html, /<h3[^>]*>Buy milk<\/h3>/);
  assert.match(html, /<p[^>]*>Due at 18:00<\/p>/);
  assert.match(html, /data-icon="note"/);
  assert.doesNotMatch(html, new RegExp(english.ma27c7457585c));
  assert.deepEqual(fetched, [], 'the page never asks the inbox');
});

test('title and message are plain text, never markup', async () => {
  const html = await render({ title: '<img src=x onerror=alert(1)>', message: '<b>bold</b>' });
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
});

test('a title without a message shows the title alone', async () => {
  const html = await render({ title: 'Buy milk', message: ['', 'ignored'] });
  assert.match(html, /<h3[^>]*>Buy milk<\/h3>/);
  assert.doesNotMatch(html, /<p/);
});

test('a dashboard that passes neither gets the general card', async () => {
  const html = await render({ notification_id: 'n1', surface_id: 'default' });
  assert.match(html, new RegExp(`<h3[^>]*>${english.ma27c7457585c}</h3>`));
  assert.match(html, new RegExp(english.m21c953b6f840.replace('.', '\\.')));
  assert.match(html, /data-icon="bell"/);
  assert.deepEqual(fetched, []);
});
