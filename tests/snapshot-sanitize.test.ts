import { JSDOM } from 'jsdom';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_SNAPSHOT_HTML_LENGTH,
  buildSnapshotDocument,
  sanitizeSnapshotHtml,
} from '../src/snapshots/sanitize';
import { extractPageSnapshot } from '../src/snapshots/extract';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://example.test/product',
});

beforeAll(() => {
  const globalObject = globalThis as unknown as {
    document: Document;
    Node: typeof Node;
    location: Location;
  };
  globalObject.document = dom.window.document;
  globalObject.Node = dom.window.Node as unknown as typeof Node;
  globalObject.location = dom.window.location as unknown as Location;
});

describe('snapshot sanitisation', () => {
  it('removes active content, remote loads, forms and unsafe attributes while keeping structure', () => {
    const dirty = `
      <html><head><title>Secret head</title><script>window.bad=1</script></head>
      <body>
        <h1 onclick="alert(1)">Heading</h1>
        <p class="x" id="y" style="color:red" data-x="1">Hello <strong>world</strong>
          <a href="javascript:alert(2)">bad link</a>
          <a href="https://example.test/ok" onmouseover="alert(3)" rel="opener">good link</a>
        </p>
        <img src="https://tracker.test/pixel.gif" onerror="alert(4)" />
        <iframe src="https://evil.test"></iframe>
        <svg><circle r="3" /></svg>
        <form action="https://evil.test"><input name="password" /><button>Send</button></form>
        <ul><li>One</li><li>Two</li></ul>
        <table><thead><tr><th>Key</th><th>Value</th></tr></thead>
          <tbody><tr><td>Weight</td><td>1 kg</td></tr></tbody></table>
        <p><style>body{background:url(https://evil.test)}</style><em>still here</em></p>
      </body></html>
    `;
    const clean = sanitizeSnapshotHtml(dirty);
    expect(clean).toContain('<h2>Heading</h2>');
    expect(clean).toContain('<strong>world</strong>');
    expect(clean).toContain('bad link');
    expect(clean).toContain('https://example.test/ok');
    expect(clean).toContain('<table>');
    expect(clean).toContain('<td>Weight</td>');
    expect(clean).toContain('<li>One</li>');
    expect(clean).toContain('<em>still here</em>');
    for (const forbidden of [
      '<script',
      '<style',
      '<iframe',
      '<img',
      '<svg',
      '<form',
      '<input',
      '<button',
      'onclick',
      'onmouseover',
      'onerror',
      'javascript:',
      'style=',
      'class=',
      'id=',
      'data-x',
      'rel="opener"',
      '<html',
      '<head',
      '<title',
    ]) {
      expect(clean).not.toContain(forbidden);
    }
    expect(clean).toMatch(/target="_blank"/);
    expect(clean).toMatch(/rel="noopener noreferrer"/);
  });

  it('bounds output length and builds a safe document header', () => {
    const bounded = sanitizeSnapshotHtml(`<p>${'x'.repeat(MAX_SNAPSHOT_HTML_LENGTH + 5000)}</p>`);
    expect(bounded.length).toBeLessThanOrEqual(MAX_SNAPSHOT_HTML_LENGTH);

    const documentHtml = buildSnapshotDocument({
      title: 'Drill <script>alert(1)</script>',
      url: 'https://example.test/product',
      capturedAt: '2026-12-26T12:00:00.000Z',
      bodyHtml: '<p onclick="x"><strong>Safe</strong><script>bad()</script></p>',
    });
    expect(documentHtml).toContain('<h2>Drill');
    expect(documentHtml).toContain('2026-12-26T12:00:00.000Z');
    expect(documentHtml).toContain('https://example.test/product');
    expect(documentHtml).toContain('<strong>Safe</strong>');
    expect(documentHtml).not.toContain('<script');
    expect(documentHtml).not.toContain('onclick');
    expect(documentHtml).not.toContain('<p onclick');
  });

  it('resists mutation/encoded URL payloads and strips embedded active vectors', () => {
    const dirty = `
      <!doctype html><html><body>
        <article>
          <h1>Adversarial</h1>
          <p>
            <a href="javascript&#58;alert(1)">entity js</a>
            <a href="&#106;avascript:alert(1)">entity js 2</a>
            <a href="  \t javascript:alert(1)">whitespace js</a>
            <a href="data:text/html,<script>alert(1)</script>">data url</a>
            <a href="//evil.test/x">protocol relative</a>
            <a href="https://example.test/ok" ping="https://evil.test/p" target="_self" rel="opener" download="x">safe</a>
          </p>
          <template><script>window.templateXss=1</script><p>hidden</p></template>
          <math><mtext>math</mtext></math>
          <svg><foreignObject><iframe srcdoc="<script>alert(1)</script>"></iframe></foreignObject></svg>
          <base href="https://evil.test/" />
          <meta http-equiv="refresh" content="0;url=https://evil.test" />
          <link rel="stylesheet" href="https://evil.test/x.css" />
          <picture><source srcset="https://evil.test/x.webp" /><img src="https://evil.test/x.png" /></picture>
          <video poster="https://evil.test/p.png"><source src="https://evil.test/v.mp4" /></video>
          <audio src="https://evil.test/a.mp3"></audio>
          <canvas width="10" height="10"></canvas>
          <object data="https://evil.test/o.pdf"></object>
          <embed src="https://evil.test/e.swf" />
          <form action="https://evil.test"><button formaction="https://evil.test">Send</button><input autofocus onfocus="x()" /></form>
          <div style="background:url(https://evil.test/x)" onmouseover="x()" data-x="1" id="x" class="y">Safe text</div>
          <details open ontoggle="x()"><summary>Summary</summary>Body</details>
        </article>
      </body></html>
    `;
    const clean = sanitizeSnapshotHtml(dirty);
    expect(clean).toContain('<h2>Adversarial</h2>');
    expect(clean).toContain('entity js');
    expect(clean).toContain('https://example.test/ok');
    expect(clean).toContain('Safe text');
    expect(clean).toContain('Summary');
    for (const forbidden of [
      'javascript',
      'vbscript',
      'data:',
      '//evil.test',
      'ping=',
      'templateXss',
      'srcdoc',
      '<template',
      '<script',
      '<math',
      '<svg',
      '<foreignObject',
      '<iframe',
      '<base',
      '<meta',
      '<link',
      '<picture',
      '<source',
      '<img',
      '<video',
      '<audio',
      '<canvas',
      '<object',
      '<embed',
      '<form',
      '<button',
      '<input',
      'formaction',
      'style=',
      'onmouseover',
      'onfocus',
      'ontoggle',
      'data-x',
      'id=',
      'class=',
      'target="_self"',
      'rel="opener"',
      'download=',
      'https://evil.test',
    ]) {
      expect(clean).not.toContain(forbidden);
    }
    expect(clean).toContain('target="_blank"');
    expect(clean).toContain('rel="noopener noreferrer"');
    expect(sanitizeSnapshotHtml(clean)).toBe(clean);
  });

  it('extracts a bounded inert snapshot from the page isolated world function', () => {
    dom.window.document.body.innerHTML = `
      <main>
        <h1>Page Heading</h1>
        <p onclick="evil()">Readable text
          <a href="javascript:alert(1)">unsafe</a>
          <a href="https://example.test/good">safe</a>
        </p>
        <script>window.evil = true</script>
        <img src="https://tracker.test/p.gif" />
        <form><input name="secret" /><button>Buy</button></form>
        <table><tr><td>Spec</td><td>Value</td></tr></table>
      </main>
    `;
    const snapshot = extractPageSnapshot(
      '2026-12-26T12:00:00.000Z',
      'https://example.test/product',
      'Fixture Product',
    );
    expect(snapshot).toContain('<h2>Fixture Product</h2>');
    expect(snapshot).toContain('Captured ');
    expect(snapshot).toContain('https://example.test/product');
    expect(snapshot).toContain('<h2>Page Heading</h2>');
    expect(snapshot).toContain('Readable text');
    expect(snapshot).toContain('https://example.test/good');
    expect(snapshot).toContain('<table>');
    expect(snapshot).not.toContain('<script');
    expect(snapshot).not.toContain('onclick');
    expect(snapshot).not.toContain('javascript:');
    expect(snapshot).not.toContain('<img');
    expect(snapshot).not.toContain('<form');
    expect(snapshot).not.toContain('<input');
    expect(snapshot).not.toContain('<button');

    dom.window.document.body.innerHTML = `<main><p>${'y'.repeat(MAX_SNAPSHOT_HTML_LENGTH + 5000)}</p></main>`;
    const huge = extractPageSnapshot(
      '2026-12-26T12:00:00.000Z',
      'https://example.test/large',
      'Huge page',
    );
    expect(huge.length).toBeLessThanOrEqual(MAX_SNAPSHOT_HTML_LENGTH);
  });
});
