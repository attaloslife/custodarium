// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { htmlToPlainText, sanitizeNoteHtml } from '../src/dashboard/sanitize';

describe('rich-text note sanitisation', () => {
  it('keeps safe formatting and normalises tags', () => {
    const cleaned = sanitizeNoteHtml(
      '<p><b>Bold</b> <i>Italic</i> <u>Under</u> <strike>Strike</strike></p>' +
        '<ul><li>One</li></ul><ol><li>Two</li></ol><h1>Heading</h1><blockquote>Quote</blockquote>',
    );
    expect(cleaned).toContain('<strong>Bold</strong>');
    expect(cleaned).toContain('<em>Italic</em>');
    expect(cleaned).toContain('<u>Under</u>');
    expect(cleaned).toContain('<s>Strike</s>');
    expect(cleaned).toContain('<ul><li>One</li></ul>');
    expect(cleaned).toContain('<ol><li>Two</li></ol>');
    expect(cleaned).toContain('<h2>Heading</h2>');
    expect(cleaned).toContain('<blockquote>Quote</blockquote>');
  });

  it('removes scripts, dangerous elements and all event/style attributes', () => {
    const cleaned = sanitizeNoteHtml(
      '<p onclick="alert(1)" style="color:red">Hello <strong onmouseover="x()">there</strong></p>' +
        '<script>alert("xss")</script>' +
        '<style>body{display:none}</style>' +
        '<iframe src="https://evil.test"></iframe>' +
        '<img src="x" onerror="alert(1)" />' +
        '<svg onload="alert(1)"><circle /></svg>' +
        '<video src="x"></video>' +
        '<object data="x"></object>' +
        '<form><input value="x" /></form>',
    );
    expect(cleaned).toBe('<p>Hello <strong>there</strong></p>');
    expect(cleaned).not.toContain('alert');
    expect(cleaned).not.toContain('onclick');
    expect(cleaned).not.toContain('script');
    expect(cleaned).not.toContain('iframe');
    expect(cleaned).not.toContain('img');
  });

  it('unwraps unknown tags but preserves their safe text', () => {
    const cleaned = sanitizeNoteHtml('<div><span>Keep <custom-tag>this</custom-tag></span></div>');
    expect(cleaned).toBe('<p>Keep this</p>');
  });

  it('allows only safe link protocols and adds noopener attributes', () => {
    const safe = sanitizeNoteHtml(
      '<a href="https://example.test/page?x=1&amp;y=2" onclick="alert(1)" target="_self">Link</a>',
    );
    expect(safe).toBe(
      '<a href="https://example.test/page?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">Link</a>',
    );
    expect(sanitizeNoteHtml('<a href="mailto:test@example.test">Mail</a>')).toContain('mailto:');
    expect(sanitizeNoteHtml('<a href="tel:+123">Call</a>')).toContain('target="_blank"');

    for (const bad of [
      '<a href="javascript:alert(1)">Bad</a>',
      '<a href="JaVaScRiPt:alert(1)">Bad</a>',
      '<a href="java\nscript:alert(1)">Bad</a>',
      '<a href="data:text/html,<script>alert(1)</script>">Bad</a>',
      '<a href="vbscript:msgbox(1)">Bad</a>',
      '<a href="/relative">Bad</a>',
    ]) {
      const output = sanitizeNoteHtml(bad);
      expect(output).not.toContain('href=');
      expect(output).not.toContain('javascript');
      expect(output).not.toContain('data:');
      expect(output).not.toContain('vbscript');
    }
  });

  it('returns empty string for empty input and converts to plain text for search', () => {
    expect(sanitizeNoteHtml('')).toBe('');
    expect(htmlToPlainText('<p>Hello <strong>world</strong></p><ul><li>Item</li></ul>')).toBe(
      'Hello worldItem',
    );
  });
});
