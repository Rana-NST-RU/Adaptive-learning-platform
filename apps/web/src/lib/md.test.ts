import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Inline, renderTex } from './md';

const html = (text: string) => renderToStaticMarkup(createElement(Inline, { text }));

describe('Inline math (Step 48)', () => {
  it('renders $…$ inline and $$…$$ as a block, next to bold and code', () => {
    const out = html('If $P(A) = \\frac{1}{6}$ then **complement**: $$P(A^c) = 1 - P(A)$$ and `x`');
    expect(out).toContain('class="katex"');
    expect(out).toContain('<mfrac>'); // MathML for screen readers
    expect(out).toContain('katex-display');
    expect(out).toContain('<strong>complement</strong>');
    expect(out).toContain('<code');
  });

  it('leaves prices and lone dollar signs as text', () => {
    for (const t of ['It costs $5 and $10.', 'Pay $ 3 now', 'A single $ sign']) {
      expect(html(t)).not.toContain('katex');
    }
  });

  it('is safe with untrusted TeX: no links or raw HTML, errors shown in place, size capped', () => {
    expect(renderTex('\\href{javascript:alert(1)}{x}', false)).not.toMatch(/<a |href=/); // refused, shown as red text
    expect(renderTex('\\htmlId{x}{y}', false)).not.toMatch(/id="x"/);
    expect(html('$<img src=x onerror=alert(1)>$')).not.toContain('<img');
    expect(renderTex('\\frac{1}{', false)).toContain('katex-error');
    expect(renderTex('x'.repeat(2000), false)).toBeNull();
    expect(html(`$${'x'.repeat(2000)}$`)).toContain('xxxx'); // too long to render: shown as text
  });
});
