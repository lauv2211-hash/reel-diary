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
const TMDB_API = 'https://api.tmdb.org/3';

const state = {
  titles: load(LS_TITLES, []),
  settings: load(LS_SETTINGS, { tmdbKey: '' }),
  annual: load(LS_ANNUAL, {}), // { [year]: {title, collage:[id], top:[id]} }
  tab: 'home',          // home | watching | want | done
  kind: 'all',
  query: '',
  sheet: null,          // {type, ...}
  statsYear: null,
  statsMonth: null,
  toast: '',
  showBackTop: false,
  refreshing: false,
  daily: null, dailyIdx: 0, dailyLoading: false,
  trending: null, trendWindow: 'day', trendLoading: false,
  watchIdx: 0, wallLimit: 60,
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
    bannerUrl: raw.bannerUrl || null,
    seasonNumber: raw.seasonNumber || null,
    awards: raw.awards || null,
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
    if (state.tab !== 'home' && t.status !== state.tab) return false;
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
  refresh: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>',
  moon: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z"/></svg>',
  sun: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  gear: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.24.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/></svg>',
  x: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  chart: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 20V10m7 10V4m7 16v-8"/></svg>',
  download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4.5-4.5M12 15 7.5 10.5M4 19h16"/></svg>',
};

/* ---------------- main render ---------------- */
const app = document.getElementById('app');

function render() {
  const year = new Date().getFullYear();
  const doneThisYear = state.titles.filter((t) => t.status === 'done' && (t.finishedAt || '').startsWith(String(year))).length;
  const home = state.tab === 'home';
  app.innerHTML = `
  <div class="wrap">
    <header class="top">
      <div class="brand"><h1 class="serif">Reel Diary</h1>
        <p>${year} 年已看 ${doneThisYear} 部</p></div>
      <div class="icon-btns">
        <button class="icon-btn ${state.refreshing ? 'spinning' : ''}" data-act="refresh" aria-label="刷新" title="刷新">${ICON.refresh}</button>
        <button class="icon-btn" data-act="theme" aria-label="切换深浅色" title="切换深浅色">${isDark() ? ICON.sun : ICON.moon}</button>
        <button class="icon-btn" data-act="settings" aria-label="设置" title="设置">${ICON.gear}</button>
      </div>
    </header>
    <div class="search-row"><div class="search-pill">${ICON.search}
      <input id="local-search" type="search" placeholder="搜索片名、短评…" value="${esc(state.query)}" aria-label="搜索本地片单">
      <button class="tmdb-btn" data-act="tmdb-open" title="搜 TMDB">TMDB</button></div></div>
    <nav class="tabs" aria-label="页面">
      ${[['home', '首页'], ['watching', '在看'], ['want', '想看'], ['done', '看过']].map(([k, l]) =>
        `<button class="tab ${state.tab === k ? 'active' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}
    </nav>
    <div class="tool-row ${home ? 'home' : ''}">
      ${home ? '' : `<div class="chip-row">
        <button class="chip ${state.kind === 'all' ? 'active' : ''}" data-act="kind" data-v="all">全部</button>
        ${KIND_ORDER.map((k) => `<button class="chip ${state.kind === k ? 'active' : ''}" data-act="kind" data-v="${k}">${KIND_LABEL[k]}</button>`).join('')}
      </div>`}
      <span class="spacer"></span>
      <button class="tool-btn discover-btn" data-act="discover-open">◎ 发现</button>
      <button class="tool-btn" data-act="stats-open">${ICON.chart}观影统计</button>
    </div>
    ${home ? homeHTML() : pageHTML()}
    <footer>Reel Diary · 数据保存在你的浏览器本地<br>
      影视数据来源 TMDB · This product uses the TMDB API but is not endorsed or certified by TMDB.</footer>
  </div>
  <div id="sheet-root"></div><div id="toast-root"></div>
  ${state.showBackTop && !state.sheet ? '<button class="backtop" data-act="backtop" aria-label="回到顶部">↑</button>' : ''}`;
  const search = document.getElementById('local-search');
  search.addEventListener('input', () => {
    state.query = search.value; state.wallLimit = 60;
    if (state.tab === 'home') return; // 首页搜索不出结果，只过滤后面三页
    const pos = search.selectionStart; render();
    const again = document.getElementById('local-search');
    again.focus(); again.setSelectionRange(pos, pos);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.query.trim()) openTmdb(state.query.trim());
  });
  bindHome(); bindWatchCards();
  renderSheet(); renderToast();
}

/* ----- home: 每日推荐 + 热门 ----- */
const LS_CACHE = 'reel-diary-cache-v1';
function cacheGet(k, ttl) {
  try { const c = load(LS_CACHE, {})[k]; return c && Date.now() - c.at < ttl ? c.v : null; } catch { return null; }
}
function cacheSet(k, v) { const c = load(LS_CACHE, {}); c[k] = { at: Date.now(), v }; save(LS_CACHE, c); }
const mapTmdbItem = (r, type) => ({
  tmdbId: r.id, mediaType: type || r.media_type,
  title: r.title || r.name || '未命名',
  year: Number((r.release_date || r.first_air_date || '').slice(0, 4)) || null,
  posterPath: r.poster_path, backdropPath: r.backdrop_path,
  overview: r.overview || '', voteAverage: r.vote_average || null,
  genreIds: r.genre_ids || [], date: r.release_date || r.first_air_date || '',
});
function homeHTML() {
  const d = state.daily, tr = state.trending;
  return `
  <div class="section-head"><h2>每日推荐</h2></div>
  ${d && d.length ? `<section class="daily" aria-label="每日推荐">
      <div class="daily-track" style="transform:translateX(-${state.dailyIdx * 100}%)">
      ${d.map((r) => `<article class="daily-slide">
        ${r.backdropPath || r.posterPath ? `<img class="bg" src="${TMDB_IMG}w1280${esc(r.backdropPath || r.posterPath)}" alt="">` : ''}
        <div class="veil"></div><div class="inner">
          <h3 class="serif">${esc(r.title)}</h3>
          <div class="meta">${[r.mediaType === 'movie' ? '电影' : '电视剧', r.year, r.voteAverage ? `TMDB ${r.voteAverage.toFixed(1)}` : ''].filter(Boolean).join(' · ')}</div>
          ${r.overview ? `<p class="ov">${esc(r.overview)}</p>` : ''}
          <button class="btn-ghost" data-act="tmdb-detail" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}">查看详情</button>
        </div></article>`).join('')}
      </div></section>
    <div class="dots">${d.map((_, i) => `<button class="dot ${i === state.dailyIdx ? 'active' : ''}" data-act="daily-dot" data-v="${i}" aria-label="第 ${i + 1} 部"></button>`).join('')}</div>`
    : `<div class="home-note">${state.settings.tmdbKey ? '正在为你挑今天的片子…' : '在设置里填 TMDB Key，首页就会有每日推荐和热门。'}</div>`}
  <div class="section-head"><h2>热门</h2>
    <div class="trend-toggle">
      ${[['day', '今日'], ['week', '本周']].map(([k, l]) => `<button class="${state.trendWindow === k ? 'active' : ''}" data-act="trend-window" data-v="${k}">${l}</button>`).join('')}
    </div>
    <span class="spacer"></span>
    <button class="arrow-btn" data-act="trend-scroll" data-v="-1" aria-label="向左">‹</button>
    <button class="arrow-btn" data-act="trend-scroll" data-v="1" aria-label="向右">›</button>
  </div>
  ${tr && tr.length ? `<div class="trend-row" id="trend-row">${tr.map((r) => {
      const marked = state.titles.find((t) => t.tmdbId === r.tmdbId && t.tmdbType === r.mediaType);
      return `<button class="trend-card" data-act="tmdb-detail" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}">
        <div class="poster">${r.posterPath ? `<img src="${TMDB_IMG}w342${esc(r.posterPath)}" alt="" loading="lazy">` : `<div class="cover"><span class="t serif">${esc(r.title)}</span></div>`}
        ${marked ? `<span class="badge">${STATUS_LABEL[marked.status]}</span>` : ''}</div>
        <h3>${esc(r.title)}</h3><div class="meta">${esc(r.date)}${r.voteAverage ? ` · ★ ${r.voteAverage.toFixed(1)}` : ''}</div>
      </button>`; }).join('')}</div>`
    : `<div class="home-note">${state.settings.tmdbKey ? '热门加载中…' : ''}</div>`}`;
}
let dailyTimer = null;
function bindHome() {
  clearInterval(dailyTimer);
  if (state.tab !== 'home') return;
  loadHome();
  if (state.daily?.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dailyTimer = setInterval(() => {
      if (state.sheet || state.tab !== 'home') return;
      state.dailyIdx = (state.dailyIdx + 1) % state.daily.length;
      const track = document.querySelector('.daily-track');
      if (track) track.style.transform = `translateX(-${state.dailyIdx * 100}%)`;
      document.querySelectorAll('.dot').forEach((el, i) => el.classList.toggle('active', i === state.dailyIdx));
    }, 5000);
  }
}
async function loadHome() {
  if (!state.settings.tmdbKey.trim()) return;
  if (!state.trending && !state.trendLoading) loadTrending();
  if (!state.daily && !state.dailyLoading) {
    state.dailyLoading = true;
    try {
      const today = todayISO();
      let picks = cacheGet('daily-' + today, 36e5 * 24);
      if (!picks) {
        const seeds = state.titles.filter((t) => t.status === 'done' && t.rating >= 4 && t.tmdbId);
        if (seeds.length) {
          const seed = seeds[[...today].reduce((a, c) => a + c.charCodeAt(0), 0) % seeds.length];
          const data = await tmdbFetch(`/${seed.tmdbType || 'movie'}/${seed.tmdbId}/recommendations`);
          picks = (data.results || []).slice(0, 5).map((r) => mapTmdbItem(r, seed.tmdbType || 'movie'));
        }
        if (!picks?.length) {
          const data = await tmdbFetch('/trending/all/day');
          picks = (data.results || []).filter((r) => r.media_type !== 'person').slice(0, 5).map((r) => mapTmdbItem(r));
        }
        cacheSet('daily-' + today, picks);
      }
      state.daily = picks;
    } catch { state.daily = []; }
    state.dailyLoading = false;
    if (state.tab === 'home' && !state.sheet) render();
  }
}
async function loadTrending() {
  state.trendLoading = true;
  const w = state.trendWindow;
  try {
    let items = cacheGet('trend-' + w, w === 'day' ? 36e5 * 6 : 36e5 * 24);
    if (!items) {
      const data = await tmdbFetch(`/trending/all/${w}`);
      items = (data.results || []).filter((r) => r.media_type === 'movie' || r.media_type === 'tv').map((r) => mapTmdbItem(r));
      cacheSet('trend-' + w, items);
    }
    if (state.trendWindow === w) state.trending = items;
  } catch { state.trending = []; }
  state.trendLoading = false;
  if (state.tab === 'home' && !state.sheet) render();
}

/* ----- 在看 / 想看 / 看过 ----- */
function pageHTML() {
  const list = filteredTitles();
  if (!list.length) return emptyHTML();
  if (state.tab === 'watching' && state.kind === 'all' && !state.query.trim()) return watchCarouselHTML(list);
  if (state.tab === 'watching') return `<div class="section-head"><h2>正在追${state.kind !== 'all' ? ' · ' + KIND_LABEL[state.kind] : ''}</h2></div>
    <div class="watch-cards">${list.map(watchCardHTML).join('')}</div>`;
  if (state.tab === 'want') {
    const mins = list.reduce((s, t) => s + (t.runtimeMinutes || (t.kind === 'movie' ? 110 : 45 * (t.totalEpisodes || 1))), 0);
    return `<div class="section-head"><h2>想看清单</h2><span class="head-note">${list.length} 部 · 约 ${Math.round(mins / 60)} 小时</span></div>
    <div class="want-list">${list.map((t, i) => `<article class="want-row">
      <span class="want-num serif">${String(i + 1).padStart(2, '0')}</span>
      <button class="want-poster" data-act="detail" data-id="${t.id}">${posterHTML(t, true)}</button>
      <div class="want-info"><h3>${esc(t.title)}</h3>
        <div class="meta">${[t.year, KIND_LABEL[t.kind], t.runtimeMinutes ? `${t.runtimeMinutes} 分钟` : '', t.tmdbRating ? `TMDB ${t.tmdbRating.toFixed(1)}` : ''].filter(Boolean).join(' · ')}</div>
        ${t.overview ? `<p class="ov">${esc(t.overview)}</p>` : ''}</div>
      <button class="btn secondary want-start" data-act="start-watch" data-id="${t.id}">开始看</button>
    </article>`).join('')}</div>`;
  }
  const shown = list.slice(0, state.wallLimit);
  return `<main class="wall">${shown.map((t, i) => cardHTML(t, i)).join('')}</main>
    ${list.length > shown.length ? `<div class="more-row"><button class="btn secondary" data-act="wall-more">加载更多（${shown.length} / ${list.length}）</button></div>` : ''}`;
}
function watchCarouselHTML(list) {
  state.watchIdx = Math.min(state.watchIdx, list.length - 1);
  const t = list[state.watchIdx];
  const bg = t.bannerUrl || t.backdropUrl || t.posterUrl;
  const pt = progressText(t);
  return `<div class="section-head"><h2>正在追</h2><span class="head-note">${state.watchIdx + 1} / ${list.length}</span></div>
  <section class="featured watch-banner" id="watch-banner">
    ${bg ? `<img class="bg kenburns" src="${esc(bg)}" alt="">` : ''}<div class="veil"></div><div class="sheen"></div>
    <div class="inner rise">
      <h2 class="serif">${esc(t.title)}</h2>
      <div class="meta">${[t.year, KIND_LABEL[t.kind], (t.genre || '').split(/[·/、]/)[0], pt].filter(Boolean).join(' · ')}</div>
      ${t.overview ? `<p class="ov">${esc(t.overview)}</p>` : ''}
      <div class="actions">
        ${t.kind !== 'movie' ? `<button class="btn-gold" data-act="episode-plus" data-id="${t.id}">看完一集 +1</button>` : ''}
        <button class="btn-ghost" data-act="detail" data-id="${t.id}">详情</button>
      </div>${progressBar(t, true)}
    </div>
    ${list.length > 1 ? `<button class="banner-nav prev" data-act="watch-nav" data-v="-1" aria-label="上一部">‹</button>
    <button class="banner-nav next" data-act="watch-nav" data-v="1" aria-label="下一部">›</button>` : ''}
  </section>
  ${list.length > 1 ? `<div class="dots">${list.map((_, i) => `<button class="dot ${i === state.watchIdx ? 'active' : ''}" data-act="watch-dot" data-v="${i}" aria-label="第 ${i + 1} 部"></button>`).join('')}</div>` : ''}`;
}
function watchCardHTML(t) {
  const pt = progressText(t);
  const stills = t.stills?.length ? t.stills : (t.backdropUrl ? [null] : []);
  return `<article class="watch-card">
    <button class="watch-poster" data-act="detail" data-id="${t.id}">${posterHTML(t, true)}</button>
    <div class="watch-info"><h3>${esc(t.title)}</h3>
      <div class="meta">${[t.year, (t.genre || '').split(/[·/、]/)[0], t.tmdbRating ? `TMDB ${t.tmdbRating.toFixed(1)}` : ''].filter(Boolean).join(' · ')}</div>
      ${pt ? `<div class="meta">${pt}</div>${progressBar(t)}` : ''}
      ${t.kind !== 'movie' ? `<button class="mini" data-act="episode-plus" data-id="${t.id}">看完一集 +1</button>` : ''}
    </div>
    ${stills.length ? `<div class="watch-stills-wrap"><div class="watch-stills">
      ${stills.map((p, i) => p ? `<button data-act="still" data-id="${t.id}" data-v="${i}"><img src="${TMDB_IMG}w300${esc(p)}" alt="" loading="lazy"></button>`
        : `<img src="${esc(t.backdropUrl)}" alt="" loading="lazy">`).join('')}
      </div><input type="range" class="stills-range" min="0" max="100" value="0" aria-label="滚动剧照"></div>` : ''}
  </article>`;
}
function bindWatchCards() {
  document.querySelectorAll('.watch-stills-wrap').forEach((wrap) => {
    const strip = wrap.querySelector('.watch-stills'), range = wrap.querySelector('.stills-range');
    if (!strip || !range) return;
    const max = () => Math.max(1, strip.scrollWidth - strip.clientWidth);
    range.addEventListener('input', () => { strip.scrollLeft = max() * range.value / 100; });
    strip.addEventListener('scroll', () => { range.value = strip.scrollLeft / max() * 100; }, { passive: true });
  });
  const banner = document.getElementById('watch-banner');
  if (banner) {
    let x0 = null;
    banner.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    banner.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 48) document.querySelector(`[data-act="watch-nav"][data-v="${dx < 0 ? 1 : -1}"]`)?.click();
      x0 = null;
    }, { passive: true });
  }
  // fetch stills for watching cards lazily
  if (state.tab === 'watching' && state.settings.tmdbKey) {
    state.titles.filter((t) => t.status === 'watching' && t.stills === null && t.tmdbId)
      .slice(0, 6).forEach((t) => fetchStills(t).then(() => { if (state.tab === 'watching' && !state.sheet) render(); }));
  }
}
function cardHTML(t, i) {
  const pt = progressText(t);
  const genre1 = (t.genre || '').split(/[·/、,，]/).map((s) => s.trim()).filter(Boolean)[0];
  const meta = [t.year, genre1].filter(Boolean).join(' · ');
  return `<button class="card" data-act="detail" data-id="${t.id}" style="animation-delay:${Math.min(i, 18) * 35}ms" aria-label="《${esc(t.title)}》详情">
    <div class="poster">${posterHTML(t)}</div>
    <h3>${esc(t.title)}</h3>
    ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}
    ${starsHTML(t.rating)}
    ${pt ? `<div class="prog-text">${pt}</div>${progressBar(t)}` : ''}
  </button>`;
}
function emptyHTML() {
  if (state.titles.length === 0) {
    return `<div class="empty"><div class="serif">片单还是空的</div>
      <p>搜 TMDB 添加第一部。所有数据只存在你的浏览器里，不上传任何服务器。</p>
      <div class="row"><button class="btn" data-act="tmdb-open">搜 TMDB 添加</button></div></div>`;
  }
  return `<div class="empty"><div class="serif">这里还没有片子</div>
    <p>${state.query ? `没有找到「${esc(state.query)}」，换个关键词，或者去 TMDB 搜搜看。` : '这个筛选下暂时是空的。'}</p>
    ${state.query ? '<div class="row"><button class="btn" data-act="tmdb-open">去 TMDB 搜</button></div>' : ''}</div>`;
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
    stats: statsSheet, settings: settingsSheet,
    pick: pickSheet, annualEdit: annualEditSheet,
    season: seasonSheet, tmdbDetail: tmdbDetailSheet, discover: discoverSheet,
  };
  root.innerHTML = (builders[s.type] || (() => ''))(s);
  const binders = {
    detail: bindDetail, edit: bindEdit, tmdb: bindTmdb,
    stats: bindStats, settings: bindSettings,
    pick: bindPick, annualEdit: bindAnnualEdit,
    season: bindSeason, tmdbDetail: bindTmdbDetail, discover: bindDiscover,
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
    <div id="awards-slot">${awardsHTML(t)}</div>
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
  if (!t || !t.tmdbId || !state.settings.tmdbKey) return;
  if (t.stills === null) fetchStills(t).then(() => {
    const slot = document.getElementById('stills-slot');
    if (slot && state.sheet?.type === 'detail' && state.sheet.id === t.id) slot.innerHTML = stillsHTML(t);
  });
  if (!t.awards) fetchAwards(t).then(() => {
    const slot = document.getElementById('awards-slot');
    if (slot && state.sheet?.type === 'detail' && state.sheet.id === t.id) slot.innerHTML = awardsHTML(t);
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
  return sheetShell('编辑', '', `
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
  openSheet({ type: 'tmdb', query, rematchId, results: null, loading: false, error: '', filter: 'all', shown: 8 });
  if (query) runTmdbSearch(query);
}
function tmdbSheet(s) {
  const hasKey = !!state.settings.tmdbKey.trim();
  let body;
  if (!hasKey) {
    body = `<div class="notice warn">还没有填 TMDB API Key。TMDB 免费开放给个人使用，申请一个填进来就能搜海报、剧照和简介了。</div>
    <p class="hint">申请步骤：注册 TMDB 账号 → 设置 → API → 申请 Developer（免费）→ 复制 API Key（v3）。<br>
    <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">打开 TMDB API 设置页 ↗</a></p>
    <div class="sheet-actions"><button class="btn" data-act="settings">去设置里填 Key</button></div>`;
  } else {
    body = `<div class="search-pill" style="margin-bottom:10px">${ICON.search}
      <input id="tmdb-input" type="search" placeholder="搜电影、电视剧、动漫…" value="${esc(s.query)}" aria-label="TMDB 搜索" autocomplete="off"></div>
    <div class="chip-row" style="margin-bottom:6px">
      ${[['all', '全部'], ['movie', '电影'], ['tv', '电视剧']].map(([k, l]) =>
        `<button class="chip ${s.filter === k ? 'active' : ''}" data-act="tmdb-filter" data-v="${k}">${l}</button>`).join('')}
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
  const list = s.results.filter((r) => s.filter === 'all' || r.mediaType === s.filter);
  if (!list.length) return `<p class="center-note">TMDB 里没找到「${esc(s.query)}」，换个名字试试。</p>`;
  const shown = list.slice(0, s.shown);
  return shown.map((r) => {
    const existing = state.titles.find((t) => t.tmdbId === r.tmdbId && t.tmdbType === r.mediaType);
    const meta = [r.year, r.mediaType === 'movie' ? '电影' : '电视剧', r.voteAverage ? `TMDB ${r.voteAverage.toFixed(1)}` : ''].filter(Boolean).join(' · ');
    let ops;
    if (s.rematchId) ops = `<button class="mini done" data-act="tmdb-rematch-pick" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}">换成这部</button>`;
    else if (existing) ops = `<span class="mini done">已在片单 · ${STATUS_LABEL[existing.status]}</span>`;
    else ops = ['want', 'watching', 'done'].map((k) =>
      `<button class="mini" data-act="tmdb-add" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}" data-v="${k}">${STATUS_LABEL[k]}</button>`).join('');
    return `<div class="result">
      <button class="rp" data-act="tmdb-detail" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}">${r.posterPath ? `<img src="${TMDB_IMG}w185${esc(r.posterPath)}" alt="" loading="lazy">` : ''}</button>
      <div style="flex:1;min-width:0"><h4>${esc(r.title)}</h4><div class="meta">${esc(meta)}</div>
        ${r.overview ? `<div class="ov">${esc(r.overview)}</div>` : ''}<div class="ops">${ops}</div></div></div>`;
  }).join('') + (list.length > shown.length
    ? `<div class="more-row"><button class="btn secondary" data-act="tmdb-more">查看更多（${shown.length} / ${list.length}）</button></div>`
    : `<p class="center-note">共 ${list.length} 部</p>`);
}
let tmdbDebounce = null;
function bindTmdb(s) {
  const input = document.getElementById('tmdb-input');
  if (!input) return;
  input.focus();
  input.addEventListener('input', () => {
    s.query = input.value; clearTimeout(tmdbDebounce);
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
  else if (state.sheet?.type === 'tmdb') renderSheet();
}
function parsePrecise(q) {
  let title = q, year = null, type = null;
  const tm = q.match(/《([^》]+)》/); if (tm) title = tm[1];
  const ym = q.match(/[（(](\d{4})[）)]/); if (ym) year = Number(ym[1]);
  if (/[（(]电影[）)]/.test(q)) type = 'movie';
  if (/[（(]电视剧[）)]/.test(q)) type = 'tv';
  if (!tm) title = q.replace(/[（(][^）)]*[）)]/g, '').trim() || q;
  return { title, year, type, exact: !!tm };
}
async function searchType(type, q, year, adult) {
  const params = { query: q, include_adult: adult ? 'true' : 'false' };
  if (year) params[type === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = String(year);
  const data = await tmdbFetch(`/search/${type}`, params);
  return (data.results || []).map((r) => mapTmdbItem(r, type));
}
async function runTmdbSearch(q) {
  const s = state.sheet;
  if (!s || s.type !== 'tmdb' || !q) return;
  s.loading = true; s.error = ''; s.query = q; s.shown = 8;
  refreshTmdbResults();
  try {
    const { title, year, type, exact } = parsePrecise(q);
    let movies = [], tvs = [];
    if (type !== 'tv') movies = await searchType('movie', title, year, false);
    if (type !== 'movie') tvs = await searchType('tv', title, year, false);
    if (!movies.length && !tvs.length) { // adult-flagged titles need include_adult
      if (type !== 'tv') movies = await searchType('movie', title, year, true);
      if (type !== 'movie') tvs = await searchType('tv', title, year, true);
    }
    if (exact) {
      const eq = (r) => r.title === title;
      if (movies.some(eq) || tvs.some(eq)) { movies = movies.filter(eq); tvs = tvs.filter(eq); }
    }
    let list = [];
    for (let i = 0; i < Math.max(movies.length, tvs.length); i++) {
      if (movies[i]) list.push(movies[i]);
      if (tvs[i]) list.push(tvs[i]);
    }
    if (!list.length) list = await directorSearch(title, type);
    s.results = list;
  } catch (err) {
    s.error = err.message === 'BAD_KEY' ? 'BAD_KEY' : '网络错误';
    s.results = null;
  }
  s.loading = false;
  refreshTmdbResults();
}
async function directorSearch(name, type) {
  try {
    const data = await tmdbFetch('/search/person', { query: name });
    const person = (data.results || [])[0];
    if (!person) return [];
    const credits = await tmdbFetch(`/person/${person.id}/combined_credits`);
    return (credits.crew || [])
      .filter((c) => c.job === 'Director' && (c.media_type === 'movie' || c.media_type === 'tv'))
      .filter((c) => !type || c.media_type === type)
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .map((c) => mapTmdbItem(c, c.media_type));
  } catch { return []; }
}
async function tmdbDetailRaw(tmdbId, mediaType) {
  return tmdbFetch(`/${mediaType}/${tmdbId}`);
}
function detailToTitle(d, mediaType) {
  const isMovie = mediaType === 'movie';
  const genreNames = (d.genres || []).map((g) => g.name);
  const isAnime = !isMovie && (d.genres || []).some((g) => g.id === 16) && (d.origin_country || []).includes('JP');
  const isVariety = !isMovie && (d.genres || []).some((g) => [10764, 10767].includes(g.id));
  return {
    title: d.title || d.name || '未命名',
    kind: isMovie ? 'movie' : (isAnime ? 'anime' : (isVariety ? 'variety' : 'tv')),
    year: Number((d.release_date || d.first_air_date || '').slice(0, 4)) || null,
    genre: genreNames.slice(0, 3).join(' · '),
    overview: d.overview || '',
    posterUrl: d.poster_path ? `${TMDB_IMG}w780${d.poster_path}` : null,
    backdropUrl: d.backdrop_path ? `${TMDB_IMG}w780${d.backdrop_path}` : null,
    tmdbId: d.id, tmdbType: mediaType,
    tmdbRating: d.vote_average || null,
    totalEpisodes: isMovie ? null : (d.number_of_episodes || null),
    runtimeMinutes: isMovie ? (d.runtime || null) : ((d.episode_run_time && d.episode_run_time[0]) || null),
    stills: d.backdrop_path ? [d.backdrop_path] : null,
  };
}
async function tmdbDetail(tmdbId, mediaType) {
  return detailToTitle(await tmdbDetailRaw(tmdbId, mediaType), mediaType);
}
async function addFromTmdb(tmdbId, mediaType, status) {
  toast('正在添加…');
  try {
    const raw = await tmdbDetailRaw(tmdbId, mediaType);
    const seasons = (raw.seasons || []).filter((x) => x.season_number > 0);
    if (mediaType === 'tv' && seasons.length > 1) {
      openSheet({ type: 'season', raw, status, back: state.sheet });
      return;
    }
    finishAdd(detailToTitle(raw, mediaType), status);
  } catch { toast('添加失败，检查网络或 Key 再试试。'); }
}
function finishAdd(detail, status) {
  const t = normalizeTitle({ ...detail, status });
  if (status === 'done') {
    t.finishedAt = todayISO();
    if (t.totalEpisodes) t.currentEpisode = t.totalEpisodes;
  }
  upsertTitle(t);
  toast(`已标记《${t.title}》为${STATUS_LABEL[status]}`);
  const back = state.sheet?.back || state.sheet;
  render();
  if (back && ['tmdb', 'discover', 'tmdbDetail'].includes(back.type)) openSheet(back);
  else state.sheet = null, render();
}
function seasonSheet(s) {
  const raw = s.raw;
  const seasons = (raw.seasons || []).filter((x) => x.season_number > 0);
  return sheetShell(raw.name || '选季', `标记为${STATUS_LABEL[s.status]} · 选一季`, `
    <div class="season-list">${seasons.map((x) => {
      const marked = state.titles.find((t) => t.tmdbId === raw.id && t.seasonNumber === x.season_number);
      return `<button class="season-row" data-act="season-pick" data-v="${x.season_number}">
        <span class="rp">${x.poster_path ? `<img src="${TMDB_IMG}w185${esc(x.poster_path)}" alt="" loading="lazy">` : ''}</span>
        <span class="season-info"><b>第 ${x.season_number} 季</b>
        <span>${[x.air_date?.slice(0, 4), x.episode_count ? `${x.episode_count} 集` : ''].filter(Boolean).join(' · ')}</span></span>
        ${marked ? `<span class="mini done">已标记 · ${STATUS_LABEL[marked.status]}</span>` : ''}
      </button>`; }).join('')}</div>`, true);
}
function bindSeason() {}
async function pickSeason(n) {
  const s = state.sheet, raw = s.raw;
  const season = (raw.seasons || []).find((x) => x.season_number === n);
  const base = detailToTitle(raw, 'tv');
  let overview = season?.overview || base.overview;
  try {
    const sd = await tmdbFetch(`/tv/${raw.id}/season/${n}`);
    if (sd.overview) overview = sd.overview;
  } catch {}
  finishAdd({
    ...base,
    title: `${base.title} 第${n}季`,
    year: Number((season?.air_date || '').slice(0, 4)) || base.year,
    posterUrl: season?.poster_path ? `${TMDB_IMG}w780${season.poster_path}` : base.posterUrl,
    totalEpisodes: season?.episode_count || base.totalEpisodes,
    overview, seasonNumber: n, stills: null,
  }, s.status);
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
    render(); openSheet({ type: 'detail', id: t.id });
  } catch { toast('匹配失败，检查网络或 Key 再试试。'); }
}

/* ----- TMDB item detail (from home / trending / discover) ----- */
async function openTmdbDetail(tmdbId, mediaType) {
  const existing = state.titles.find((t) => t.tmdbId === tmdbId && t.tmdbType === mediaType && !t.seasonNumber);
  if (existing) return openSheet({ type: 'detail', id: existing.id });
  openSheet({ type: 'tmdbDetail', tmdbId, mediaType, raw: null, loading: true, back: state.sheet });
  try {
    const raw = await tmdbDetailRaw(tmdbId, mediaType);
    if (state.sheet?.type === 'tmdbDetail') { state.sheet.raw = raw; state.sheet.loading = false; renderSheet(); }
  } catch {
    if (state.sheet?.type === 'tmdbDetail') { state.sheet.loading = false; state.sheet.error = '加载失败，检查网络或 Key。'; renderSheet(); }
  }
}
function tmdbDetailSheet(s) {
  if (s.loading) return sheetShell('详情', '', '<div class="spinner"></div>', true);
  if (!s.raw) return sheetShell('详情', '', `<p class="center-note">${esc(s.error || '加载失败')}</p>`, true);
  const d = detailToTitle(s.raw, s.mediaType);
  const marked = state.titles.filter((t) => t.tmdbId === s.tmdbId && t.tmdbType === s.mediaType);
  return sheetShell(d.title, '', `
    ${d.backdropUrl ? `<img class="detail-backdrop" src="${esc(d.backdropUrl)}" alt="">` : ''}
    <div class="meta" style="color:var(--dim);font-size:13px;margin-bottom:12px">${[d.year, KIND_LABEL[d.kind], d.genre, d.tmdbRating ? `TMDB ${d.tmdbRating.toFixed(1)}` : ''].filter(Boolean).join(' · ')}</div>
    ${d.overview ? `<p class="overview">${esc(d.overview)}</p>` : ''}
    ${marked.length ? `<p class="hint">已在片单：${marked.map((t) => `${esc(t.title)} · ${STATUS_LABEL[t.status]}`).join('；')}</p>` : ''}
    <div class="seg">${['want', 'watching', 'done'].map((k) =>
      `<button data-act="tmdb-add" data-tmdb="${s.tmdbId}" data-type="${s.mediaType}" data-v="${k}">${STATUS_LABEL[k]}</button>`).join('')}</div>`, true);
}
function bindTmdbDetail() {}

/* ----- 发现 discover ----- */
const DISCOVER_GENRES = {
  movie: [[28, '动作'], [12, '冒险'], [16, '动画'], [35, '喜剧'], [80, '犯罪'], [99, '纪录'], [18, '剧情'], [10751, '家庭'], [14, '奇幻'], [36, '历史'], [27, '恐怖'], [10402, '音乐'], [9648, '悬疑'], [10749, '爱情'], [878, '科幻'], [53, '惊悚'], [10752, '战争'], [37, '西部']],
  tv: [[10759, '动作冒险'], [16, '动画'], [35, '喜剧'], [80, '犯罪'], [99, '纪录'], [18, '剧情'], [10751, '家庭'], [10762, '儿童'], [9648, '悬疑'], [10765, '科幻奇幻'], [10766, '肥皂剧'], [10767, '脱口秀'], [10768, '战争政治'], [37, '西部']],
};
function openDiscover() {
  openSheet({ type: 'discover', mediaType: 'movie', genre: null, erotic: false, year: '', rating: 0, cert: '', sort: 'popularity.desc', results: null, page: 1, totalPages: 1, loading: false });
  runDiscover(true);
}
function discoverSheet(s) {
  if (!state.settings.tmdbKey.trim()) {
    return sheetShell('发现', '', `<div class="notice warn">还没有填 TMDB API Key，填好就能按题材、年份、评分找片了。</div>
      <div class="sheet-actions"><button class="btn" data-act="settings">去设置里填 Key</button></div>`, true);
  }
  const chip = (act, v, label, active) => `<button class="chip ${active ? 'active' : ''}" data-act="${act}" data-v="${v}">${label}</button>`;
  return sheetShell('发现', '', `
    <div class="chip-row">${chip('disc-type', 'movie', '电影', s.mediaType === 'movie')}${chip('disc-type', 'tv', '电视剧', s.mediaType === 'tv')}</div>
    <div class="section-label"><b>—</b> 题材</div>
    <div class="chip-row">${chip('disc-genre', '', '全部', !s.genre && !s.erotic)}
      ${DISCOVER_GENRES[s.mediaType].map(([id, l]) => chip('disc-genre', id, l, s.genre === id)).join('')}
      ${chip('disc-erotic', '1', '情色', s.erotic)}</div>
    <div class="grid2">
      <div class="field"><label>年份</label><input id="disc-year" type="number" min="1900" max="2100" value="${esc(s.year)}" placeholder="不限"></div>
      <div class="field"><label>排序</label><select id="disc-sort">
        ${[['popularity.desc', '热门'], ['vote_average.desc', '评分最高'], ['primary_release_date.desc', '最新上映'], ['first_air_date.desc', '最新开播']]
          .filter(([v]) => s.mediaType === 'movie' ? v !== 'first_air_date.desc' : v !== 'primary_release_date.desc')
          .map(([v, l]) => `<option value="${v}" ${s.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select></div>
    </div>
    <div class="section-label"><b>—</b> TMDB 评分</div>
    <div class="chip-row">${[0, 6, 7, 8, 9].map((n) => chip('disc-rating', n, n ? `${n} 分以上` : '不限', s.rating === n)).join('')}</div>
    ${s.mediaType === 'movie' ? `<div class="section-label"><b>—</b> 分级</div>
    <div class="chip-row">${[['', '不限分级'], ['NR', 'NR'], ['G', 'G'], ['PG', 'PG'], ['PG-13', 'PG-13'], ['R', 'R'], ['NC-17', 'NC-17']]
      .map(([v, l]) => chip('disc-cert', v, l, s.cert === v)).join('')}</div>` : ''}
    <div id="disc-results">${discoverResultsHTML(s)}</div>`, true);
}
function discoverResultsHTML(s) {
  if (s.loading && !s.results) return '<div class="spinner"></div>';
  if (s.error) return `<p class="center-note">${esc(s.error)}</p>`;
  if (!s.results?.length) return '<p class="center-note">没有符合的，换个组合试试。</p>';
  return `<div class="disc-grid">${s.results.map((r) => {
    const marked = state.titles.find((t) => t.tmdbId === r.tmdbId && t.tmdbType === r.mediaType);
    return `<button class="trend-card" data-act="tmdb-detail" data-tmdb="${r.tmdbId}" data-type="${r.mediaType}">
      <div class="poster">${r.posterPath ? `<img src="${TMDB_IMG}w342${esc(r.posterPath)}" alt="" loading="lazy">` : `<div class="cover"><span class="t serif">${esc(r.title)}</span></div>`}
      ${marked ? `<span class="badge">${STATUS_LABEL[marked.status]}</span>` : ''}</div>
      <h3>${esc(r.title)}</h3><div class="meta">${[r.year, r.voteAverage ? `★ ${r.voteAverage.toFixed(1)}` : ''].filter(Boolean).join(' · ')}</div>
    </button>`; }).join('')}</div>
  ${s.page < s.totalPages ? `<div class="more-row"><button class="btn secondary" data-act="disc-more" ${s.loading ? 'disabled' : ''}>${s.loading ? '加载中…' : '加载更多'}</button></div>` : ''}`;
}
function bindDiscover(s) {
  const year = document.getElementById('disc-year');
  year?.addEventListener('change', () => { s.year = year.value.trim(); runDiscover(true); });
  const sort = document.getElementById('disc-sort');
  sort?.addEventListener('change', () => { s.sort = sort.value; runDiscover(true); });
}
async function eroticKeywordId() {
  let id = cacheGet('kw-erotic', 36e5 * 24 * 30);
  if (id) return id;
  const data = await tmdbFetch('/search/keyword', { query: 'erotic' });
  id = (data.results || []).find((k) => k.name === 'erotic')?.id || (data.results || [])[0]?.id || null;
  if (id) cacheSet('kw-erotic', id);
  return id;
}
async function runDiscover(reset) {
  const s = state.sheet;
  if (!s || s.type !== 'discover' || !state.settings.tmdbKey.trim()) return;
  if (reset) { s.page = 1; s.results = null; }
  s.loading = true; s.error = '';
  const slot = document.getElementById('disc-results');
  if (slot) slot.innerHTML = discoverResultsHTML(s);
  try {
    const params = { sort_by: s.sort, page: String(s.page), include_adult: s.erotic ? 'true' : 'false', 'vote_count.gte': s.sort === 'vote_average.desc' ? '200' : '0' };
    if (s.genre) params.with_genres = String(s.genre);
    if (s.erotic) { const kw = await eroticKeywordId(); if (kw) params.with_keywords = String(kw); }
    if (s.year) params[s.mediaType === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = s.year;
    if (s.rating) params['vote_average.gte'] = String(s.rating);
    if (s.mediaType === 'movie' && s.cert) { params.certification_country = 'US'; params.certification = s.cert; }
    const data = await tmdbFetch(`/discover/${s.mediaType}`, params);
    const items = (data.results || []).map((r) => mapTmdbItem(r, s.mediaType));
    s.results = reset ? items : [...(s.results || []), ...items];
    s.totalPages = data.total_pages || 1;
  } catch (err) {
    s.error = err.message === 'BAD_KEY' ? 'TMDB Key 不对，检查一下设置。' : '加载失败，检查网络再试试。';
  }
  s.loading = false;
  if (state.sheet === s) renderSheet();
}

/* ----- awards (Wikidata) ----- */
async function fetchAwards(t) {
  try {
    const type = t.tmdbType || (t.kind === 'movie' ? 'movie' : 'tv');
    const ext = await tmdbFetch(`/${type}/${t.tmdbId}/external_ids`);
    if (!ext.imdb_id) { t.awards = { wins: [], noms: [] }; upsertTitle(t); return; }
    const q = `SELECT ?awardLabel ?year ?kind WHERE {
      ?item wdt:P345 "${ext.imdb_id}".
      { ?item p:P166 ?st. ?st ps:P166 ?award. BIND("win" AS ?kind)
        OPTIONAL { ?st pq:P585 ?date. BIND(YEAR(?date) AS ?year) } }
      UNION
      { ?item p:P1411 ?st. ?st ps:P1411 ?award. BIND("nom" AS ?kind)
        OPTIONAL { ?st pq:P585 ?date. BIND(YEAR(?date) AS ?year) } }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "zh,en". } }`;
    const res = await fetch('https://query.wikidata.org/sparql?format=json&origin=*&query=' + encodeURIComponent(q));
    const data = await res.json();
    const rows = (data.results?.bindings || []).map((b) => ({
      name: b.awardLabel?.value || '', year: b.year?.value || '', kind: b.kind?.value,
    })).filter((r) => r.name && !/^Q\d+$/.test(r.name));
    const dedupe = (arr) => [...new Map(arr.map((r) => [r.name + r.year, r])).values()]
      .sort((a, b) => String(b.year).localeCompare(String(a.year)));
    t.awards = { wins: dedupe(rows.filter((r) => r.kind === 'win')), noms: dedupe(rows.filter((r) => r.kind === 'nom')) };
  } catch { t.awards = { wins: [], noms: [] }; }
  upsertTitle(t);
}
function awardsHTML(t) {
  const a = t.awards;
  if (!a || (!a.wins.length && !a.noms.length)) return '';
  return `<div class="awards"><div class="awards-head">✦ AWARDS · 获奖 ${a.wins.length} · 提名 ${a.noms.length}</div>
    ${a.wins.map((r) => `<div class="award-row"><span class="gold">✦</span>${esc(r.name)}${r.year ? `<span class="meta"> ${esc(r.year)}</span>` : ''}</div>`).join('')}
    ${a.noms.length ? `<details><summary>提名 ${a.noms.length} 项</summary>
      ${a.noms.map((r) => `<div class="award-row nom">${esc(r.name)}${r.year ? `<span class="meta"> ${esc(r.year)}</span>` : ''}</div>`).join('')}</details>` : ''}
  </div>`;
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

/* ----- settings ----- */
function settingsSheet() {
  const hasKey = !!state.settings.tmdbKey.trim();
  return sheetShell('设置', '数据只存在你的浏览器本地', `
    <div class="section-label" style="margin-top:0"><b>—</b> TMDB API Key</div>
    <p class="hint">搜海报、剧照、简介、每日推荐和热门需要你自己的 TMDB Key（免费，个人使用）。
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
      <button class="btn danger" data-act="clear-all">清空全部数据</button>
    </div>
    <p class="hint" style="margin-top:18px">Reel Diary 独立版 · 数据来源 TMDB（This product uses the TMDB API but is not endorsed or certified by TMDB）。</p>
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
    state.daily = null; state.trending = null;
    setTimeout(() => { state.refreshing = false; render(); toast('已刷新'); }, 500);
    return;
  }
  if (act === 'backtop') return window.scrollTo({ top: 0, behavior: 'smooth' });
  if (act === 'tab') { state.tab = el.dataset.v; state.wallLimit = 60; return render(); }
  if (act === 'discover-open') return openDiscover();
  if (act === 'daily-dot') { state.dailyIdx = Number(el.dataset.v); return render(); }
  if (act === 'trend-window') { state.trendWindow = el.dataset.v; state.trending = null; render(); return loadTrending(); }
  if (act === 'trend-scroll') { document.getElementById('trend-row')?.scrollBy({ left: Number(el.dataset.v) * 640, behavior: 'smooth' }); return; }
  if (act === 'tmdb-detail') return openTmdbDetail(Number(el.dataset.tmdb), el.dataset.type);
  if (act === 'tmdb-filter') { state.sheet.filter = el.dataset.v; state.sheet.shown = 8; return renderSheet(); }
  if (act === 'tmdb-more') { state.sheet.shown += 8; return refreshTmdbResults(); }
  if (act === 'season-pick') return pickSeason(Number(el.dataset.v));
  if (act === 'watch-nav') { const n = state.titles.filter((t) => t.status === 'watching').length; state.watchIdx = (state.watchIdx + Number(el.dataset.v) + n) % n; return render(); }
  if (act === 'watch-dot') { state.watchIdx = Number(el.dataset.v); return render(); }
  if (act === 'start-watch') { const t = byId(id); if (t) { t.status = 'watching'; upsertTitle(t); state.tab = 'watching'; state.kind = 'all'; toast(`开始看《${t.title}》`); } return render(); }
  if (act === 'wall-more') { state.wallLimit += 60; return render(); }
  if (act === 'disc-type') { Object.assign(state.sheet, { mediaType: el.dataset.v, genre: null, erotic: false, cert: '' }); renderSheet(); return runDiscover(true); }
  if (act === 'disc-genre') { state.sheet.genre = el.dataset.v ? Number(el.dataset.v) : null; state.sheet.erotic = false; renderSheet(); return runDiscover(true); }
  if (act === 'disc-erotic') { state.sheet.erotic = !state.sheet.erotic; if (state.sheet.erotic) state.sheet.genre = null; renderSheet(); return runDiscover(true); }
  if (act === 'disc-rating') { state.sheet.rating = Number(el.dataset.v); renderSheet(); return runDiscover(true); }
  if (act === 'disc-cert') { state.sheet.cert = el.dataset.v; renderSheet(); return runDiscover(true); }
  if (act === 'disc-more') { state.sheet.page += 1; return runDiscover(false); }
  if (act === 'kind') { state.kind = el.dataset.v; return render(); }
  if (act === 'detail') return openSheet({ type: 'detail', id });
  if (act === 'edit') return openSheet({ type: 'edit', id });
  if (act === 'settings') return openSheet({ type: 'settings' });
  if (act === 'stats-open') { state.statsMonth = null; return openSheet({ type: 'stats' }); }
  if (act === 'tmdb-open') return openTmdb(state.query.trim());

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
      ${t.stills.length > 1 ? '<button class="nav prev" aria-label="上一张">‹</button><button class="nav next" aria-label="下一张">›</button>' : ''}
      <button class="banner-use">用作横幅</button>`;
    root.querySelector('.banner-use').onclick = () => {
      t.bannerUrl = TMDB_IMG + 'w1280' + t.stills[i]; upsertTitle(t);
      toast('已设为横幅'); root.remove(); render();
      if (state.sheet) openSheet(state.sheet);
    };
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
