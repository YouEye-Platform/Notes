import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A plain click on an <a target="_top"> inside a frame: the dashboard's frames may not
// navigate the top window, so the embed asks the host to open the link (youeye:open).
const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

function runEmbedScript({ framed = true } = {}) {
  const source = read('src/lib/embed/index.tsx');
  const script = source.match(/const EMBED_PROTOCOL_SCRIPT = `([\s\S]*?)`;/)[1];
  const posted = [];
  const listeners = {};
  const window = {
    postMessage: (m) => posted.push(m),
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  window.parent = framed ? { postMessage: (m) => posted.push(m) } : window;
  const document = {
    readyState: 'complete',
    documentElement: { scrollHeight: 100, offsetHeight: 100, clientHeight: 100 },
    body: { scrollHeight: 100, offsetHeight: 100 },
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  new Function('window', 'document', 'ResizeObserver', script)(window, document, undefined);
  const click = (link, extra = {}) => {
    let prevented = false;
    const event = {
      button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false,
      target: { closest: (selector) => (link && selector === 'a[target="_top"]' && link.target === '_top' ? link : null) },
      preventDefault: () => { prevented = true; },
      ...extra,
    };
    listeners.click(event);
    return prevented;
  };
  return { posted, click, listeners };
}

test('embed script posts youeye:open with the absolute URL of a _top link', () => {
  const { posted, click } = runEmbedScript();
  const link = { target: '_top', href: 'https://notes.example.test/notes/42' };
  assert.equal(click(link), true);
  assert.deepEqual(posted.filter((m) => m.type === 'youeye:open'), [{ type: 'youeye:open', url: link.href }]);
});

test('embed script ignores modified clicks, prevented clicks and other links', () => {
  const { posted, click } = runEmbedScript();
  const link = { target: '_top', href: 'https://notes.example.test/' };
  for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }]) {
    assert.equal(click(link, extra), false, JSON.stringify(extra));
  }
  assert.equal(click({ target: '_blank', href: 'https://notes.example.test/' }), false);
  assert.equal(click(null), false);
  assert.deepEqual(posted.filter((m) => m.type === 'youeye:open'), []);
  assert.match(read('src/lib/embed/index.tsx'), /\{ type: "youeye:open", url \}/, 'the protocol comment lists it');
});

test('embed script does nothing outside a frame', () => {
  const { posted, listeners } = runEmbedScript({ framed: false });
  assert.equal(listeners.click, undefined);
  assert.deepEqual(posted, []);
});
