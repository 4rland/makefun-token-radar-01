// Token Launch Radar: the board page. Renders window.RADAR_DATA (written by
// the entry's program beside this page) with no network and no framework:
// a sortable, filterable board, and a detail view per protocol that shows
// the model's workings and the farm plan.

const D = window.RADAR_DATA;
const rows = D.rows;
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const $ = (id) => document.getElementById(id);
const money = (n) => {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n}`;
};
const pct = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function renderStats() {
  const stats = [
    [`<em>${D.candidates}</em>`, 'launch candidates ranked'],
    [`${D.watchlist_size} / ${D.watchlist_size}`, 'watchlist protocols covered'],
    [money(D.total_implied_usd), 'total implied launch value'],
    [`${D.median_multiple.toFixed(2)}×`, 'median category multiple'],
    [`${D.universe}`, 'protocols in the universe'],
  ];
  $('stats').innerHTML = stats.map(([v, k]) => `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  $('as-of').textContent = D.as_of;
}

function fillFilters() {
  const cats = [...new Set(rows.map((r) => r.category ?? 'Uncategorised'))].sort();
  $('f-category').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');
}

function visible() {
  const q = $('q').value.trim().toLowerCase();
  const cat = $('f-category').value;
  const chain = $('f-chain').value;
  const minTvl = Number($('f-tvl').value);
  const watchOnly = $('f-watch').checked;
  const sort = $('f-sort').value;
  const list = rows.filter((r) => {
    if (q && !`${r.name} ${r.slug}`.toLowerCase().includes(q)) return false;
    if (cat && (r.category ?? 'Uncategorised') !== cat) return false;
    if (chain && !r.chains.includes(chain)) return false;
    if (r.tvl_usd < minTvl) return false;
    if (watchOnly && !r.on_watchlist) return false;
    return true;
  });
  const key = (r) => (sort === 'change_7d' ? (r.change_7d ?? -Infinity) : r[sort]);
  list.sort((a, b) => key(b) - key(a) || b.implied_value_usd - a.implied_value_usd);
  return list;
}

function renderBoard() {
  const list = visible();
  $('count').textContent = `${list.length} of ${rows.length} shown`;
  $('rows').innerHTML = list
    .map(
      (r) => `<tr data-slug="${esc(r.slug)}">
        <td class="num rank">${r.rank}</td>
        <td><span class="pname">${esc(r.name)}</span>${r.on_watchlist ? '<span class="wl">WATCHLIST</span>' : ''}<br><span class="pslug">${esc(r.slug)}</span></td>
        <td class="cat">${esc(r.category ?? 'Uncategorised')}</td>
        <td class="num">${money(r.tvl_usd)}</td>
        <td class="num ${r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'}">${pct(r.change_7d)}</td>
        <td class="num iv">${money(r.implied_value_usd)}</td>
        <td class="num">${r.multiple.toFixed(2)}×</td>
        <td class="num">${r.chains.length}</td>
        <td class="open-link">Plan →</td>
      </tr>`,
    )
    .join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => showDetail(tr.dataset.slug));
  }
}

function factorRow(label, value, shown, widthPct) {
  return `<div class="mrow"><span class="mk">${label}</span><span class="bar"><i style="width:${Math.max(3, Math.min(100, widthPct))}%"></i></span><span class="mv">${shown}</span></div>`;
}

function showDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) return;
  const days = r.listed_at ? Math.max(0, Math.round((Date.parse(D.as_of) - Date.parse(r.listed_at)) / 86400000)) : null;
  $('detail').innerHTML = `
    <div class="detail-card">
      <h2>${esc(r.name)} ${r.on_watchlist ? '<span class="wl">WATCHLIST</span>' : ''}</h2>
      <p class="detail-sub">${esc(r.category ?? 'Uncategorised')} · records no token as of ${D.as_of} · rank #${r.rank} of ${rows.length} by implied value</p>
      <div class="dgrid">
        <div class="stat"><div class="v">${money(r.tvl_usd)}</div><div class="k">TVL</div></div>
        <div class="stat"><div class="v">${pct(r.change_7d)}</div><div class="k">TVL change, 7 days</div></div>
        <div class="stat"><div class="v">${days === null ? 'unknown' : `${days} days`}</div><div class="k">tracked with no token</div></div>
        <div class="stat"><div class="v">${money(r.farm_score)}</div><div class="k">farm score (per effort)</div></div>
      </div>
      <h3>How the model prices it</h3>
      <div class="model-bars">
        ${factorRow('TVL', r.tvl_usd, money(r.tvl_usd), 100)}
        ${factorRow(`Category multiple (${r.comp_count} tokenised comps)`, r.multiple, `${r.multiple.toFixed(2)}×`, r.multiple * 45)}
        ${factorRow('Momentum (7-day TVL)', r.momentum, `${r.momentum.toFixed(3)}×`, r.momentum * 50)}
        ${factorRow('Seasoning (time tokenless)', r.seasoning, `${r.seasoning.toFixed(3)}×`, r.seasoning * 50)}
        ${factorRow(`Breadth (${r.chains.length} chains)`, r.breadth, `${r.breadth.toFixed(3)}×`, r.breadth * 50)}
        <div class="mrow total"><span class="mk">Implied launch value</span><span></span><span class="mv">${money(r.implied_value_usd)}</span></div>
      </div>
      <p class="detail-sub">Chains: ${r.chains.map(esc).join(', ')}</p>
      <h3>The farm plan</h3>
      <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div>`;
  $('board-view').hidden = true;
  $('detail-view').hidden = false;
  // The detail view gives its whole screen to one protocol: the stats strip
  // and the method note step aside so the farm plan fits the first screen.
  $('stats').hidden = true;
  document.querySelector('.method').hidden = true;
  location.hash = `detail=${encodeURIComponent(slug)}`;
  window.scrollTo(0, 0);
}

function showBoard() {
  $('detail-view').hidden = true;
  $('board-view').hidden = false;
  $('stats').hidden = false;
  document.querySelector('.method').hidden = false;
  if (location.hash.startsWith('#detail')) history.pushState(null, '', location.pathname);
}

for (const id of ['q', 'f-category', 'f-chain', 'f-tvl', 'f-watch', 'f-sort']) {
  $(id).addEventListener('input', renderBoard);
  $(id).addEventListener('change', renderBoard);
}
$('back').addEventListener('click', showBoard);

renderStats();
fillFilters();

// Hash states, so a view can be linked (and screenshotted) directly:
// #detail=<slug> opens that protocol; #cat=<category> pre-filters the board.
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('cat')) $('f-category').value = hash.get('cat');
renderBoard();
if (hash.get('detail')) showDetail(hash.get('detail'));
