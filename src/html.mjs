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
.mark { display: inline-block; font-size: 0.68rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.stat { font-variant-numeric: tabular-nums; font-size: 1.6rem; letter-spacing: -0.03em; margin: 0 0 6px; }
table.day-table { position: absolute; width: 1px; height: 1px; min-width: 0; overflow: hidden; clip: rect(0 0 0 0); }
footer { margin-top: 48px; color: var(--muted); font-size: 0.9rem; }
body.app { background: #0c0d10; color: #f4f1ea; font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
body.app p, body.app li { max-width: none; }
body.app .shell { display: flex; min-height: 100vh; }
body.app .side { width: 228px; flex: none; background: #101114; border-right: 1px solid #26282e; padding: 18px 12px 16px; position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; }
body.app .brand { display: flex; align-items: center; gap: 8px; color: #ff6a1a; font-weight: 700; letter-spacing: -0.03em; font-size: 15px; margin: 2px 8px 18px; }
body.app .logo { width: 22px; height: 22px; border-radius: 6px; background: #ff6a1a; color: #1a0d06; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800; }
body.app .nav-label { margin: 16px 10px 6px; color: #6f6c66; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; }
body.app .side a { display: block; color: #c9c5bc; text-decoration: none; border-radius: 8px; padding: 8px 10px; margin: 1px 0; }
body.app .side a.on { background: #2a2c33; color: #fff; }
body.app .side a:hover { background: #22242b; color: #fff; }
body.app .side-foot { margin-top: auto; color: #6f6c66; font-size: 12px; line-height: 1.4; padding: 10px; }
body.app .stage { flex: 1; min-width: 0; background: #34383f; padding: 26px 28px 72px; }
body.app .top { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 18px; }
body.app .kicker { margin: 0 0 2px; color: #c8c4bb; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
body.app h1 { margin: 0; border: 0; padding: 0; font-size: 32px; font-weight: 650; letter-spacing: -0.04em; line-height: 1.05; }
body.app h2 { margin: 0; border: 0; padding: 0; color: #f4f1ea; }
body.app .when { margin: 8px 0 0; color: #d5d1c9; font-size: 13px; }
body.app .top-side { display: flex; align-items: center; gap: 12px; }
body.app .rangebar { background: #1a1c21; border: 1px solid #32343c; border-radius: 10px; padding: 4px 4px 0; }
body.app .pill { display: inline-block; color: #fff; font-size: 13px; font-weight: 650; padding: 6px 12px 8px; border-bottom: 2px solid #ff6a1a; }
body.app .run { color: #ffb088; font-size: 13px; font-variant-numeric: tabular-nums; }
body.app .hero-row { display: grid; grid-template-columns: minmax(260px, 0.92fr) minmax(420px, 1.5fr) minmax(210px, 0.7fr); gap: 14px; align-items: stretch; }
body.app .mid-row { display: grid; grid-template-columns: 1.15fr 1fr 0.9fr; gap: 14px; margin-top: 14px; }
body.app .grid.two { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 14px; margin-top: 14px; }
body.app .card { background: #16181d; border: 1px solid #2a2d34; border-radius: 18px; padding: 16px 16px 14px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.05), 0 12px 28px rgba(0,0,0,0.18); }
body.app .hero-row .card { min-height: 268px; }
body.app .card-h { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
body.app .card h2 { font-size: 13px; font-weight: 600; color: #b7b3ab; }
body.app .mark { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: #b7b3ab; border: 1px solid #3a3d46; border-radius: 999px; padding: 3px 7px; background: #121318; }
body.app .stat { font-size: 52px; font-weight: 640; letter-spacing: -0.05em; line-height: 0.95; margin: 16px 0 8px; color: #fff; }
body.app .stat.fit { font-size: 30px; line-height: 1.1; }
body.app .sub { color: #d4d0c8; font-size: 13px; margin: 0 0 12px; }
body.app .fine, body.app .legacy { color: #9a978f; font-size: 12px; line-height: 1.45; }
body.app .hero { display: flex; flex-direction: column; }
body.app .hero .fine { margin-top: auto; }
body.app .cmp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 4px 0 12px; padding-top: 10px; border-top: 1px solid #2a2d34; }
body.app .cmp span { display: block; color: #8e8b84; font-size: 11px; }
body.app .cmp strong { display: block; margin-top: 2px; color: #fff; font-size: 14px; font-weight: 650; font-variant-numeric: tabular-nums; }
body.app .heat { height: 100%; display: flex; flex-direction: column; justify-content: center; }
body.app .heat-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
body.app .heat-count { margin: 0; color: #ff6a1a; font-size: 13px; font-variant-numeric: tabular-nums; }
body.app .heat-count strong { color: #ff6a1a; font-size: 28px; font-weight: 650; letter-spacing: -0.04em; margin-right: 4px; }
body.app .heat-scroll { overflow-x: auto; margin-top: 12px; }
body.app .heat-plot { width: max-content; margin-inline: auto; }
body.app .heat-months { display: grid; grid-auto-flow: column; grid-auto-columns: 15px; gap: 3px; height: 14px; margin: 0 0 4px 30px; color: #b7b3ab; font-size: 10px; }
body.app .heat-months span { white-space: nowrap; overflow: visible; }
body.app .heat-body { display: flex; gap: 6px; align-items: start; }
body.app .dows { display: grid; grid-template-rows: repeat(7, 15px); gap: 3px; width: 24px; color: #9a978f; font-size: 10px; line-height: 15px; }
body.app .cells { display: grid; grid-template-rows: repeat(7, 15px); grid-auto-flow: column; grid-auto-columns: 15px; gap: 3px; }
body.app .sq { width: 15px; height: 15px; border-radius: 3px; background: #2a2d34; display: block; }
body.app .sq.lv1 { background: #6b3414; }
body.app .sq.lv2 { background: #c45112; }
body.app .sq.lv3 { background: #ff6a1a; }
body.app .sq.lv4 { background: #ffd0b0; }
body.app .ring-card { text-align: center; }
body.app .ring-wrap { position: relative; width: 168px; height: 168px; margin: 18px auto 8px; }
body.app .ring { width: 168px; height: 168px; display: block; }
body.app .ring-mid { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 28px; font-weight: 650; letter-spacing: -0.04em; }
body.app .spark { width: 100%; height: 64px; display: block; margin: 4px 0 8px; }
body.app .chart-card { margin-top: 14px; }
body.app .area { width: 100%; height: 240px; display: block; }
body.app .card table { min-width: 0; font-size: 12.5px; }
body.app .card th { font-size: 10px; }
body.app .report { margin-top: 28px; background: #16181d; border: 1px solid #2a2d34; border-radius: 18px; padding: 8px 22px 22px; }
body.app .report h1 { font-size: 26px; margin: 18px 0 8px; }
body.app .report h2 { border-top: 1px solid #2c2f36; padding-top: 16px; margin-top: 22px; font-size: 18px; }
body.app code, body.app pre { background: #101114; color: #f4f1ea; }
body.app th, body.app td { border-bottom-color: #2c2f36; }
body.app th { color: #9a978f; }
body.app footer { color: #9a978f; }
body.app strong { color: #ff8a3d; }
@media (max-width: 1100px) {
  body.app .shell { display: block; }
  body.app .side { position: relative; width: auto; height: auto; }
  body.app .hero-row, body.app .mid-row, body.app .grid.two { grid-template-columns: 1fr; }
  body.app .stat { font-size: 42px; }
}
</style>
</head>
<body${overview ? ' class="app"' : ''}>
${
  overview
    ? `<div class="shell"><aside class="side"><p class="brand"><span class="logo" aria-hidden="true">L</span>limitcast</p><p class="nav-label">Overview</p><a class="on" href="#overview">Overview</a><p class="nav-label">Measured</p><a href="#context">Context</a><a href="#forecast">Forecast</a><a href="#guard">Guard</a><a href="#use">Recorded use</a><a href="#report">Full report</a><p class="side-foot">On this computer. Nothing is uploaded.</p></aside><div class="stage">${overview}<section class="report" id="report">${mdToHtml(md)}<footer>Generated by limitcast on ${esc(generated)} from data on this computer. https://limitcast.dev</footer></section></div></div>`
    : `<main>${mdToHtml(md)}<footer>Generated by limitcast on ${esc(generated)} from data on this computer. https://limitcast.dev</footer></main>`
}
</body>
</html>
`;
}
