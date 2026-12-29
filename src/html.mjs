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

/** @param {string} s */
function parseNum(s) {
  const m = /^(-?\d+(?:\.\d+)?)([kMB])?%?$/.exec(s.replace(/[$,]/g, '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  const mult = m[2] === 'B' ? 1e9 : m[2] === 'M' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
  return n * mult;
}

/** Keep the last two folders when a path does not fit beside its bar. @param {string} s */
function shortLabel(s) {
  const t = s.trim();
  const parts = t.split('/').filter(Boolean);
  const tail = parts.length >= 2 ? parts.slice(-2).join('/') : t;
  return tail.length <= 34 ? tail : `…${tail.slice(-33)}`;
}

/** @param {string[]} labels @param {number[]} values @param {string[]} texts */
function barChart(labels, values, texts) {
  const max = Math.max(1, ...values);
  const dates = labels.every((l) => /^\d{4}-\d{2}-\d{2}$/.test(l));
  const font = 'ui-sans-serif, system-ui, sans-serif';
  if (dates) {
    const w = 860;
    const plotH = 108;
    const base = 16 + plotH;
    const h = base + 22;
    const n = values.length;
    const gap = n > 20 ? 2 : 5;
    const bw = (w - gap * Math.max(0, n - 1)) / n;
    const step = n <= 16 ? 1 : Math.ceil(n / 8);
    const marks = values.map((v, i) => {
      const bh = Math.max(2, (v / max) * plotH);
      const x = i * (bw + gap);
      const rect = `<rect x="${x.toFixed(1)}" y="${(base - bh).toFixed(1)}" width="${Math.max(1, bw - 0.4).toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="#adf26b"/>`;
      const show = i % step === 0 || i === n - 1;
      const tick = show
        ? `<text x="${(x + bw / 2).toFixed(1)}" y="${h - 6}" fill="#a8b2bc" font-size="11" font-family="${font}" text-anchor="middle">${esc(labels[i].slice(5))}</text>`
        : '';
      return rect + tick;
    });
    const axis = `<line x1="0" y1="${base}" x2="${w}" y2="${base}" stroke="#30363d" stroke-width="1"/>`;
    return `<svg class="bars" viewBox="0 0 ${w} ${h}" role="img" aria-label="Values by day">${axis}${marks.join('')}</svg>`;
  }
  const rowH = 28;
  const barX = 248;
  const barMax = 430;
  const rows = values.map((v, i) => {
    const y = i * rowH;
    const bw = Math.max(2, (v / max) * barMax);
    const label = `<text x="0" y="${y + 18}" fill="#c5ced6" font-size="12" font-family="${font}">${esc(shortLabel(labels[i]))}</text>`;
    const rect = `<rect x="${barX}" y="${y + 7}" width="${bw.toFixed(1)}" height="14" rx="3" fill="#adf26b"/>`;
    const value = `<text x="${(barX + bw + 8).toFixed(1)}" y="${y + 18}" fill="#edf1f4" font-size="12" font-family="${font}">${esc(texts[i])}</text>`;
    return label + rect + value;
  });
  const width = barX + barMax + 78;
  return `<svg class="bars" viewBox="0 0 ${width} ${values.length * rowH}" role="img" aria-label="Compared values">${rows.join('')}</svg>`;
}

/** @type {Record<string, string>} */
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };

/** Undo esc, so text read back from the page is escaped only once. @param {string} s */
const unesc = (s) => s.replace(/&(?:amp|lt|gt|quot);/g, (e) => ENTITIES[e]);

/** Draw a bar chart above the first table when every row has a comparable number. @param {string} html */
function withCharts(html) {
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html);
  if (!body) return html;
  const rows = [...body[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) =>
    [...m[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => ({
      num: /class="num"/.test(c[1]),
      text: unesc(c[2].replace(/<[^>]+>/g, '')).trim(),
    })),
  );
  if (rows.length < 2) return html;
  const col = rows[0].findIndex((c) => c.num);
  if (col < 0) return html;
  const values = rows.map((r) => parseNum(r[col]?.text ?? ''));
  if (values.some((v) => v === null)) return html;
  const texts = rows.map((r) => r[col]?.text ?? '');
  const chart = barChart(labelsOf(rows), /** @type {number[]} */ (values), texts);
  return html.replace('<div class="table">', () => `${chart}<div class="table">`);
}

/** @param {{text:string}[][]} rows */
const labelsOf = (rows) => rows.map((r) => r[0]?.text ?? '');

/** One card per heading, with a chart on each comparable table. @param {string} html */
function panelize(html) {
  const parts = html.split(/(?=<h[123]>)/).filter((p) => p.trim());
  if (!parts.length) return '';
  const blocks = parts.map((p, i) => {
    const heading = /<h[123]>([\s\S]*?)<\/h[123]>/.exec(p);
    const body = p.replace(/<h[123]>[\s\S]*?<\/h[123]>/, '').trim();
    const followed = i < parts.length - 1;
    if (!body && heading && followed) return `<p class="report-kicker">${heading[1]}</p>`;
    return `<article class="card report-card">${withCharts(p)}</article>`;
  });
  return `<div class="report-grid">${blocks.join('')}</div>`;
}

/** True when a page is safe to publish over the one already on screen. @param {unknown} page */
export const dashboardPageComplete = (page) => typeof page === 'string' && page.startsWith('<!doctype html>') && page.includes('</html>');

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
:root { --bg: #101214; --fg: #edf1f4; --muted: #a8b2bc; --line: #30363d; --card: #181c21; --accent: #adf26b; --code-bg: #0b0e10; color-scheme: dark; }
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
body.app { background: #101214; color: #edf1f4; font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; height: 100vh; overflow: hidden; }
body.app p, body.app li { max-width: none; }
body.app .shell { display: flex; height: 100%; min-height: 0; overflow: hidden; }
body.app .side { width: 168px; flex: none; background: #0b0e10; border-right: 1px solid #30363d; padding: 12px 8px 10px; display: flex; flex-direction: column; overflow: auto; }
body.app .brand { display: flex; align-items: center; gap: 8px; color: #adf26b; font-weight: 700; letter-spacing: -0.03em; font-size: 15px; margin: 4px 8px 8px; padding-bottom: 10px; border-bottom: 1px solid #30363d; }
body.app .logo { width: 22px; height: 22px; border-radius: 6px; background: #adf26b; color: #15200d; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800; }
body.app .nav-label { margin: 10px 8px 4px; color: #a8b2bc; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; }
body.app .side label { display: block; position: relative; color: #c5ced6; cursor: pointer; border-radius: 0 6px 6px 0; padding: 4px 8px; margin: 0; font-size: 13px; }
body.app .pane-pick { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
body.app .side label:has(input:checked) { background: transparent; color: #adf26b; box-shadow: inset 2px 0 0 #adf26b; }
body.app .side label:hover { background: #181c21; color: #edf1f4; }
body.app .side label:has(input:checked):hover { color: #adf26b; }
body.app .side label:focus-within { outline: 2px solid #adf26b; outline-offset: 2px; }
body.app .side-foot { margin-top: auto; color: #a8b2bc; font-size: 12px; line-height: 1.4; padding: 10px; }
body.app .stage { flex: 1; min-width: 0; min-height: 0; background: #101214; padding: 12px 14px 8px; overflow: hidden; display: flex; flex-direction: column; }
body.app .pane { display: none; min-height: 0; scrollbar-color: #30363d #101214; }
body.app .pane-overview { display: block; flex: 1; overflow: auto; }
body.app .shell:has(#pane-windows:checked) .pane-overview,
body.app .shell:has(#pane-context:checked) .pane-overview,
body.app .shell:has(#pane-forecast:checked) .pane-overview,
body.app .shell:has(#pane-guard:checked) .pane-overview,
body.app .shell:has(#pane-use:checked) .pane-overview,
body.app .shell:has(#pane-report:checked) .pane-overview { display: none; }
body.app .shell:has(#pane-windows:checked) .pane-windows,
body.app .shell:has(#pane-context:checked) .pane-context,
body.app .shell:has(#pane-forecast:checked) .pane-forecast,
body.app .shell:has(#pane-guard:checked) .pane-guard,
body.app .shell:has(#pane-use:checked) .pane-use,
body.app .shell:has(#pane-report:checked) .pane-report { display: block; flex: 1; overflow: auto; }
body.app .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
body.app .top-title { display: flex; align-items: baseline; gap: 10px; }
body.app .kicker { margin: 0 0 2px; color: #a8b2bc; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
body.app h1 { margin: 0; border: 0; padding: 0; font-size: 22px; font-weight: 650; letter-spacing: -0.04em; line-height: 1.1; }
body.app h2 { margin: 0; border: 0; padding: 0; color: #edf1f4; }
body.app .when { margin: 0; color: #a8b2bc; font-size: 13px; }
body.app .top-side { display: flex; align-items: center; gap: 10px; }
body.app a.to-menu { color: #15200d; background: #adf26b; font-size: 12px; font-weight: 700; text-decoration: none; border-radius: 8px; padding: 5px 10px; }
body.app .rangebar { background: #181c21; border: 1px solid #30363d; border-radius: 8px; padding: 2px 2px 0; }
body.app .pill { display: inline-block; color: #edf1f4; font-size: 12px; font-weight: 650; padding: 4px 10px 5px; border-bottom: 2px solid #adf26b; }
body.app .run { color: #c3fa92; font-size: 12px; font-variant-numeric: tabular-nums; }
body.app .range-from { display: block; color: #a8b2bc; font-size: 11px; padding: 0 8px 4px; }
body.app .quota { background: #0b0e10; border: 1px solid #30363d; border-radius: 10px; padding: 6px 12px 4px; margin-bottom: 8px; }
body.app .quota-h, body.app .quota-row { display: grid; grid-template-columns: 132px minmax(72px, 1fr) 76px 92px minmax(200px, 1.15fr); gap: 10px; align-items: center; min-height: 26px; }
body.app .quota-row { border-top: 1px solid #24282e; }
body.app .quota-h { color: #a8b2bc; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; min-height: 18px; }
body.app .quota-consumed { grid-column: 2 / span 2; }
body.app .quota-name { font-size: 13px; font-weight: 650; }
body.app .meter { height: 5px; background: #24282e; border-radius: 99px; overflow: hidden; }
body.app .meter i { display: block; height: 100%; background: #adf26b; }
body.app .pct { font-size: 13px; font-variant-numeric: tabular-nums; }
body.app .quota-left { color: #adf26b; font-size: 13px; font-weight: 650; font-variant-numeric: tabular-nums; }
body.app .quota-note, body.app .quota-miss { color: #a8b2bc; font-size: 12px; }
body.app .quota-miss { grid-column: 2 / -1; }
body.app .bind { background: #0b0e10; border: 1px solid #30363d; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; }
body.app .bind-line { margin: 0; font-size: 13px; font-weight: 650; }
body.app .bind ul { margin: 4px 0 0; padding-left: 18px; color: #a8b2bc; font-size: 12px; }
body.app .bind li { margin: 1px 0; }
body.app .src-row { display: grid; grid-template-columns: 132px minmax(60px, 1fr) auto; gap: 8px; align-items: center; margin-top: 4px; }
body.app .src-name, body.app .src-num { font-size: 12px; font-variant-numeric: tabular-nums; }
body.app .src-track { height: 5px; background: #24282e; border-radius: 99px; overflow: hidden; }
body.app .src-track i { display: block; height: 100%; background: #adf26b; }
body.app .metric-row { display: grid; grid-template-columns: 1.2fr 0.95fr 0.72fr 0.95fr 0.9fr; gap: 8px; align-items: stretch; }
body.app .metric-pair { grid-template-columns: 1fr 1fr; }
body.app .split { display: grid; grid-template-columns: 0.85fr 1.15fr; gap: 8px; margin-top: 8px; }
body.app .grid.two { display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 8px; margin-top: 8px; }
body.app .block { margin-top: 16px; }
body.app .block-h { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin: 0 2px 4px; }
body.app .block-h h2 { font-size: 16px; font-weight: 650; letter-spacing: -0.03em; color: #edf1f4; }
body.app .block-lead { margin: 0 2px 8px; color: #c5ced6; font-size: 13px; max-width: 72ch; }
body.app .pace-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
body.app .pace-cell { background: #181c21; border: 1px solid #30363d; border-radius: 10px; padding: 12px 14px 10px; }
body.app .pace-k { margin: 0; color: #a8b2bc; font-size: 13px; font-weight: 650; }
body.app .pace-range { margin: 2px 0 0; color: #c5ced6; font-size: 12px; }
body.app .pace-cell .stat { font-size: 32px; margin: 8px 0 0; }
body.app .pace-cell .stat.is-missing { font-size: 18px; color: #a8b2bc; font-weight: 600; }
body.app .pace-change { margin: 8px 2px 0; font-size: 14px; font-weight: 650; }
body.app .metric-row.rest { grid-template-columns: 1fr 1fr 1fr; margin-top: 0; }
body.app .block .split, body.app .block .grid.two { margin-top: 0; }
body.app .heat-top .fine { margin: 0; }
body.app .card { background: #181c21; border: 1px solid #30363d; border-radius: 10px; padding: 8px 10px 8px; box-shadow: inset 0 1px 0 rgba(237, 241, 244, 0.05); }
body.app .card-h { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
body.app .card h2 { font-size: 12px; font-weight: 600; color: #a8b2bc; }
body.app .mark { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: #adf26b; border: 1px solid #30363d; border-radius: 999px; padding: 3px 7px; background: #101214; }
body.app .stat { font-size: 26px; font-weight: 640; letter-spacing: -0.04em; line-height: 1; margin: 4px 0 2px; color: #edf1f4; }
body.app .stat.fit { font-size: 18px; line-height: 1.15; }
body.app .sub { color: #edf1f4; font-size: 12px; margin: 0 0 4px; }
body.app .legend { margin: 0 0 8px; color: #c5ced6; font-size: 12px; line-height: 1.45; }
body.app .tag { display: inline-block; margin-right: 4px; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; font-weight: 650; color: #edf1f4; border: 1px solid #30363d; border-radius: 999px; padding: 1px 6px; }
body.app .tag-est { color: #adf26b; }
body.app ::selection { background: #adf26b; color: #15200d; }
body.app .fine, body.app .legacy { color: #a8b2bc; font-size: 11px; line-height: 1.35; margin: 4px 0 0; }
body.app .cmp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 4px 0 2px; padding-top: 4px; border-top: 1px solid #30363d; }
body.app .cmp span { display: block; color: #a8b2bc; font-size: 10px; }
body.app .cmp strong { display: block; margin-top: 1px; color: #edf1f4; font-size: 12px; font-weight: 650; font-variant-numeric: tabular-nums; }
body.app .heat { height: 100%; display: flex; flex-direction: column; justify-content: center; }
body.app .heat-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
body.app .heat-count { margin: 0; color: #adf26b; font-size: 13px; font-variant-numeric: tabular-nums; }
body.app .heat-count strong { color: #adf26b; font-size: 18px; font-weight: 650; letter-spacing: -0.04em; margin-right: 4px; }
body.app .heat-scroll { overflow-x: auto; margin-top: 6px; }
body.app .heat-plot { width: max-content; margin-inline: auto; }
body.app .heat-months { display: grid; grid-auto-flow: column; grid-auto-columns: 11px; gap: 2px; height: 12px; margin: 0 0 2px 24px; color: #a8b2bc; font-size: 9px; }
body.app .heat-months span { white-space: nowrap; overflow: visible; }
body.app .heat-body { display: flex; gap: 4px; align-items: start; }
body.app .dows { display: grid; grid-template-rows: repeat(7, 11px); gap: 2px; width: 20px; color: #a8b2bc; font-size: 9px; line-height: 11px; }
body.app .cells { display: grid; grid-template-rows: repeat(7, 11px); grid-auto-flow: column; grid-auto-columns: 11px; gap: 2px; }
body.app .sq { width: 11px; height: 11px; border-radius: 2px; background: #24282e; display: block; }
body.app .sq.lv1 { background: #1e3320; }
body.app .sq.lv2 { background: #3d6b28; }
body.app .sq.lv3 { background: #7dba4a; }
body.app .sq.lv4 { background: #adf26b; }
body.app .ring-card { text-align: center; }
body.app .ring-wrap { position: relative; width: 78px; height: 78px; margin: 2px auto 0; }
body.app .ring { width: 78px; height: 78px; display: block; }
body.app .ring-mid { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 650; letter-spacing: -0.03em; }
body.app .spark { width: 100%; height: 36px; display: block; margin: 2px 0 0; }
body.app .area { width: 100%; height: 128px; display: block; }
body.app .card table { min-width: 0; font-size: 12px; }
body.app .card th, body.app .card td { padding: 3px 6px; }
body.app .card th { font-size: 10px; }
body.app .report { margin-top: 0; background: transparent; border: 0; padding: 0; }
body.app .report .report-head { margin-bottom: 8px; }
body.app .report-grid { display: grid; gap: 8px; }
body.app .report-kicker { margin: 10px 0 0; color: #a8b2bc; font-size: 12px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; }
body.app .report-card h1, body.app .report-card h2, body.app .report-card h3 { font-size: 16px; font-weight: 650; margin: 0 0 10px; border: 0; padding: 0; color: #edf1f4; }
body.app .report-card p, body.app .report-card li { max-width: 68ch; color: #c5ced6; font-size: 13.5px; }
body.app .report-card ul { margin: 8px 0 0; padding-left: 18px; }
body.app .bars { width: 100%; height: auto; display: block; margin: 4px 0 12px; }
body.app code, body.app pre { background: #0b0e10; color: #edf1f4; border: 1px solid #30363d; }
body.app th, body.app td { border-bottom-color: #30363d; }
body.app th { color: #a8b2bc; }
body.app footer { color: #a8b2bc; margin-top: 12px; }
body.app strong { color: #adf26b; }
@media (max-width: 1100px) {
  body.app .shell { flex-direction: column; }
  body.app .side { width: auto; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 2px 0; max-height: 42vh; overflow: auto; border-right: 0; border-bottom: 1px solid #30363d; }
  body.app .side label { display: inline-block; }
  body.app .brand { border-bottom: 0; padding-bottom: 0; margin: 0 8px 0 0; }
  body.app .side-foot { margin-top: 0; padding: 6px 10px; }
  body.app .metric-row, body.app .metric-pair, body.app .split, body.app .grid.two, body.app .quota-h, body.app .quota-row { grid-template-columns: 1fr; }
  body.app .quota-consumed, body.app .quota-miss { grid-column: auto; }
  body.app .stat { font-size: 24px; }
}
</style>
</head>
<body${overview ? ' class="app"' : ''}>
${
  overview
    ? `<div class="shell"><aside class="side"><p class="brand"><span class="logo" aria-hidden="true">L</span>limitcast</p><p class="nav-label">Windows</p><label for="pane-windows">Limits<input class="pane-pick" type="radio" name="pane" id="pane-windows"></label><p class="nav-label">Measured</p><label for="pane-overview">Overview<input class="pane-pick" type="radio" name="pane" id="pane-overview" checked></label><label for="pane-context">Context<input class="pane-pick" type="radio" name="pane" id="pane-context"></label><label for="pane-forecast">Forecast<input class="pane-pick" type="radio" name="pane" id="pane-forecast"></label><label for="pane-guard">Guard<input class="pane-pick" type="radio" name="pane" id="pane-guard"></label><label for="pane-use">New tokens<input class="pane-pick" type="radio" name="pane" id="pane-use"></label><label for="pane-report">Full report<input class="pane-pick" type="radio" name="pane" id="pane-report"></label><p class="side-foot">On this computer. Nothing is uploaded.</p></aside><div class="stage">${overview}<section class="pane pane-report report" id="report" aria-labelledby="report-title"><h2 class="report-head" id="report-title">Full report</h2>${panelize(mdToHtml(md))}</section><footer>Generated by limitcast on ${esc(generated)} from data on this computer. https://limitcast.dev</footer></div></div>`
    : `<main>${mdToHtml(md)}<footer>Generated by limitcast on ${esc(generated)} from data on this computer. https://limitcast.dev</footer></main>`
}
</body>
</html>
`;
}

/** Compact menu-bar page. No script and no network. @param {string} body */
export function menuPage(body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>limitcast</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body.menu { margin: 0; height: 100vh; display: flex; flex-direction: column; background: #101214; color: #edf1f4; font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
.menu-scroll { flex: 1; min-height: 0; overflow: auto; padding: 14px 14px 8px; }
.brand { display: flex; align-items: center; gap: 8px; color: #adf26b; font-weight: 700; letter-spacing: -0.03em; font-size: 15px; margin: 0; }
.logo { width: 22px; height: 22px; border-radius: 6px; background: #adf26b; color: #15200d; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800; }
.lead { margin: 4px 0 10px; color: #a8b2bc; font-size: 12px; }
.banner { margin: 0 0 12px; padding: 8px 10px; border-radius: 8px; background: #181c21; border: 1px solid #30363d; font-weight: 650; }
.banner.hot { border-color: #adf26b; }
.pick { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); }
.picks { display: flex; gap: 4px; background: #0b0e10; border: 1px solid #30363d; border-radius: 8px; padding: 3px; margin: 0 0 10px; }
.picks label { flex: 1; text-align: center; font-size: 11px; font-weight: 650; color: #a8b2bc; padding: 5px 0; border-radius: 6px; }
body.menu:has(#span-today:checked) label[for="span-today"],
body.menu:has(#span-week:checked) label[for="span-week"],
body.menu:has(#span-month:checked) label[for="span-month"],
body.menu:has(#span-year:checked) label[for="span-year"] { background: #adf26b; color: #15200d; }
.span { display: none; }
body.menu:has(#span-today:checked) .span.today,
body.menu:has(#span-week:checked) .span.week,
body.menu:has(#span-month:checked) .span.month,
body.menu:has(#span-year:checked) .span.year { display: block; }
.kicker { margin: 0; color: #a8b2bc; font-size: 12px; font-weight: 650; }
.hero { margin: 2px 0 0; font-size: 42px; font-weight: 650; letter-spacing: -0.045em; line-height: 1; font-variant-numeric: tabular-nums; }
.when, .delta { margin: 4px 0 0; color: #c5ced6; font-size: 12px; }
.delta { color: #edf1f4; font-weight: 650; }
.trend { width: 100%; height: 84px; display: block; margin: 8px 0 4px; }
.fine { margin: 6px 0 0; color: #a8b2bc; font-size: 11px; line-height: 1.35; }
h2 { margin: 14px 0 6px; font-size: 12px; font-weight: 650; color: #a8b2bc; letter-spacing: 0.04em; text-transform: uppercase; }
.q { display: grid; grid-template-columns: 92px 1fr auto; gap: 8px; align-items: center; min-height: 26px; border-top: 1px solid #24282e; }
.qn { font-weight: 650; }
.qm { grid-column: 2 / -1; color: #a8b2bc; }
.qp { font-variant-numeric: tabular-nums; color: #adf26b; font-weight: 650; }
.meter { height: 5px; background: #24282e; border-radius: 99px; overflow: hidden; }
.meter i { display: block; height: 100%; background: #adf26b; }
.src { display: grid; grid-template-columns: 110px 1fr auto; gap: 8px; align-items: center; margin-top: 4px; font-size: 12px; }
.src i { display: block; height: 5px; background: #adf26b; border-radius: 99px; }
a.open { flex: none; display: block; margin: 8px 14px 14px; background: #adf26b; color: #15200d; text-align: center; text-decoration: none; font-weight: 700; border-radius: 10px; padding: 11px 12px; }
</style>
</head>
<body class="menu">
${body}
</body>
</html>
`;
}
