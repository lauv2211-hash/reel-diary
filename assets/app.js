/* Reel Diary — standalone edition.
   Pure front-end: data lives in localStorage, TMDB is called directly
   from the browser with the user's own API key. No build step. */
'use strict';

/* ---------------- constants & state ---------------- */
const LS_TITLES = 'reel-diary-titles-v1';
const LS_SETTINGS = 'reel-diary-settings-v1';
const LS_THEME = 'reel-diary-theme';
const LS_ANNUAL = 'reel-diary-annual-v1';

const KIND_LABEL = { movie: '电影', tv: '电视剧', anime: '动漫', variety: '综艺' };
const STATUS_LABEL = { want: '想看', watching: '在看', done: '看过' };
const KIND_ORDER = ['movie', 'tv', 'anime', 'variety'];
const TMDB_IMG = 'https://image.tmdb.org/t/p/';
const TMDB_API = 'https://api.themoviedb.org/3';

const state = {
  titles: load(LS_TITLES, []),
  settings: load(LS_SETTINGS, { tmdbKey: '' }),
  annual: load(LS_ANNUAL, {}), // { [year]: {title, collage:[id], top:[id]} }
  tab: 'all',           // all | watching | want | done
  kind: 'all',
  query: '',
  sheet: null,          // {type, ...}
  statsYear: null,
  statsMonth: null,
  toast: '',
  showBackTop: false,
  refreshing: false,
};

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { toast('浏览器存储空间不足，图片可能太大了。'); }
}
const saveTitles = () => save(LS_TITLES, state.titles);
const saveSettings = () => save(LS_SETTINGS, state.settings);
const saveAnnual = () => save(LS_ANNUAL, state.annual);

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = (id) => state.titles.find((t) => t.id === id);
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  if (t) return t === 'dark';
  return matchMedia('(prefers-color-scheme: dark)').matches;
};

let toastTimer = null;
function toast(msg) {
  state.toast = msg;
  renderToast();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { state.toast = ''; renderToast(); }, 3200);
}

/* ---------------- title helpers ---------------- */
function normalizeTitle(raw) {
  return {
    id: raw.id || uid(),
    title: String(raw.title || '未命名'),
    kind: KIND_LABEL[raw.kind] ? raw.kind : 'tv',
    status: STATUS_LABEL[raw.status] ? raw.status : 'want',
    rating: raw.rating ? Math.min(5, Math.max(1, Math.round(raw.rating))) : null,
    review: raw.review || '',
    genre: raw.genre || '',
    note: raw.note || '',
    year: raw.year || null,
    currentEpisode: raw.currentEpisode || 0,
    totalEpisodes: raw.totalEpisodes || null,
    posterUrl: raw.posterUrl || null,       // full URL or data URL
    backdropUrl: raw.backdropUrl || null,
    overview: raw.overview || '',
    tmdbId: raw.tmdbId || null,
    tmdbType: raw.tmdbType || null,          // movie | tv
    tmdbRating: raw.tmdbRating || null,
    runtimeMinutes: raw.runtimeMinutes || null,
    finishedAt: raw.finishedAt || null,      // ISO date yyyy-mm-dd
    stills: Array.isArray(raw.stills) ? raw.stills : null, // TMDB backdrop paths
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}
function upsertTitle(t) {
  t.updatedAt = new Date().toISOString();
  const i = state.titles.findIndex((x) => x.id === t.id);
  if (i >= 0) state.titles[i] = t; else state.titles.unshift(t);
  saveTitles();
}
function sortedTitles(list) {
  // Fixed order: most recently finished first, undated last.
  return [...list].sort((a, b) => {
    const fa = a.finishedAt || '', fb = b.finishedAt || '';
    if (fa && fb) return fb.localeCompare(fa);
    if (fa) return -1;
    if (fb) return 1;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}
function filteredTitles() {
  const q = state.query.trim().toLowerCase();
  return sortedTitles(state.titles.filter((t) => {
    if (state.tab !== 'all' && t.status !== state.tab) return false;
    if (state.kind !== 'all' && t.kind !== state.kind) return false;
    if (q && !`${t.title} ${t.review} ${t.genre} ${t.note}`.toLowerCase().includes(q)) return false;
    return true;
  }));
}
const COVER_TONES = ['#1b1b1f', '#23201c', '#1e2422', '#242228', '#20242c', '#28211d'];
function coverTone(title) {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return COVER_TONES[h % COVER_TONES.length];
}
function posterHTML(t, compact = false) {
  if (t.posterUrl) return `<img src="${esc(t.posterUrl)}" alt="《${esc(t.title)}》海报" loading="lazy" decoding="async">`;
  return `<div class="cover" style="background:${coverTone(t.title)}" role="img" aria-label="《${esc(t.title)}》文字封面">
    <span class="k">${KIND_LABEL[t.kind]}${t.year ? ' · ' + t.year : ''}</span>
    <span class="t serif">${esc(t.title)}</span>
    <span class="rule"></span>
    <span class="g">${esc((t.genre || '').split(/[·/、,，]/)[0] || ' ')}</span>
  </div>`;
}
function starSVG(filled, size = 13) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.5 5.2 5.7.7-4.2 4 1.1 5.6L12 16.4l-5.1 2.7L8 13.5 3.8 9.5l5.7-.7z" fill="${filled ? 'var(--accent)' : 'none'}" stroke="${filled ? 'var(--accent)' : 'var(--dim)'}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}
function starsHTML(rating) {
  if (!rating) return '<span class="stars"><span class="none">未评分</span></span>';
  return `<span class="stars" aria-label="评分 ${rating} 星">${[1, 2, 3, 4, 5].map((n) => starSVG(n <= rating)).join('')}</span>`;
}
function progressText(t) {
  if (t.kind === 'movie') return null;
  if (t.totalEpisodes) return `第 ${t.currentEpisode} 集 / 共 ${t.totalEpisodes} 集`;
  if (t.currentEpisode > 0) return `看到第 ${t.currentEpisode} 集`;
  return null;
}
function progressBar(t, light = false) {
  if (!t.totalEpisodes || t.kind === 'movie') return '';
  const pct = Math.min(100, Math.round((t.currentEpisode / t.totalEpisodes) * 100));
  return `<div class="progress ${light ? '' : 'light'}" role="progressbar" aria-valuenow="${t.currentEpisode}" aria-valuemax="${t.totalEpisodes}"><i style="width:${pct}%"></i></div>`;
}
const ICON = {
  search: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  refresh: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>',
  moon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z"/></svg>',
  sun: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  gear: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.24.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/></svg>',
  x: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  chart: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 20V10m7 10V4m7 16v-8"/></svg>',
  download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4.5-4.5M12 15 7.5 10.5M4 19h16"/></svg>',
};

/* ---------------- main render ---------------- */
const app = document.getElementById('app');

function render() {
  const year = new Date().getFullYear();
  const doneThisYear = state.titles.filter((t) => t.status === 'done' && (t.finishedAt || '').startsWith(String(year))).length;
  const counts = {
    all: state.titles.length,
    watching: state.titles.filter((t) => t.status === 'watching').length,
    want: state.titles.filter((t) => t.status === 'want').length,
    done: state.titles.filter((t) => t.status === 'done').length,
  };
  const featured = state.titles.find((t) => t.status === 'watching');
  const list = filteredTitles();

  app.innerHTML = `
  <div class="wrap">
    <header class="top">
      <div class="brand">
        <h1 class="serif">Reel Diary</h1>
        <p><span class="tick"></span>影视剧记录 · ${year} 年已看 ${doneThisYear} 部</p>
      </div>
      <div class="icon-btns">
        <button class="icon-btn ${state.refreshing ? 'spinning' : ''}" data-act="refresh" aria-label="刷新" title="刷新">${ICON.refresh}</button>
        <button class="icon-btn" data-act="theme" aria-label="切换深浅色" title="切换深浅色">${isDark() ? ICON.sun : ICON.moon}</button>
        <button class="icon-btn" data-act="settings" aria-label="设置" title="设置">${ICON.gear}</button>
      </div>
    </header>

    <div class="search-row">
      <div class="search-pill">
        ${ICON.search}
        <input id="local-search" type="search" placeholder="搜索片名、短评…" value="${esc(state.query)}" aria-label="搜索本地片单">
        <button class="tmdb-btn" data-act="tmdb-open" title="搜 TMDB 添加">TMDB</button>
      </div>
      <button class="add-btn" data-act="add">${ICON.plus}添加</button>
    </div>

    <nav class="tabs" aria-label="状态筛选">
      ${[['all', '全部'], ['watching', '在看'], ['want', '想看'], ['done', '看过']].map(([k, label]) => `
        <button class="tab ${state.tab === k ? 'active' : ''}" data-act="tab" data-v="${k}">${label}<span class="n">${counts[k]}</span></button>`).join('')}
    </nav>

    <div class="chip-row">
      <button class="chip ${state.kind === 'all' ? 'active' : ''}" data-act="kind" data-v="all">全部类型</button>
      ${KIND_ORDER.map((k) => `<button class="chip ${state.kind === k ? 'active' : ''}" data-act="kind" data-v="${k}">${KIND_LABEL[k]}</button>`).join('')}
      <span class="spacer"></span>
      <button class="tool-btn" data-act="douban-open">${ICON.download}豆瓣导入</button>
      <button class="tool-btn" data-act="stats-open">${ICON.chart}观影统计</button>
    </div>

    ${featured && state.tab === 'all' && !state.query ? featuredHTML(featured) : ''}

    ${list.length ? `<main class="wall">${list.map((t, i) => cardHTML(t, i)).join('')}</main>`
      : emptyHTML()}

    <footer>
      Reel Diary · 数据保存在你的浏览器本地<br>
      影视数据来源 TMDB · This product uses the TMDB API but is not endorsed or certified by TMDB.
    </footer>
  </div>
  <div id="sheet-root"></div>
  <div id="toast-root"></div>
  ${state.showBackTop && !state.sheet ? '<button class="backtop" data-act="backtop" aria-label="回到顶部">↑</button>' : ''}`;

  const search = document.getElementById('local-search');
  search.addEventListener('input', () => {
    state.query = search.value;
    const pos = search.selectionStart;
    render();
    const again = document.getElementById('local-search');
    again.focus();
    again.setSelectionRange(pos, pos);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.query.trim()) openTmdb(state.query.trim());
  });
  renderSheet();
  renderToast();
}

function featuredHTML(t) {
  const bg = t.backdropUrl || t.posterUrl;
  const pt = progressText(t);
  return `<section class="featured" aria-label="正在追">
    ${bg ? `<img class="bg" src="${esc(bg)}" alt="">` : ''}
    <div class="veil"></div>
    <div class="inner">
      <div class="eyebrow">正在追 · Now Watching</div>
      <h2 class="serif">${esc(t.title)}</h2>
      <div class="meta">${[t.year, KIND_LABEL[t.kind], (t.genre || '').split(/[·/、]/)[0], pt].filter(Boolean).join(' · ')}</div>
      <div class="actions">
        ${t.kind !== 'movie' ? `<button class="btn-gold" data-act="episode-plus" data-id="${t.id}">看完一集 +1</button>` : ''}
        <button class="btn-ghost" data-act="detail" data-id="${t.id}">详情</button>
      </div>
      ${progressBar(t, true)}
    </div>
  </section>`;
}

function cardHTML(t, i) {
  const pt = progressText(t);
  const genre1 = (t.genre || '').split(/[·/、,，]/).map((s) => s.trim()).filter(Boolean)[0];
  const meta = [t.year, genre1].filter(Boolean).join(' · ');
  const badge = t.status !== 'done'
    ? `<span class="badge ${t.status === 'want' ? 'want' : ''}">${STATUS_LABEL[t.status]}</span>` : '';
  return `<button class="card" data-act="detail" data-id="${t.id}" style="animation-delay:${Math.min(i, 18) * 35}ms" aria-label="《${esc(t.title)}》详情">
    <div class="poster">${posterHTML(t)}${badge}</div>
    <h3>${esc(t.title)}</h3>
    ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}
    ${starsHTML(t.rating)}
    ${pt ? `<div class="prog-text">${pt}</div>${progressBar(t)}` : ''}
  </button>`;
}

function emptyHTML() {
  if (state.titles.length === 0) {
    return `<div class="empty">
      <div class="serif">片单还是空的</div>
      <p>搜 TMDB 添加第一部，或者把豆瓣标记导进来。所有数据只存在你的浏览器里，不上传任何服务器。</p>
      <div class="row">
        <button class="btn" data-act="tmdb-open">搜 TMDB 添加</button>
        <button class="btn secondary" data-act="douban-open">豆瓣导入</button>
        <button class="btn secondary" data-act="demo">载入演示数据</button>
      </div>
    </div>`;
  }
  return `<div class="empty">
    <div class="serif">这里还没有片子</div>
    <p>${state.query ? `没有找到「${esc(state.query)}」，换个关键词，或者去 TMDB 搜搜看。` : '这个筛选下暂时是空的。'}</p>
    ${state.query ? '<div class="row"><button class="btn" data-act="tmdb-open">去 TMDB 搜</button></div>' : ''}
  </div>`;
}

function renderToast() {
  const root = document.getElementById('toast-root');
  if (root) root.innerHTML = state.toast ? `<div class="toast" role="status">${esc(state.toast)}</div>` : '';
}

/* ---------------- sheets ---------------- */
function openSheet(sheet) { state.sheet = sheet; renderSheet(); }
function closeSheet() { state.sheet = null; render(); }

function renderSheet() {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  const s = state.sheet;
  if (!s) { root.innerHTML = ''; return; }
  const builders = {
    detail: detailSheet, edit: editSheet, tmdb: tmdbSheet,
    stats: statsSheet, douban: doubanSheet, settings: settingsSheet,
    pick: pickSheet, annualEdit: annualEditSheet,
  };
  root.innerHTML = (builders[s.type] || (() => ''))(s);
  const binders = {
    detail: bindDetail, edit: bindEdit, tmdb: bindTmdb,
    stats: bindStats, douban: bindDouban, settings: bindSettings,
    pick: bindPick, annualEdit: bindAnnualEdit,
  };
  (binders[s.type] || (() => {}))(s);
}

function sheetShell(title, sub, body, wide = false) {
  return `<div class="backdrop" data-act="backdrop">
    <div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-head">
        <div><h2 class="serif">${esc(title)}</h2>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
        <button class="close" data-act="close-sheet" aria-label="关闭">${ICON.x}</button>
      </div>
      ${body}
    </div>
  </div>`;
}

/* ----- detail ----- */
function detailSheet(s) {
  const t = byId(s.id);
  if (!t) return '';
  const meta = [
    t.year ? `${t.year} 年` : '', KIND_LABEL[t.kind], t.genre,
    t.runtimeMinutes ? (t.kind === 'movie' ? `${t.runtimeMinutes} 分钟` : `单集约 ${t.runtimeMinutes} 分钟`) : '',
    t.tmdbRating ? `TMDB ${t.tmdbRating.toFixed(1)}` : '',
    t.finishedAt ? `${t.finishedAt} 看完` : '',
  ].filter(Boolean).join(' · ');
  const pt = progressText(t);
  return sheetShell(t.title, '', `
    <div class="detail-top">
      <div class="detail-poster">${posterHTML(t)}</div>
      <div class="detail-info">
        <div class="meta">${esc(meta)}</div>
        <div style="margin:10px 0">${starsHTML(t.rating)}</div>
        ${pt ? `<div class="meta">${pt}</div>${progressBar(t)}` : ''}
      </div>
    </div>
    <div class="seg" role="group" aria-label="状态">
      ${['want', 'watching', 'done'].map((k) => `<button data-act="set-status" data-id="${t.id}" data-v="${k}" class="${t.status === k ? 'active' : ''}">${STATUS_LABEL[k]}</button>`).join('')}
    </div>
    ${t.kind !== 'movie' && t.status === 'watching' ? `
      <div class="sheet-actions"><button class="btn" data-act="episode-plus" data-id="${t.id}">看完一集 +1</button></div>` : ''}
    ${t.review ? `<div class="section-label"><b>—</b> 我的短评</div><div class="review-box">${esc(t.review)}</div>` : ''}
    ${t.overview ? `<div class="section-label"><b>—</b> 简介 · 来源 TMDB</div><p class="overview">${esc(t.overview)}</p>` : ''}
    <div id="stills-slot">${stillsHTML(t)}</div>
    ${t.note ? `<div class="section-label"><b>—</b> 备注</div><p class="overview">${esc(t.note)}</p>` : ''}
    <div class="sheet-actions">
      <button class="btn secondary" data-act="edit" data-id="${t.id}">编辑</button>
      ${t.tmdbId || state.settings.tmdbKey ? `<button class="btn secondary" data-act="rematch" data-id="${t.id}">重新匹配 TMDB</button>` : ''}
      <button class="btn danger" data-act="delete" data-id="${t.id}">删除</button>
    </div>`);
}
function stillsHTML(t) {
  if (!t.stills || !t.stills.length) return '';
  return `<div class="section-label"><b>—</b> 剧照 · ${t.stills.length} 张 · 来源 TMDB</div>
    <div class="stills">${t.stills.map((p, i) => `
      <button data-act="still" data-id="${t.id}" data-v="${i}" aria-label="查看剧照 ${i + 1}">
        <img src="${TMDB_IMG}w500${esc(p)}" alt="" loading="lazy" decoding="async">
      </button>`).join('')}
    </div>`;
}
function bindDetail(s) {
  const t = byId(s.id);
  if (!t || t.stills !== null || !t.tmdbId || !state.settings.tmdbKey) return;
  fetchStills(t).then(() => {
    const slot = document.getElementById('stills-slot');
    if (slot && state.sheet?.type === 'detail' && state.sheet.id === t.id) slot.innerHTML = stillsHTML(t);
  });
}
async function fetchStills(t) {
  try {
    const type = t.tmdbType || (t.kind === 'movie' ? 'movie' : 'tv');
    const data = await tmdbFetch(`/${type}/${t.tmdbId}/images`);
    t.stills = (data.backdrops || []).slice(0, 10).map((b) => b.file_path);
  } catch { t.stills = []; }
  upsertTitle(t);
}

/* ----- add / edit ----- */
function editSheet(s) {
  const t = s.id ? byId(s.id) : null;
  const d = s.draft || t || normalizeTitle({});
  return sheetShell(t ? '编辑' : '手动添加', t ? '' : '也可以点顶部 TMDB 搜索添加，自动带海报', `
  <form id="edit-form">
    <div class="field"><label>片名 *</label><input name="title" required value="${esc(d.title === '未命名' ? '' : d.title)}" placeholder="比如：寄生虫"></div>
    <div class="grid2">
      <div class="field"><label>类型</label><select name="kind">
        ${KIND_ORDER.map((k) => `<option value="${k}" ${d.kind === k ? 'selected' : ''}>${KIND_LABEL[k]}</option>`).join('')}
      </select></div>
      <div class="field"><label>状态</label><select name="status">
        ${['want', 'watching', 'done'].map((k) => `<option value="${k}" ${d.status === k ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}
      </select></div>
    </div>
    <div class="field"><label>我的评分</label>
      <div class="rate-row" id="rate-row">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-rate="${n}" aria-label="${n} 星">${starSVG(n <= (d.rating || 0), 26)}</button>`).join('')}
        <button type="button" data-rate="0" class="mini" style="margin-left:8px">清除</button>
      </div>
    </div>
    <div class="field"><label>短评</label><textarea name="review" placeholder="看完之后想说的话…">${esc(d.review)}</textarea></div>
    <div class="grid2">
      <div class="field"><label>年份</label><input name="year" type="number" min="1900" max="2100" value="${d.year || ''}" placeholder="2026"></div>
      <div class="field"><label>类型标签</label><input name="genre" value="${esc(d.genre)}" placeholder="剧情 · 悬疑"></div>
    </div>
    <div class="grid2">
      <div class="field"><label>看到第几集</label><input name="currentEpisode" type="number" min="0" value="${d.currentEpisode || 0}"></div>
      <div class="field"><label>总集数</label><input name="totalEpisodes" type="number" min="0" value="${d.totalEpisodes || ''}" placeholder="留空未知"></div>
    </div>
    <div class="grid2">
      <div class="field"><label>时长（分钟，剧集填单集）</label><input name="runtimeMinutes" type="number" min="0" value="${d.runtimeMinutes || ''}"></div>
      <div class="field"><label>看完日期</label><input name="finishedAt" type="date" value="${esc(d.finishedAt || '')}"></div>
    </div>
    <div class="field"><label>海报图片链接</label><input name="posterUrl" value="${esc(d.posterUrl && !d.posterUrl.startsWith('data:') ? d.posterUrl : '')}" placeholder="https://…（或在下方上传）"></div>
    <div class="field"><label>上传海报</label><input name="posterFile" type="file" accept="image/*"></div>
    <div class="field"><label>简介</label><textarea name="overview">${esc(d.overview)}</textarea></div>
    <div class="field"><label>备注</label><input name="note" value="${esc(d.note)}"></div>
    <div class="sheet-actions">
      <button type="button" class="btn secondary" data-act="close-sheet">取消</button>
      <button type="submit" class="btn">保存</button>
    </div>
  </form>`);
}
function bindEdit(s) {
  const form = document.getElementById('edit-form');
  if (!form) return;
  let rating = (s.id ? byId(s.id)?.rating : s.draft?.rating) || 0;
  const row = document.getElementById('rate-row');
  row.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rate]');
    if (!btn) return;
    rating = Number(btn.dataset.rate);
    row.querySelectorAll('[data-rate]').forEach((b) => {
      const n = Number(b.dataset.rate);
      if (n > 0) b.innerHTML = starSVG(n <= rating, 26);
    });
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const base = s.id ? { ...byId(s.id) } : normalizeTitle(s.draft || {});
    const num = (k) => { const v = Number(fd.get(k)); return v > 0 ? v : null; };
    Object.assign(base, {
      title: String(fd.get('title')).trim(),
      kind: fd.get('kind'), status: fd.get('status'),
      rating: rating || null,
      review: String(fd.get('review') || '').trim(),
      year: num('year'), genre: String(fd.get('genre') || '').trim(),
      currentEpisode: Number(fd.get('currentEpisode')) || 0,
      totalEpisodes: num('totalEpisodes'),
      runtimeMinutes: num('runtimeMinutes'),
      finishedAt: fd.get('finishedAt') || null,
      overview: String(fd.get('overview') || '').trim(),
      note: String(fd.get('note') || '').trim(),
    });
    const url = String(fd.get('posterUrl') || '').trim();
    if (url) base.posterUrl = url;
    const file = fd.get('posterFile');
    if (file && file.size > 0) {
      try { base.posterUrl = await fileToDataUrl(file); }
      catch { toast('这张图片读不出来，换一张试试。'); return; }
    }
    if (base.status === 'done' && !base.finishedAt) base.finishedAt = todayISO();
    if (base.totalEpisodes && base.currentEpisode >= base.totalEpisodes && base.status === 'watching') {
      base.status = 'done'; base.finishedAt = base.finishedAt || todayISO();
    }
    upsertTitle(base);
    toast(`已保存《${base.title}》`);
    closeSheet();
  });
}
function todayISO() { return new Date().toISOString().slice(0, 10); }
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 720 / img.naturalWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

/* ----- TMDB ----- */
async function tmdbFetch(path, params = {}) {
  const key = state.settings.tmdbKey.trim();
  if (!key) throw new Error('NO_KEY');
  const qs = new URLSearchParams({ api_key: key, language: 'zh-CN', ...params });
  const res = await fetch(`${TMDB_API}${path}?${qs}`);
  if (!res.ok) throw new Error(res.status === 401 ? 'BAD_KEY' : `HTTP_${res.status}`);
  return res.json();
}
function openTmdb(query = '', rematchId = null) {
  openSheet({ type: 'tmdb', query, rematchId, results: null, loading: false, error: '' });
  if (query) runTmdbSearch(query);
}
function tmdbSheet(s) {
  const hasKey = !!state.settings.tmdbKey.trim();
  let body;
  if (!hasKey) {
    body = `<div class="notice warn">
      还没有填 TMDB API Key。TMDB 免费开放给个人使用，申请一个填进来就能搜海报、剧照和简介了。
    </div>
    <p class="hint">申请步骤：注册 TMDB 账号 → 设置 → API → 申请 Developer（免费）→ 复制 API Key（v3）。<br>
    <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">打开 TMDB API 设置页 ↗</a></p>
    <div class="sheet-actions"><button class="btn" data-act="settings">去设置里填 Key</button></div>`;
  } else {
    body = `
    <div class="search-pill" style="margin-bottom:8px">
      ${ICON.search}
      <input id="tmdb-input" type="search" placeholder="搜电影、电视剧、动漫…" value="${esc(s.query)}" aria-label="TMDB 搜索片名" autocomplete="off">
    </div>
    <div id="tmdb-results">${tmdbResultsHTML(s)}</div>
    <p class="hint" style="margin-top:16px">数据来源 TMDB · This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
  }
  return sheetShell(s.rematchId ? '重新匹配 TMDB' : '搜 TMDB', s.rematchId ? '选对的那一部，海报简介会更新，评分记录保留' : '搜到之后一键标记', body, true);
}
function tmdbResultsHTML(s) {
  if (s.loading) return '<div class="spinner"></div><p class="center-note">正在 TMDB 里找…</p>';
  if (s.error === 'BAD_KEY') return '<p class="center-note">TMDB Key 不对，检查一下设置里填的 Key。</p>';
  if (s.error) return `<p class="center-note">搜索失败（${esc(s.error)}），检查网络再试试。</p>`;
  if (!s.results) return '<p class="center-note">输入片名开始搜索，停顿一下会自动搜。</p>';
  if (!s.results.length) return `<p class="center-note">TMDB 里没找到「${esc(s.query)}」，换个名字试试。</p>`;
  return s.results.map((r) => {
    const existing = state.titles.find((t) => t.tmdbId === r.tmdbId && t.tmdbType === r.mediaType);
    const meta = [r.year, r.mediaType === 'movie' ? '电影' : '电视剧', r.voteAverage ? `TMDB ${r.voteAverage.toFixed(1)}` : ''].filter(Boolean).join(' · ');
    let ops;
    if (s.rematchId) {
      ops = `<button class="mini done" data-act="tmdb-rematch-pick" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}">换成这部</button>`;
    } else if (existing) {
      ops = `<span class="mini done">已在片单 · ${STATUS_LABEL[existing.status]}</span>`;
    } else {
      ops = ['want', 'watching', 'done'].map((k) =>
        `<button class="mini" data-act="tmdb-add" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}" data-v="${k}">${STATUS_LABEL[k]}</button>`).join('');
    }
    return `<div class="result">
      <div class="rp">${r.posterPath ? `<img src="${TMDB_IMG}w185${esc(r.posterPath)}" alt="" loading="lazy">` : ''}</div>
      <div style="flex:1;min-width:0">
        <h4>${esc(r.title)}</h4>
        <div class="meta">${esc(meta)}</div>
        ${r.overview ? `<div class="ov">${esc(r.overview)}</div>` : ''}
        <div class="ops">${ops}</div>
      </div>
    </div>`;
  }).join('');
}
let tmdbDebounce = null;
function bindTmdb(s) {
  const input = document.getElementById('tmdb-input');
  if (!input) return;
  input.focus();
  input.addEventListener('input', () => {
    s.query = input.value;
    clearTimeout(tmdbDebounce);
    const q = input.value.trim();
    if (!q) { s.results = null; refreshTmdbResults(); return; }
    tmdbDebounce = setTimeout(() => runTmdbSearch(q), 600);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(tmdbDebounce); runTmdbSearch(input.value.trim()); }
  });
}
function refreshTmdbResults() {
  const slot = document.getElementById('tmdb-results');
  if (slot && state.sheet?.type === 'tmdb') slot.innerHTML = tmdbResultsHTML(state.sheet);
}
async function runTmdbSearch(q) {
  const s = state.sheet;
  if (!s || s.type !== 'tmdb' || !q) return;
  s.loading = true; s.error = ''; s.query = q;
  refreshTmdbResults();
  try {
    const data = await tmdbFetch('/search/multi', { query: q, include_adult: 'false', page: '1' });
    s.results = (data.results || [])
      .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
      .slice(0, 20)
      .map((r) => ({
        tmdbId: r.id, mediaType: r.media_type,
        title: r.title || r.name || '未命名',
        year: Number((r.release_date || r.first_air_date || '').slice(0, 4)) || null,
        posterPath: r.poster_path, backdropPath: r.backdrop_path,
        overview: r.overview || '', voteAverage: r.vote_average || null,
        genreIds: r.genre_ids || [],
      }));
    s._raw = data.results;
  } catch (err) {
    s.error = err.message === 'BAD_KEY' ? 'BAD_KEY' : '网络错误';
    s.results = null;
  }
  s.loading = false;
  refreshTmdbResults();
}
async function tmdbDetail(tmdbId, mediaType) {
  const d = await tmdbFetch(`/${mediaType}/${tmdbId}`);
  const isMovie = mediaType === 'movie';
  const genreNames = (d.genres || []).map((g) => g.name);
  const isAnime = !isMovie && (d.genres || []).some((g) => g.id === 16) &&
    (d.origin_country || []).includes('JP');
  return {
    title: d.title || d.name || '未命名',
    kind: isMovie ? 'movie' : (isAnime ? 'anime' : 'tv'),
    year: Number((d.release_date || d.first_air_date || '').slice(0, 4)) || null,
    genre: genreNames.slice(0, 3).join(' · '),
    overview: d.overview || '',
    posterUrl: d.poster_path ? `${TMDB_IMG}w500${d.poster_path}` : null,
    backdropUrl: d.backdrop_path ? `${TMDB_IMG}w780${d.backdrop_path}` : null,
    tmdbId: d.id, tmdbType: mediaType,
    tmdbRating: d.vote_average || null,
    totalEpisodes: isMovie ? null : (d.number_of_episodes || null),
    runtimeMinutes: isMovie ? (d.runtime || null)
      : ((d.episode_run_time && d.episode_run_time[0]) || null),
    stills: d.backdrop_path ? [d.backdrop_path] : null,
  };
}
async function addFromTmdb(tmdbId, mediaType, status) {
  toast('正在添加…');
  try {
    const detail = await tmdbDetail(tmdbId, mediaType);
    const t = normalizeTitle({ ...detail, status });
    if (status === 'done') {
      t.finishedAt = todayISO();
      if (t.totalEpisodes) t.currentEpisode = t.totalEpisodes;
    }
    upsertTitle(t);
    toast(`已标记《${t.title}》为${STATUS_LABEL[status]}`);
    refreshTmdbResults();
    render(); // refresh wall behind sheet counts
    openSheet(state.sheet); // keep tmdb sheet open with fresh "已在片单"
  } catch {
    toast('添加失败，检查网络或 Key 再试试。');
  }
}
async function rematchFromTmdb(titleId, tmdbId, mediaType) {
  const t = byId(titleId);
  if (!t) return;
  toast('正在重新匹配…');
  try {
    const detail = await tmdbDetail(tmdbId, mediaType);
    Object.assign(t, detail, { stills: null });
    upsertTitle(t);
    toast(`已更新《${t.title}》的海报和简介`);
    openSheet({ type: 'detail', id: t.id });
    render();
    openSheet({ type: 'detail', id: t.id });
  } catch {
    toast('匹配失败，检查网络或 Key 再试试。');
  }
}

/* ----- stats & annual poster ----- */
function statsYears() {
  const years = new Set();
  for (const t of state.titles) if (t.finishedAt) years.add(Number(t.finishedAt.slice(0, 4)));
  years.add(new Date().getFullYear());
  return [...years].sort((a, b) => b - a);
}
function yearDone(year) {
  return sortedTitles(state.titles.filter((t) => t.status === 'done' && (t.finishedAt || '').startsWith(String(year))));
}
function runtimeHours(list) {
  let minutes = 0, estimated = false;
  for (const t of list) {
    if (t.kind === 'movie') {
      if (t.runtimeMinutes) minutes += t.runtimeMinutes;
      else { minutes += 110; estimated = true; }
    } else {
      const eps = t.totalEpisodes || t.currentEpisode || 12;
      if (t.runtimeMinutes) minutes += eps * t.runtimeMinutes;
      else { minutes += eps * 45; estimated = true; }
    }
  }
  return { hours: Math.round(minutes / 60), estimated };
}
function topRated(list, n = 5) {
  return [...list].sort((a, b) =>
    (b.rating || 0) - (a.rating || 0) || (b.tmdbRating || 0) - (a.tmdbRating || 0)).slice(0, n);
}
function annualConfig(year, list) {
  const saved = state.annual[year] || {};
  const valid = (ids) => (ids || []).filter((id) => list.some((t) => t.id === id));
  const collage = valid(saved.collage);
  const top = valid(saved.top);
  return {
    title: saved.title || `${year} 年度片单`,
    collageIds: collage.length ? collage : list.slice(0, 12).map((t) => t.id),
    topIds: top.length ? top : topRated(list).map((t) => t.id),
    customized: !!(saved.title || collage.length || top.length),
  };
}

function statsSheet() {
  const years = statsYears();
  if (!state.statsYear || !years.includes(state.statsYear)) state.statsYear = years[0];
  const year = state.statsYear;
  const list = yearDone(year);
  const { hours, estimated } = runtimeHours(list);
  const rated = list.filter((t) => t.rating);
  const avg = rated.length ? (rated.reduce((s, t) => s + t.rating, 0) / rated.length).toFixed(1) : '—';
  const watching = state.titles.filter((t) => t.status === 'watching').length;

  const ratingDist = [5, 4, 3, 2, 1].map((n) => ({ n, c: list.filter((t) => t.rating === n).length }));
  const maxRating = Math.max(1, ...ratingDist.map((r) => r.c));
  const genreCount = {};
  for (const t of list) for (const g of (t.genre || '').split(/[·/、,，]/).map((x) => x.trim()).filter(Boolean)) {
    genreCount[g] = (genreCount[g] || 0) + 1;
  }
  const genres = Object.entries(genreCount).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxGenre = Math.max(1, ...genres.map((g) => g[1]));
  const months = Array.from({ length: 12 }, (_, m) =>
    list.filter((t) => Number(t.finishedAt.slice(5, 7)) === m + 1));
  const maxMonth = Math.max(1, ...months.map((m) => m.length));
  const cfg = annualConfig(year, list);
  const top = cfg.topIds.map(byId).filter(Boolean);

  return sheetShell('观影统计', '', `
    <div class="year-row">${years.map((y) => `
      <button class="year-chip ${y === year ? 'active' : ''}" data-act="stats-year" data-v="${y}">${y}</button>`).join('')}
    </div>
    <div class="big-nums">
      <div><div class="v serif" data-count="${list.length}">${list.length}</div><div class="k">部看完${watching ? ` · 在看 ${watching}` : ''}</div></div>
      <div><div class="v serif" data-count="${hours}">${hours}</div><div class="k">小时观影${estimated ? '（含估算）' : ''}</div></div>
      <div><div class="v serif">${avg}</div><div class="k">平均评分</div></div>
    </div>
    ${list.length === 0 ? '<p class="center-note">这一年还没有看完的记录，标记几部「看过」再来看看。</p>' : `
    <div class="section-label"><b>—</b> ${year} 片单海报</div>
    <div class="poster-strip">${list.map((t) => `
      <div class="ps"><div class="poster">${posterHTML(t, true)}</div><p>${esc(t.title)}</p></div>`).join('')}
    </div>
    <div class="section-label"><b>—</b> 年度最佳</div>
    <div class="top5">${top.map((t, i) => `
      <div class="row"><span class="rank serif">${i + 1}</span>
        <div class="tp">${posterHTML(t, true)}</div>
        <div class="tt"><b>${esc(t.title)}</b><span>${[t.year, KIND_LABEL[t.kind]].filter(Boolean).join(' · ')}</span></div>
        ${starsHTML(t.rating)}
      </div>`).join('')}
    </div>
    <div class="section-label"><b>—</b> 评分分布</div>
    <div class="bars">${ratingDist.map((r) => `
      <div class="bar-row"><span class="lab">${r.n} 星</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(r.c / maxRating) * 100}%"></div></div>
        <span class="val">${r.c}</span></div>`).join('')}
    </div>
    ${genres.length ? `<div class="section-label"><b>—</b> 最爱类型</div>
    <div class="bars">${genres.map(([g, c]) => `
      <div class="bar-row"><span class="lab">${esc(g)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(c / maxGenre) * 100}%"></div></div>
        <span class="val">${c}</span></div>`).join('')}
    </div>` : ''}
    <div class="section-label"><b>—</b> 每月看完（点月份看海报）</div>
    <div class="months">${months.map((m, i) => `
      <button class="month ${m.length ? 'has' : ''} ${state.statsMonth === i ? 'sel' : ''}" data-act="stats-month" data-v="${i}" aria-label="${i + 1} 月看完 ${m.length} 部">
        <i style="height:${Math.max(3, (m.length / maxMonth) * 78)}px"></i><span>${i + 1}月</span>
      </button>`).join('')}
    </div>
    ${state.statsMonth != null && months[state.statsMonth].length ? `
      <div class="month-grid">${months[state.statsMonth].map((t) => `
        <div><div class="poster">${posterHTML(t, true)}</div>
        <p style="margin:6px 0 0;font-size:12px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</p></div>`).join('')}
      </div>` : ''}
    <div class="section-label"><b>—</b> 年度片单图</div>
    <img class="annual-img" id="annual-img" alt="${year} 年度片单图预览">
    <div class="sheet-actions">
      <button class="btn secondary" data-act="annual-edit">修改片单图</button>
      <button class="btn secondary" data-act="annual-save">保存图片</button>
      <button class="btn" data-act="annual-share">分享</button>
    </div>
    ${cfg.customized ? '<p class="hint" style="text-align:center;margin-top:10px">已按你的修改生成，修改会保存在本地。</p>' : ''}
    `}`, true);
}
function bindStats() {
  // count-up animation
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count);
    if (!target || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - start) / 800);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  generateAnnualPoster();
}

/* annual poster canvas 1080x1920 */
let annualBlob = null, annualFile = null, annualGen = 0;
async function loadPosterImage(t) {
  if (!t.posterUrl) return null;
  try {
    const res = await fetch(t.posterUrl, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    await img.decode();
    return { img, url };
  } catch { return null; }
}
async function generateAnnualPoster() {
  const imgEl = document.getElementById('annual-img');
  if (!imgEl) return;
  const gen = ++annualGen;
  const year = state.statsYear;
  const list = yearDone(year);
  const cfg = annualConfig(year, list);
  const collage = cfg.collageIds.map(byId).filter(Boolean).slice(0, 12);
  const top = cfg.topIds.map(byId).filter(Boolean).slice(0, 5);
  const { hours } = runtimeHours(list);
  const rated = list.filter((t) => t.rating);
  const avg = rated.length ? (rated.reduce((s, t) => s + t.rating, 0) / rated.length).toFixed(1) : '—';
  const genreCount = {};
  for (const t of list) for (const g of (t.genre || '').split(/[·/、,，]/).map((x) => x.trim()).filter(Boolean)) genreCount[g] = (genreCount[g] || 0) + 1;
  const fav = Object.entries(genreCount).sort((a, b) => b[1] - a[1])[0]?.[0];

  const W = 1080, H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const dark = isDark();
  g.fillStyle = dark ? '#08080a' : '#f3f3f4';
  g.fillRect(0, 0, W, H);
  const ink = dark ? '#f2f2f4' : '#131316';
  const dim = dark ? '#9c9ca6' : '#71717a';
  const gold = dark ? '#e6c04a' : '#b8860b';
  const serif = '"Songti SC","STSong","Noto Serif SC",SimSun,serif';
  const sans = '-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  const M = 84;

  g.fillStyle = gold; g.fillRect(M, 72, 44, 4);
  g.fillStyle = dim; g.font = `26px ${sans}`;
  g.fillText('R E E L   D I A R Y', M, 122);
  g.fillStyle = ink; g.font = `500 76px ${serif}`;
  g.fillText(cfg.title, M, 202);

  const stats = [[String(list.length), '部看完'], [String(hours), '小时观影'], [String(avg), '平均评分']];
  stats.forEach(([v, k], i) => {
    const x = M + i * ((W - M * 2) / 3);
    g.fillStyle = ink; g.font = `64px ${serif}`; g.fillText(v, x, 312);
    g.fillStyle = dim; g.font = `25px ${sans}`; g.fillText(k, x, 350);
  });

  // collage 4x3 — sized so collage + 年度最佳 5 rows + footer fit in 1920:
  // collage 386..1332, heading 1392, rows 1436..1788, footer baseline 1844
  const gap = 14, cw = 204, ch = cw * 1.5, collageY = 386;
  const collageX = (W - (cw * 4 + gap * 3)) / 2;
  const loaded = await Promise.all(collage.map(loadPosterImage));
  if (gen !== annualGen) { loaded.forEach((l) => l && URL.revokeObjectURL(l.url)); return; }
  collage.forEach((t, i) => {
    const x = collageX + (i % 4) * (cw + gap), y = collageY + Math.floor(i / 4) * (ch + gap);
    // typographic fallback first, poster on top
    g.fillStyle = coverTone(t.title);
    roundRect(g, x, y, cw, ch, 14); g.fill();
    g.fillStyle = '#ece9e2'; g.font = `500 30px ${serif}`; g.textAlign = 'center';
    wrapText(g, t.title, x + cw / 2, y + ch / 2 - 10, cw - 28, 40, 3);
    g.textAlign = 'left';
    const l = loaded[i];
    if (l) {
      g.save(); roundRect(g, x, y, cw, ch, 14); g.clip();
      drawCover(g, l.img, x, y, cw, ch);
      g.restore();
      URL.revokeObjectURL(l.url);
    }
  });

  let y = collageY + 3 * ch + 2 * gap + 60;
  g.fillStyle = ink; g.font = `500 40px ${serif}`;
  g.fillText('年度最佳', M, y);
  y += 24;
  g.strokeStyle = dark ? '#232329' : '#e3e3e7'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke();
  const topImgs = await Promise.all(top.map(loadPosterImage));
  if (gen !== annualGen) { topImgs.forEach((l) => l && URL.revokeObjectURL(l.url)); return; }
  top.forEach((t, i) => {
    const rowY = y + 20 + i * 72;
    g.fillStyle = dim; g.font = `34px ${serif}`; g.fillText(String(i + 1), M, rowY + 44);
    const px = M + 56, pw = 43, ph = 64;
    g.fillStyle = coverTone(t.title); roundRect(g, px, rowY, pw, ph, 7); g.fill();
    const l = topImgs[i];
    if (l) {
      g.save(); roundRect(g, px, rowY, pw, ph, 7); g.clip();
      drawCover(g, l.img, px, rowY, pw, ph); g.restore();
      URL.revokeObjectURL(l.url);
    }
    g.fillStyle = ink; g.font = `500 36px ${sans}`;
    g.fillText(truncate(g, t.title, W - M * 2 - 340), px + pw + 26, rowY + 44);
    g.fillStyle = gold; g.font = `30px ${sans}`; g.textAlign = 'right';
    g.fillText('★'.repeat(t.rating || 0), W - M, rowY + 44);
    g.textAlign = 'left';
  });

  g.fillStyle = dim; g.font = `25px ${sans}`;
  g.fillText(`${fav ? `最爱类型 · ${fav}    ` : ''}Reel Diary · 数据来源 TMDB`, M, H - 76);

  canvas.toBlob((blob) => {
    if (!blob || gen !== annualGen) return;
    annualBlob = blob;
    annualFile = new File([blob], `reel-diary-${year}.png`, { type: 'image/png' });
    const el = document.getElementById('annual-img');
    if (el) el.src = URL.createObjectURL(blob);
  }, 'image/png');
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function drawCover(g, img, x, y, w, h) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
  g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
function wrapText(g, text, cx, y, maxW, lh, maxLines) {
  const chars = [...text]; const lines = []; let line = '';
  for (const ch of chars) {
    if (g.measureText(line + ch).width > maxW && line) { lines.push(line); line = ch; }
    else line += ch;
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  lines.forEach((l, i) => g.fillText(l, cx, y + i * lh));
}
function truncate(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let s = text;
  while (s && g.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

/* annual edit + pick */
function annualEditSheet() {
  const year = state.statsYear;
  const list = yearDone(year);
  const cfg = annualConfig(year, list);
  const collage = cfg.collageIds.map(byId).filter(Boolean);
  const top = cfg.topIds.map(byId).filter(Boolean);
  return sheetShell('修改片单图', `${year} 年 · 修改保存在本地`, `
    <div class="field"><label>标题</label><input id="annual-title" value="${esc(cfg.title)}"></div>
    <div class="section-label"><b>—</b> 拼贴海报（点一张换一部）</div>
    <div class="collage-edit">${collage.map((t, i) => `
      <button data-act="annual-collage-pick" data-v="${i}" aria-label="替换第 ${i + 1} 张海报">
        <div class="poster">${posterHTML(t, true)}</div>
      </button>`).join('')}
    </div>
    <div class="section-label"><b>—</b> 年度最佳（调顺序 / 换一部）</div>
    <div>${top.map((t, i) => `
      <div class="edit-row">
        <span class="serif" style="color:var(--dim)">${i + 1}</span>
        <div class="tp">${posterHTML(t, true)}</div>
        <span class="tt">${esc(t.title)}</span>
        <span class="ops">
          <button data-act="annual-top-move" data-v="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
          <button data-act="annual-top-move" data-v="${i}" data-dir="1" ${i === top.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
          <button class="wide" data-act="annual-top-pick" data-v="${i}">换一部</button>
        </span>
      </div>`).join('')}
    </div>
    <div class="sheet-actions">
      <button class="btn secondary" data-act="annual-reset">恢复默认</button>
      <button class="btn" data-act="annual-done">完成</button>
    </div>`, true);
}
function bindAnnualEdit() {
  const input = document.getElementById('annual-title');
  input?.addEventListener('input', () => {
    const year = state.statsYear;
    state.annual[year] = { ...(state.annual[year] || {}), title: input.value };
    saveAnnual();
  });
}
function pickSheet(s) {
  const list = yearDone(state.statsYear);
  return sheetShell('选一部', '从今年看完里选', `
    <div class="pick-grid">${list.map((t) => `
      <button data-act="pick-title" data-id="${t.id}">
        <div class="poster">${posterHTML(t, true)}</div><p>${esc(t.title)}</p>
      </button>`).join('')}
    </div>
    <div class="sheet-actions"><button class="btn secondary" data-act="annual-edit">返回</button></div>`, true);
}
function bindPick() {}

/* ----- Douban import ----- */
function doubanSheet(s) {
  return sheetShell('豆瓣导入', '只导入公开标记，不需要登录、不收集密码', `
    <div class="field"><label>豆瓣主页链接或 ID</label>
      <input id="douban-id" placeholder="比如 https://www.douban.com/people/xxxxxx/ 或直接填 ID" value="${esc(s.peopleId || '')}">
    </div>
    <div class="check-row">
      ${[['done', '看过'], ['want', '想看'], ['watching', '在看']].map(([k, label]) => `
        <label><input type="checkbox" class="douban-scope" value="${k}" ${k === 'done' ? 'checked' : ''}>${label}</label>`).join('')}
    </div>
    <div class="sheet-actions" style="margin-top:0">
      <button class="btn" data-act="douban-start" ${s.busy ? 'disabled' : ''}>${s.busy ? '导入中…' : '开始导入'}</button>
    </div>
    <div id="douban-status">${s.status ? `<div class="notice" style="margin-top:14px">${esc(s.status)}</div>` : ''}</div>
    <div class="section-label"><b>—</b> 抓不到时用备选方式</div>
    <p class="hint">浏览器直连豆瓣常被跨域（CORS）拦截，这是豆瓣的限制，不是你的标记有问题。备选一：把标记列表粘贴进来，每行一部，可带星级和日期，例如：<br>
    <code>寄生虫 ★★★★★ 2026-01-02</code><br><code>信号 5星</code></p>
    <div class="field"><label>粘贴标记列表</label>
      <textarea id="douban-paste" placeholder="每行一部：片名 星级 日期（星级和日期可省略）"></textarea>
    </div>
    <div class="check-row"><label>导入为
      <select id="paste-status" style="margin-left:8px;border:1px solid var(--border);border-radius:10px;padding:7px 10px;background:var(--bg)">
        <option value="done">看过</option><option value="want">想看</option><option value="watching">在看</option>
      </select></label>
    </div>
    <div class="sheet-actions" style="margin-top:0">
      <button class="btn secondary" data-act="douban-paste-import">从粘贴文本导入</button>
    </div>
    <p class="hint" style="margin-top:16px">备选二：在「设置」里导入 JSON 备份文件（Reel Diary 导出的格式）。导入会自动去重，已有条目不会被覆盖，只补缺失的评分和看过日期。${state.settings.tmdbKey ? '导入时会用你的 TMDB Key 自动匹配海报。' : '填了 TMDB Key 后导入会自动匹配海报。'}</p>
  `, true);
}
function bindDouban() {}

function parseDoubanId(input) {
  const m = String(input).match(/people\/([^/?#]+)/);
  if (m) return m[1];
  const bare = String(input).trim();
  return /^[A-Za-z0-9_-]+$/.test(bare) ? bare : null;
}
async function fetchDoubanScope(peopleId, scope) {
  const path = { done: 'collect', want: 'wish', watching: 'do' }[scope];
  const items = [];
  for (let start = 0; start < 1500; start += 30) {
    const url = `https://movie.douban.com/people/${encodeURIComponent(peopleId)}/${path}?start=${start}&sort=time&mode=list`;
    const res = await fetch(url); // will throw on CORS in most browsers
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rows = doc.querySelectorAll('.item');
    if (!rows.length) break;
    rows.forEach((row) => {
      const title = row.querySelector('.title a')?.textContent?.trim().split('/')[0].trim();
      if (!title) return;
      const ratingEl = row.querySelector('[class*="rating"]');
      const rm = ratingEl?.className.match(/rating(\d)-t/);
      const date = row.querySelector('.date')?.textContent?.trim() || '';
      items.push({
        title, status: scope,
        rating: rm ? Number(rm[1]) : null,
        finishedAt: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      });
    });
    if (rows.length < 30) break;
  }
  return items;
}
async function importItems(items, statusEl) {
  let added = 0, skipped = 0, unmatched = 0;
  const hasKey = !!state.settings.tmdbKey.trim();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const existing = state.titles.find((t) => t.title === item.title);
    if (existing) {
      let changed = false;
      if (!existing.rating && item.rating) { existing.rating = item.rating; changed = true; }
      if (!existing.finishedAt && item.finishedAt) { existing.finishedAt = item.finishedAt; changed = true; }
      if (changed) upsertTitle(existing);
      skipped++;
      continue;
    }
    let t = normalizeTitle(item);
    if (hasKey) {
      try {
        const data = await tmdbFetch('/search/multi', { query: item.title, include_adult: 'false' });
        const hit = (data.results || []).find((r) => r.media_type === 'movie' || r.media_type === 'tv');
        if (hit) {
          const detail = await tmdbDetail(hit.id, hit.media_type);
          t = normalizeTitle({ ...detail, ...item, title: detail.title || item.title });
        } else unmatched++;
      } catch { unmatched++; }
    }
    if (t.status === 'done' && t.totalEpisodes) t.currentEpisode = t.totalEpisodes;
    upsertTitle(t);
    added++;
    if (statusEl && i % 10 === 0) statusEl.innerHTML = `<div class="notice" style="margin-top:14px">导入中… ${i + 1} / ${items.length}（新增 ${added}，跳过 ${skipped}）</div>`;
  }
  return { added, skipped, unmatched };
}
async function startDoubanImport() {
  const s = state.sheet;
  const input = document.getElementById('douban-id').value;
  const peopleId = parseDoubanId(input);
  const statusEl = document.getElementById('douban-status');
  if (!peopleId) { toast('填一下豆瓣主页链接或 ID'); return; }
  const scopes = [...document.querySelectorAll('.douban-scope:checked')].map((el) => el.value);
  if (!scopes.length) { toast('至少勾选一种标记'); return; }
  s.busy = true; s.peopleId = input; renderSheet();
  const el = document.getElementById('douban-status');
  try {
    let all = [];
    for (const scope of scopes) {
      el.innerHTML = `<div class="notice" style="margin-top:14px">正在抓取「${STATUS_LABEL[scope]}」标记…</div>`;
      all = all.concat(await fetchDoubanScope(peopleId, scope));
    }
    if (!all.length) throw new Error('EMPTY');
    const r = await importItems(all, el);
    s.status = `导入完成：共 ${all.length} 条，新增 ${r.added}，已存在跳过 ${r.skipped}${r.unmatched ? `，${r.unmatched} 条没匹配到 TMDB 海报（可用文字封面）` : ''}。`;
    toast('豆瓣导入完成');
  } catch (err) {
    s.status = err.message === 'EMPTY'
      ? '没抓到标记：可能标记设成了私密，或 ID 不对。把标记公开后再试，或用下方粘贴导入。'
      : '豆瓣拦截了浏览器直连（跨域限制），抓不到公开标记。用下方「粘贴标记列表」或设置里的 JSON 导入，一样能导进来。';
  }
  s.busy = false;
  render();
  openSheet(s);
}
function parsePasteList(text, status) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    let rating = null, finishedAt = null;
    const dateM = line.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (dateM) {
      finishedAt = `${dateM[1]}-${dateM[2].padStart(2, '0')}-${dateM[3].padStart(2, '0')}`;
      line = line.replace(dateM[0], ' ');
    }
    const starM = line.match(/([★⭐]{1,5})/) || line.match(/([1-5])\s*星/);
    if (starM) {
      rating = starM[1].length && /[★⭐]/.test(starM[1]) ? [...starM[1]].length : Number(starM[1]);
      line = line.replace(starM[0], ' ');
    }
    const title = line.replace(/[\t,，|]/g, ' ').replace(/\s+/g, ' ').trim().split(' / ')[0].trim();
    return title ? { title, status, rating, finishedAt: status === 'done' ? finishedAt : null } : null;
  }).filter(Boolean);
}

/* ----- settings ----- */
function settingsSheet() {
  const hasKey = !!state.settings.tmdbKey.trim();
  return sheetShell('设置', '数据只存在你的浏览器本地', `
    <div class="section-label" style="margin-top:0"><b>—</b> TMDB API Key</div>
    <p class="hint">搜海报、剧照、简介和导入自动匹配海报需要你自己的 TMDB Key（免费，个人使用）。
    <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">去 TMDB 申请 ↗</a>
    注册账号 → 设置 → API → Developer（免费）→ 复制 API Key（v3）。Key 只存在你的浏览器里，不会上传。</p>
    <div class="field"><label>API Key（v3）</label>
      <input id="tmdb-key" type="password" value="${esc(state.settings.tmdbKey)}" placeholder="粘贴你的 TMDB API Key" autocomplete="off">
    </div>
    <div class="sheet-actions" style="margin-top:0">
      <button class="btn" data-act="save-key">保存 Key</button>
      ${hasKey ? '<button class="btn secondary" data-act="test-key">测试连接</button>' : ''}
    </div>
    <div class="section-label"><b>—</b> 备份与恢复</div>
    <p class="hint">当前片单 ${state.titles.length} 条。导出 JSON 可以备份、换浏览器或换设备时再导入回来。</p>
    <div class="sheet-actions" style="margin-top:0">
      <button class="btn secondary" data-act="export-json">导出 JSON 备份</button>
      <label class="btn secondary" style="display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:1;min-width:130px">
        导入 JSON<input id="import-json" type="file" accept="application/json,.json" hidden>
      </label>
    </div>
    <div class="section-label"><b>—</b> 数据</div>
    <div class="sheet-actions" style="margin-top:0">
      <button class="btn secondary" data-act="demo">载入演示数据</button>
      <button class="btn danger" data-act="clear-all">清空全部数据</button>
    </div>
    <p class="hint" style="margin-top:18px">Reel Diary 独立版 · 数据来源 TMDB（This product uses the TMDB API but is not endorsed or certified by TMDB）· 豆瓣标记归豆瓣与用户所有。</p>
  `);
}
function bindSettings() {
  document.getElementById('import-json')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const arr = Array.isArray(data) ? data : data.titles;
      if (!Array.isArray(arr)) throw new Error('bad');
      const items = arr.map((x) => normalizeTitle(x));
      let added = 0, skipped = 0;
      for (const t of items) {
        if (state.titles.some((x) => x.id === t.id || x.title === t.title)) { skipped++; continue; }
        state.titles.push(t); added++;
      }
      saveTitles();
      toast(`导入完成：新增 ${added}，跳过 ${skipped}`);
      closeSheet();
    } catch { toast('这个 JSON 文件读不出来，确认是 Reel Diary 导出的备份。'); }
  });
}

/* ----- demo data (typographic covers, one-tap clear in settings) ----- */
function loadDemo() {
  const year = new Date().getFullYear();
  const demo = [
    { title: '演示 · 寄生虫', kind: 'movie', status: 'done', rating: 5, genre: '剧情 · 惊悚', year: 2019, runtimeMinutes: 132, finishedAt: `${year}-02-14`, review: '演示数据，可在设置里一键清空。' },
    { title: '演示 · 千与千寻', kind: 'anime', status: 'done', rating: 5, genre: '动画 · 奇幻', year: 2001, runtimeMinutes: 125, finishedAt: `${year}-03-08` },
    { title: '演示 · 信号', kind: 'tv', status: 'watching', rating: 4, genre: '悬疑 · 犯罪', year: 2016, currentEpisode: 6, totalEpisodes: 16, runtimeMinutes: 65 },
    { title: '演示 · 沙丘 2', kind: 'movie', status: 'want', genre: '科幻 · 冒险', year: 2024, runtimeMinutes: 166 },
  ];
  let added = 0;
  for (const d of demo) {
    if (state.titles.some((t) => t.title === d.title)) continue;
    state.titles.unshift(normalizeTitle(d)); added++;
  }
  saveTitles();
  toast(added ? '演示数据已载入，设置里可清空' : '演示数据已经在片单里了');
  closeSheet();
}

/* ---------------- global actions ---------------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id;

  if (act === 'backdrop' && e.target === el) return closeSheet();
  if (act === 'close-sheet') return closeSheet();
  if (act === 'theme') {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(LS_THEME, next); } catch {}
    return render();
  }
  if (act === 'refresh') {
    state.refreshing = true; render();
    state.titles = load(LS_TITLES, []);
    setTimeout(() => { state.refreshing = false; render(); toast('已刷新'); }, 500);
    return;
  }
  if (act === 'backtop') return window.scrollTo({ top: 0, behavior: 'smooth' });
  if (act === 'tab') { state.tab = el.dataset.v; return render(); }
  if (act === 'kind') { state.kind = el.dataset.v; return render(); }
  if (act === 'add') return openSheet({ type: 'edit', id: null });
  if (act === 'detail') return openSheet({ type: 'detail', id });
  if (act === 'edit') return openSheet({ type: 'edit', id });
  if (act === 'settings') return openSheet({ type: 'settings' });
  if (act === 'douban-open') return openSheet({ type: 'douban' });
  if (act === 'stats-open') { state.statsMonth = null; return openSheet({ type: 'stats' }); }
  if (act === 'tmdb-open') return openTmdb(state.query.trim());
  if (act === 'demo') return loadDemo();

  if (act === 'episode-plus') {
    const t = byId(id); if (!t) return;
    t.currentEpisode += 1;
    if (t.totalEpisodes && t.currentEpisode >= t.totalEpisodes) {
      t.currentEpisode = t.totalEpisodes;
      t.status = 'done'; t.finishedAt = todayISO();
      toast(`《${t.title}》看完啦 🎉`);
    } else toast(`《${t.title}》看到第 ${t.currentEpisode} 集`);
    upsertTitle(t);
    const sheet = state.sheet;
    render();
    if (sheet) openSheet(sheet);
    return;
  }
  if (act === 'set-status') {
    const t = byId(id); if (!t) return;
    t.status = el.dataset.v;
    if (t.status === 'done' && !t.finishedAt) t.finishedAt = todayISO();
    upsertTitle(t);
    render(); openSheet({ type: 'detail', id });
    return;
  }
  if (act === 'delete') {
    const t = byId(id); if (!t) return;
    if (!confirm(`删除《${t.title}》？评分和记录会一起删掉。`)) return;
    state.titles = state.titles.filter((x) => x.id !== id);
    saveTitles(); toast('已删除'); return closeSheet();
  }
  if (act === 'still') {
    const t = byId(id); if (!t?.stills) return;
    return openLightbox(t, Number(el.dataset.v));
  }
  if (act === 'rematch') {
    const t = byId(id);
    return openTmdb(t ? t.title : '', id);
  }
  if (act === 'tmdb-add') return addFromTmdb(Number(el.dataset.tmdb), el.dataset.type, el.dataset.v);
  if (act === 'tmdb-rematch-pick') {
    return rematchFromTmdb(state.sheet.rematchId, Number(el.dataset.tmdb), el.dataset.type);
  }
  if (act === 'stats-year') { state.statsYear = Number(el.dataset.v); state.statsMonth = null; return renderSheet(); }
  if (act === 'stats-month') {
    const m = Number(el.dataset.v);
    state.statsMonth = state.statsMonth === m ? null : m;
    return renderSheet();
  }
  if (act === 'annual-edit') return openSheet({ type: 'annualEdit' });
  if (act === 'annual-done') return openSheet({ type: 'stats' });
  if (act === 'annual-reset') {
    delete state.annual[state.statsYear]; saveAnnual();
    toast('已恢复默认'); return openSheet({ type: 'annualEdit' });
  }
  if (act === 'annual-collage-pick') return openSheet({ type: 'pick', target: 'collage', index: Number(el.dataset.v) });
  if (act === 'annual-top-pick') return openSheet({ type: 'pick', target: 'top', index: Number(el.dataset.v) });
  if (act === 'pick-title') {
    const s = state.sheet; const year = state.statsYear;
    const cfg = annualConfig(year, yearDone(year));
    const key = s.target === 'collage' ? 'collageIds' : 'topIds';
    const ids = [...cfg[key]];
    ids[s.index] = id;
    state.annual[year] = {
      title: cfg.title,
      collage: s.target === 'collage' ? ids : cfg.collageIds,
      top: s.target === 'top' ? ids : cfg.topIds,
    };
    saveAnnual();
    return openSheet({ type: 'annualEdit' });
  }
  if (act === 'annual-top-move') {
    const year = state.statsYear;
    const cfg = annualConfig(year, yearDone(year));
    const ids = [...cfg.topIds];
    const i = Number(el.dataset.v), j = i + Number(el.dataset.dir);
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    state.annual[year] = { title: cfg.title, collage: cfg.collageIds, top: ids };
    saveAnnual();
    return renderSheet();
  }
  if (act === 'annual-save') {
    if (!annualBlob) return toast('片单图还在生成，稍等一下');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(annualBlob);
    a.download = `reel-diary-${state.statsYear}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return;
  }
  if (act === 'annual-share') {
    if (!annualFile) return toast('片单图还在生成，稍等一下');
    if (navigator.canShare?.({ files: [annualFile] })) {
      try { await navigator.share({ files: [annualFile], title: 'Reel Diary 年度片单' }); }
      catch { /* user cancelled */ }
    } else {
      toast('这个浏览器不支持直接分享，已为你保存图片');
      document.querySelector('[data-act="annual-save"]')?.click();
    }
    return;
  }
  if (act === 'douban-start') return startDoubanImport();
  if (act === 'douban-paste-import') {
    const text = document.getElementById('douban-paste').value;
    const status = document.getElementById('paste-status').value;
    const items = parsePasteList(text, status);
    if (!items.length) return toast('先粘贴标记列表，每行一部');
    const statusEl = document.getElementById('douban-status');
    statusEl.innerHTML = `<div class="notice" style="margin-top:14px">导入中…共 ${items.length} 条</div>`;
    const r = await importItems(items, statusEl);
    state.sheet.status = `粘贴导入完成：共 ${items.length} 条，新增 ${r.added}，已存在跳过 ${r.skipped}${r.unmatched ? `，${r.unmatched} 条没匹配到海报` : ''}。`;
    toast('导入完成');
    render(); openSheet(state.sheet);
    return;
  }
  if (act === 'save-key') {
    state.settings.tmdbKey = document.getElementById('tmdb-key').value.trim();
    saveSettings();
    toast(state.settings.tmdbKey ? 'TMDB Key 已保存' : 'Key 已清除');
    return renderSheet();
  }
  if (act === 'test-key') {
    toast('正在测试 TMDB 连接…');
    try {
      await tmdbFetch('/configuration');
      toast('TMDB 连接正常 ✅');
    } catch { toast('连接失败，检查 Key 是否正确'); }
    return;
  }
  if (act === 'export-json') {
    const blob = new Blob([JSON.stringify({ app: 'reel-diary', version: 1, exportedAt: new Date().toISOString(), titles: state.titles }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `reel-diary-backup-${todayISO()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return;
  }
  if (act === 'clear-all') {
    if (!confirm('清空全部片单数据？此操作不可恢复，建议先导出备份。')) return;
    state.titles = []; state.annual = {};
    saveTitles(); saveAnnual();
    toast('已清空');
    return closeSheet();
  }
});

/* lightbox */
function openLightbox(t, index) {
  let i = index;
  const root = document.createElement('div');
  root.className = 'lightbox';
  const draw = () => {
    root.innerHTML = `
      <img src="${TMDB_IMG}w1280${esc(t.stills[i])}" alt="剧照 ${i + 1}">
      <button class="close" aria-label="关闭">${ICON.x}</button>
      ${t.stills.length > 1 ? '<button class="nav prev" aria-label="上一张">‹</button><button class="nav next" aria-label="下一张">›</button>' : ''}`;
    root.querySelector('.close').onclick = () => root.remove();
    const prev = root.querySelector('.prev'), next = root.querySelector('.next');
    if (prev) prev.onclick = (e) => { e.stopPropagation(); i = (i - 1 + t.stills.length) % t.stills.length; draw(); };
    if (next) next.onclick = (e) => { e.stopPropagation(); i = (i + 1) % t.stills.length; draw(); };
  };
  root.onclick = (e) => { if (e.target === root) root.remove(); };
  draw();
  document.body.appendChild(root);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelector('.lightbox')?.remove();
    if (state.sheet) closeSheet();
  }
});
window.addEventListener('scroll', () => {
  const show = window.scrollY > 900;
  if (show !== state.showBackTop) {
    state.showBackTop = show;
    document.querySelector('.backtop')?.remove();
    if (show && !state.sheet) {
      const btn = document.createElement('button');
      btn.className = 'backtop'; btn.dataset.act = 'backtop';
      btn.setAttribute('aria-label', '回到顶部'); btn.textContent = '↑';
      document.body.appendChild(btn);
    }
  }
}, { passive: true });

/* ---------------- init ---------------- */
state.titles = state.titles.map(normalizeTitle);
render();
