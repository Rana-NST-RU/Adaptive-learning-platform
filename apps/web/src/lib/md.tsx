// Minimal inline formatting for learner-facing text: **bold**, `code` and,
// since Step 48, math in LaTeX: $…$ inline and $$…$$ on its own line.
//
// Math follows the pandoc rule so prices stay text: an opening $ must be
// followed by a non-space, a closing $ preceded by one and not followed by a
// digit ("$5 and $10" is not math). Agent-written text reaches this, so KaTeX
// runs with trust off (no \href, \url or HTML commands), macro expansion
// capped and errors shown in place instead of thrown.
import { Fragment } from 'react';
import katex from 'katex';

const TOKENS = /(\$\$[^$]+?\$\$|\$(?=\S)(?:[^$\\\n]|\\.)+?(?<=\S)\$(?!\d)|\*\*[^*]+\*\*|`[^`]+`)/g;
const MAX_TEX = 1_000;

export function renderTex(tex: string, display: boolean): string | null {
  if (tex.length > MAX_TEX) return null;
  return katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: 'ignore',
    maxSize: 20,
    maxExpand: 200,
    output: 'htmlAndMathml',
  });
}

export function Inline({ text }: { text: string }) {
  const parts = text.split(TOKENS);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('$$') && p.endsWith('$$') && p.length > 4) {
          const html = renderTex(p.slice(2, -2).trim(), true);
          if (html) return <span key={i} className="my-2 block overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />;
        } else if (p.startsWith('$') && p.endsWith('$') && p.length > 2) {
          const html = renderTex(p.slice(1, -1), false);
          if (html) return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
        } else if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
          return <strong key={i}>{p.slice(2, -2)}</strong>;
        } else if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
          return (
            <code key={i} className="rounded px-1 font-mono text-[0.9em]" style={{ background: 'var(--accent-soft)' }}>
              {p.slice(1, -1)}
            </code>
          );
        }
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}
