// @ts-check

// `limitcast results --html`: the Markdown reports as one self-contained page (no scripts, no network).

/** @param {string} s */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Inline Markdown: **bold**, `code`, _italic_. @param {string} s */
const inline = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/(^|\s)_(.+?)_(?=\s|$|[.,;:])/g, '$1<em>$2</em>');

/**
 * The subset of Markdown limitcast's reports use: headings, bullet lists, tables, paragraphs.
 * @param {string} md
 */
export function mdToHtml(md) {
  const out = [];
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (line.startsWith('- ')) {
      out.push('<ul>');
      for (; i < lines.length && lines[i].startsWith('- '); i++) out.push(`<li>${inline(lines[i].slice(2))}</li>`);
      i--;
      out.push('</ul>');
    } else if (line.startsWith('|')) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith('|'); i++) rows.push(lines[i]);
      i--;
      const cells = (/** @type {string} */ r) =>
        r
          .slice(1, r.endsWith('|') ? -1 : undefined)
          .split('|')
          .map((c) => c.trim());
      const [head, sep, ...body] = rows;
      const right = sep ? cells(sep).map((c) => c.endsWith(':')) : [];
      const td = (/** @type {string} */ tag, /** @type {string} */ c, /** @type {number} */ j) =>
        `<${tag}${right[j] ? ' class="num"' : ''}>${inline(c)}</${tag}>`;
      out.push(
        '<div class="table"><table>',
        `<thead><tr>${cells(head)
          .map((c, j) => td('th', c, j))
          .join('')}</tr></thead>`,
        `<tbody>${body
          .map(
            (r) =>
              `<tr>${cells(r)
                .map((c, j) => td('td', c, j))
                .join('')}</tr>`,
          )
          .join('')}</tbody>`,
        '</table></div>',
      );
    } else if (line.startsWith('    ') || line.startsWith('```')) {
      // Pre-formatted blocks (the status table) keep their alignment.
      const fenced = line.startsWith('```');
      const block = [];
      for (i += fenced ? 1 : 0; i < lines.length && (fenced ? !lines[i].startsWith('```') : lines[i].startsWith('    ')); i++)
        block.push(fenced ? lines[i] : lines[i].slice(4));
      if (!fenced) i--;
      out.push(`<pre>${esc(block.join('\n'))}</pre>`);
    } else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  return out.join('\n');
}

/**
 * @param {string} md
 * @param {{title:string, generated:string, overview?:string}} o
 */
export function htmlPage(md, { title, generated, overview = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { --bg: #fbfaf7; --fg: #1d1c1a; --muted: #5f5c55; --line: #e4e0d8; --card: #ffffff; --accent: #c2410c; --code-bg: #f1ede6; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #141312; --fg: #eeeae2; --muted: #a8a399; --line: #2c2a27; --card: #1b1a18; --accent: #f97316; --code-bg: #24221f; color-scheme: dark; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 32px max(16px, env(safe-area-inset-right, 0px)) 64px max(16px, env(safe-area-inset-left, 0px)); }
main.wide { max-width: 960px; }
h1 { font-size: 1.9rem; letter-spacing: -0.02em; margin: 32px 0 8px; }
h2 { font-size: 1.3rem; margin: 32px 0 8px; padding-top: 16px; border-top: 1px solid var(--line); }
h3 { font-size: 1.05rem; margin: 20px 0 6px; }
p, li { max-width: 70ch; }
strong { color: var(--accent); }
code { font: 0.9em ui-monospace, Menlo, monospace; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; }
pre { font: 13px/1.5 ui-monospace, Menlo, monospace; background: var(--code-bg); padding: 14px 16px; border-radius: 8px; overflow-x: auto; }
.table { overflow-x: auto; }
table { border-collapse: collapse; min-width: 420px; width: 100%; font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--line); }
th { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
.num { text-align: right; }
.cards { display: flex; flex-wrap: wrap; gap: 12px; }
.card { flex: 1 1 260px; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
.card h2 { border-top: 0; margin: 0 0 8px; padding: 0; font-size: 1.05rem; }
.mark { display: inline-block; margin-left: 6px; font-size: 0.68rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.stat { font-variant-numeric: tabular-nums; font-size: 1.6rem; letter-spacing: -0.03em; margin: 0 0 6px; }
.strip-wrap { position: relative; overflow-x: auto; margin: 8px 0 16px; }
.strip { width: 100%; min-width: 672px; height: 72px; color: var(--muted); }
.strip .bar { fill: var(--accent); }
.strip .evt { fill: var(--muted); }
table.day-table { position: absolute; width: 1px; height: 1px; min-width: 0; overflow: hidden; clip: rect(0 0 0 0); }
@media (max-width: 700px) { .card { flex-basis: 100%; } }
footer { margin-top: 48px; color: var(--muted); font-size: 0.9rem; }
</style>
</head>
<body>
<main${overview ? ' class="wide"' : ''}>
${overview}
${mdToHtml(md)}
<footer>Generated by limitcast on ${esc(generated)} from data on this computer. https://limitcast.dev</footer>
</main>
</body>
</html>
`;
}
