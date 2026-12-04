/* ============================================================
   app.js — 畫面與互動

   分工：store.js 管資料、parser.js 管解析，這一支只管「畫出來」和「按下去要做什麼」。
   ============================================================ */

const $ = sel => document.querySelector(sel);
const TYPE_ICONS = { food: '🍽', cafe: '☕', snack: '🍰', sight: '📍', shop: '🛍', hotel: '🏠', transit: '🚉' };
const TYPE_NAMES = { food: '餐廳', cafe: '咖啡 / 飲料', snack: '點心 / 甜點', sight: '景點', shop: '購物', hotel: '住宿', transit: '交通' };
/** 時間欄只吃 HH:MM（9:30 要補成 09:30），其他寫法一律回傳空字串 */
function clockValue(t) {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return '';
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return '';
  return String(h).padStart(2, '0') + ':' + m[2];
}

/* 不是每一筆都知道幾點，這些是常用的替代說法 */
const TIME_QUICK = ['待定', '上午', '中午', '下午', '傍晚', '晚上'];
const TRIP_EMOJIS = ['✈️', '🏮', '🗼', '🏝', '⛰', '🍜', '🎡', '🚅', '🌸', '🏖', '🗿', '🏛', '🚗', '🎪', '🍁', '❄️'];
const TRIP_COLORS = ['#C05020', '#D48A17', '#1D9E75', '#2E7D82', '#3A5F8F', '#6B5490', '#B5647A', '#6E6A60'];
// 版本號：跟 sw.js 的 CACHE_NAME 一起改，設定頁看得到，方便確認手機有沒有更新到
const APP_VERSION = 'v30';

/** 把使用者輸入的字變成安全的 HTML（避免店名裡的 < > 把版面弄壞） */
const esc = s => String(s == null ? '' : s)
  .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- 地址 ----------
   搜尋詞是「地址＋店名」，但排順序時真正要看的只有地址。
   這裡把地址挑出來，而且把這趟旅程的縣市拿掉 —— 整天都在台南，
   每一列都印「台南市」只是佔位置，留「中西區永福路二段35巷6號」才看得出遠近。 */
function shortAddress(stop) {
  const trip = currentTrip();
  return cleanAddress(`${stop.mapQuery || ''}
${stop.note || ''}`, trip ? guessCity(trip.name) : '');
}

/* ---------- 行程照片 ----------
   照片本身存在 photos.js（IndexedDB ＋ 雲端），這裡只負責把它畫出來。
   先畫出空的框，再一張一張補上內容 —— 讀檔是非同步的，
   不先畫框的話畫面會先跳一下再長出來。 */
/* 行程表上只放一個徽章，不直接貼縮圖 ——
   一天十幾筆，每筆都塞圖會把時間軸拉得又長又難掃。點徽章才看圖。 */
function photoBadge(stop) {
  const ids = Array.isArray(stop.photos) ? stop.photos : [];
  if (!ids.length) return '';
  return `<button type="button" class="pill pill-photo" data-gallery="${esc(stop.id)}"
            aria-label="看 ${ids.length} 張照片">📷 ${ids.length}</button>`;
}

/** 把畫面上所有空的照片框填上內容 */
function hydratePhotos(root) {
  (root || document).querySelectorAll('img[data-photo]:not([src])').forEach(async img => {
    const data = await photoLoad(img.getAttribute('data-photo'));
    if (data) img.src = data;
    else img.classList.add('shot-missing');     // 雲端也沒有（別台還沒上傳完）
  });
}

/* ---------- 分享連結 ----------
   只放行 http / https。不檢查的話，貼上 javascript: 開頭的網址會變成可執行的程式碼。 */
function safeUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

/** 依網址判斷要顯示什麼標籤，一眼看得出是哪個平台 */
function linkLabel(u) {
  const s = safeUrl(u);
  if (!s) return '';
  try {
    const host = new URL(s).hostname.replace(/^www\./, '');
    if (/inline|eztable|tablecheck|opentable|funnow|ocard/.test(host)) return '訂位';
    if (host.includes('accupass') || host.includes('kktix')) return '報名';
    if (host.includes('instagram')) return 'Instagram';
    if (host.includes('threads')) return 'Threads';
    if (host.includes('facebook') || host === 'fb.com') return 'Facebook';
    if (host.includes('goo.gl') || host.includes('google')) return 'Google 地圖';
    if (host.includes('youtube') || host.includes('youtu.be')) return 'YouTube';
    return host;
  } catch (e) { return '連結'; }
}

/* ---------- 備註斷行 ----------
   備註是用全形直線「｜」串起來的（營業時間｜備註｜電話｜IG）。
   擠成一整段很難讀，所以顯示時拆成一行一項 —— 就像排版時把
   一段長文改成條列，資訊量沒變但眼睛找得到東西。      */
function noteLines(note) {
  return String(note || '').split('｜').map(t => t.trim()).filter(Boolean)
    .map(t => `<span>${linkify(t)}</span>`).join('');
}

/* 備註存檔時是用全形直線「｜」串成一行，但編輯時一行一項好讀得多。
   進出各轉一次，存進去的格式不變，匯出的備份也相容。 */
function noteToLines(note) {
  return String(note || '').split('｜').map(t => t.trim()).filter(Boolean).join('\n');
}
function linesToNote(text) {
  return String(text || '').split('\n').map(t => t.trim()).filter(Boolean).join('｜');
}

/* 備註裡常常夾著網址（預購表單、點餐連結）。
   先跳脫成安全的 HTML，再把網址換成可以點的連結 ——
   順序不能反過來，不然會把使用者打的字當成標籤解析。 */
const RE_NOTE_URL = /(https?:\/\/[^\s，,、；;）)｜|]+|(?:www\.|forms\.gle\/|lin\.ee\/|reurl\.cc\/)[^\s，,、；;）)｜|]+)/g;
function linkify(text) {
  return esc(text).replace(RE_NOTE_URL, m => {
    const tail = (m.match(/[.。,，、;；)）]+$/) || [''])[0];   // 句尾標點不算網址的一部分
    const url = m.slice(0, m.length - tail.length);
    const href = /^https?:\/\//i.test(url) ? url : 'https://' + url;
    return `<a href="${href}" target="_blank" rel="noopener">${url}</a>${tail}`;
  });
}

/* 目前畫面的狀態（跟資料無關，重整就歸零） */
const view = {
  screen: 'trips',     // trips | plan | add
  tripId: null,
  dayId: null,
  chat: [],            // 新增分頁的對話訊息
  pending: null,       // 等待確認的解析結果
  shots: [],           // 暫存的截圖網址（重整就消失，不會存進硬碟）
  sortMode: false,     // 排序模式：整列變成可以拖的大方塊
  guideOS: null,       // 取字步驟目前顯示哪個系統
  lookupIndex: null,   // 按了「查店名」的是確認卡上第幾筆，回來時要幫它開編輯視窗
  lookupAt: 0,         // 按下的時間，用來分辨「真的離開又回來」
  // 搜尋 / 口袋清單頁的狀態
  find: { mode: 'pocket', q: '', region: '全部', includeActive: false },
  flashStop: null      // 從搜尋跳過去時，要閃一下提示你是哪一筆
};

/* ---------- 小提示 ---------- */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/**
 * 會把東西從畫面上收走的動作（打勾、排進旅程），
 * 用這個提示：旁邊附一顆「復原」，點了就還原。
 * 停留久一點（6 秒），手滑了才來得及反應。
 */
function toastUndo(msg, onUndo) {
  const el = $('#toast');
  el.className = 'toast show has-undo';
  el.textContent = '';
  el.append(msg + ' ');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-undo';
  btn.textContent = '復原';
  btn.onclick = () => {
    clearTimeout(toastTimer);
    el.className = 'toast';
    onUndo();
  };
  el.appendChild(btn);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 6000);
}

/* ============================================================
   一、旅程列表
   ============================================================ */
function renderTrips() {
  const box = $('#tripList');
  const trips = visibleTrips();   // 口袋收藏不是一趟旅程，不列在這裡

  const cards = trips.map(trip => {
    const stopCount = trip.days.reduce((sum, d) => sum + d.stops.length, 0);
    const bookedCount = trip.days.reduce((sum, d) => sum + d.stops.filter(s => s.booked).length, 0);
    const c = trip.color || '#C05020';
    return `
      <div class="trip-card" style="--c:${c}; --c-ink:${inkOn(c)}">
        <div class="trip-cover" data-open="${trip.id}" role="button" tabindex="0"
             style="--c:${c}; --c-ink:${inkOn(c)}">${esc(trip.emoji || '✈️')}</div>
        <div class="trip-info" data-open="${trip.id}" role="button" tabindex="0">
          <div class="name">${esc(trip.name)}</div>
          <div class="when">${esc(formatDateLabel(trip.dateStart))} – ${esc(formatDateLabel(trip.dateEnd))}</div>
          <div class="stat">
            <span>${trip.days.length} 天</span>
            <span>${stopCount} 個行程</span>
            ${bookedCount ? `<span style="color:var(--ok)">已訂位 ${bookedCount}</span>` : ''}
          </div>
        </div>
        <button class="trip-edit" data-edit="${trip.id}" aria-label="編輯 ${esc(trip.name)}">✎</button>
      </div>`;
  }).join('');

  // 有旅程結束了還沒盤點 → 最上面放一條提示
  const pending = trips.filter(needsWrap);
  const banner = pending.length ? `
    <div class="hint-bar wrap-bar">
      <span>「${esc(pending[0].name)}」已經結束了 —— 來盤點哪些去成了${
        pending.length > 1 ? `（還有 ${pending.length - 1} 趟）` : ''}。</span>
      <button data-wrap="${pending[0].id}">開始盤點</button>
    </div>` : '';

  box.innerHTML = banner + (trips.length ? cards : `
    <div class="empty">
      還沒有任何旅程。<br>
      按下面的 <strong>＋ 新增一趟旅程</strong> 開始規劃吧。
    </div>`) +
    `<button class="add-trip" id="btnNewTrip">＋ 新增一趟旅程</button>`;
}

/* ============================================================
   二、行程頁
   ============================================================ */
function currentTrip() { return getTrip(view.tripId); }

function currentDay() {
  const trip = currentTrip();
  if (!trip) return null;
  return getDay(trip, view.dayId) || trip.days[0] || null;
}

function renderPlan() {
  const trip = currentTrip();
  if (!trip) { go('trips'); return; }
  const day = currentDay();
  if (day) view.dayId = day.id;

  // 天數 tabs（動態產生，不再寫死）
  $('#dayTabs').innerHTML = trip.days.map((d, i) => {
    const c = dayColor(trip.color, i);
    const on = d.id === view.dayId;
    return `<button class="daytab" role="tab" aria-selected="${on}" data-day="${d.id}"
              style="--c:${c}; --c-ink:${inkOn(c)}">Day ${i + 1}</button>`;
  }).join('');

  if (!day) { $('#dayView').innerHTML = ''; return; }

  const idx = trip.days.indexOf(day);
  const c = dayColor(trip.color, idx);
  const segs = routeSegments(day);

  // 舊資料裡「11:40台中出發 12:17到台南」這種，一鍵拆成出發＋抵達兩筆
  const splittable = splittableStops(day);

  const sorting = view.sortMode;
  const stopsHtml = day.stops.length
    ? day.stops.map(stop => renderStop(stop, c)).join('')
    : `<li class="empty">這天還沒有安排。<br>到下面的 <strong>＋ 新增</strong> 分頁貼一段文字，<br>或按「手動新增一筆」。</li>`;

  $('#dayView').innerHTML = `
    <div class="day-head" style="--c:${c}; --c-ink:${inkOn(c)}">
      <span class="day-badge">Day ${idx + 1}</span>
      <span class="day-title">${esc(day.title || '（尚未命名）')}</span>
      <span class="day-date">${esc(formatDateLabel(day.date))}</span>
      ${segs.length === 1 ? `<button class="day-route" data-route="0">🗺 看今日路線</button>` : ''}
      ${segs.length > 1 ? segs.map((sg, i) =>
          `<button class="day-route" data-route="${i}">🗺 路線 ${i + 1}／${segs.length}</button>`).join('') : ''}
    </div>
    ${splittable.length ? `
      <div class="hint-bar">
        <span>有 ${splittable.length} 筆交通寫成一整句，可以拆成「出發」「抵達」兩筆，時間軸才排得對。</span>
        <button id="btnSplitTransit">✂ 拆開</button>
      </div>` : ''}
    ${sorting ? `
      <div class="hint-bar sort-bar">
        <span>整列按住就能拖。放開後順序立刻存檔。</span>
        <button id="btnSortDone">完成</button>
      </div>` : ''}
    <ul class="stops ${sorting ? 'sorting' : ''}" id="stopList">${stopsHtml}</ul>
    <div class="day-foot">
      <button class="ghost-btn" id="btnAddStop">＋ 手動新增一筆</button>
      <button class="ghost-btn" id="btnWrap">✓ 盤點這趟</button>
      <button class="ghost-btn" id="btnSortMode">⠿ 調整順序</button>
      <button class="ghost-btn" id="btnSortTime">⇅ 依時間排序</button>
      <button class="ghost-btn" id="btnEditDay">✎ 這天的標題</button>
      <button class="ghost-btn" id="btnAddDay">＋ 加一天</button>
      ${trip.days.length > 1 ? `<button class="ghost-btn danger" id="btnDelDay">刪除這天</button>` : ''}
    </div>`;

  initDrag($('#stopList'), day.id);
}

/** 這一筆的 Google 地圖網址（行程頁和口袋清單共用） */
function stopMapUrl(stop) {
  return stop.mapQuery
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stop.mapQuery)}`
    : '';
}

/* 備註裡常常寫著「訂位｜02-2732-5578」，抓出來就能直接撥。
   電話的樣子沿用 parser.js 的 RE_PHONE，兩邊認的格式才會一致。 */
function stopPhone(stop) {
  const m = String(stop.note || '').match(RE_PHONE);
  return m ? m[0] : '';
}

function renderStop(stop, color) {
  const addr = shortAddress(stop);
  const mapUrl = stopMapUrl(stop);
  return `
    <li class="stop ${stop.alt ? 'alt-stop' : ''} ${stop.done ? 'stop-done' : ''}" data-stop="${stop.id}" style="--c:${color}">
      <div class="stop-grip" title="按住拖曳可以調整順序">⠿</div>
      <button class="stop-check" data-done="${stop.id}" role="checkbox"
              aria-checked="${!!stop.done}" title="${stop.done ? '取消完成' : '標記為已完成'}"
              aria-label="${stop.done ? '取消完成' : '標記為已完成'} ${esc(stop.name)}">✓</button>
      <div class="stop-time ${timeMinutes(stop.time) === null ? 'tbd' : ''}">${esc(stop.time || '')}</div>
      <div class="stop-body">
        <div class="stop-name">
          <span>${TYPE_ICONS[stop.type] || '📍'}</span>
          <span class="txt">${esc(stop.name)}</span>
          ${photoBadge(stop)}
          ${stop.booked ? '<span class="pill pill-booked">已訂位 ✅</span>' : ''}
          ${stop.alt ? '<span class="pill pill-alt">備案</span>' : ''}
        </div>
        ${addr ? `<div class="stop-addr">📍 ${esc(addr)}</div>` : ''}
        ${stop.note ? `<div class="stop-note">${noteLines(stop.note)}</div>` : ''}
        <div class="stop-links">
          ${mapUrl ? `<a class="map-link" href="${mapUrl}" target="_blank" rel="noopener">🗺 Google Maps</a>` : ''}
          ${safeUrl(stop.link) ? `<a class="map-link" href="${esc(safeUrl(stop.link))}" target="_blank" rel="noopener">🔗 ${esc(linkLabel(stop.link))}</a>` : ''}
        </div>
      </div>
      <button class="stop-edit" data-edit-stop="${stop.id}" aria-label="編輯 ${esc(stop.name)}">✎</button>
    </li>`;
}

/* ---------- 今日路線 ----------
   Google 地圖一條路線最多只吃 11 個點（起點＋9 個中途＋終點），
   超過的會被默默丟掉 —— 這就是「路線漏掉很多」的原因。
   所以超過就切成好幾段，段與段共用一個點，接起來才是完整的一條路。

   交通類（高鐵站、火車站）不放進去：那是搭車不是導航，
   而且「台中高鐵站」會把整張地圖拉到兩百公里外。 */
const ROUTE_MAX = 11;

function routePoints(day) {
  return day.stops
    .filter(s => s.mapQuery && !s.alt && s.type !== 'transit')
    .map(s => s.mapQuery);
}

/** 切成好幾段，每段最多 11 個點 */
function routeSegments(day) {
  const pts = routePoints(day);
  if (pts.length < 2) return [];
  const segs = [];
  for (let i = 0; i < pts.length - 1; i += ROUTE_MAX - 1) {
    const seg = pts.slice(i, i + ROUTE_MAX);
    if (seg.length >= 2) segs.push(seg);
  }
  return segs;
}

function buildRouteUrl(points) {
  if (!points || points.length < 2) return '';
  const origin = points[0];
  const destination = points[points.length - 1];
  const waypoints = points.slice(1, -1);
  let url = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`;
  if (waypoints.length) url += `&waypoints=${waypoints.map(encodeURIComponent).join('|')}`;
  url += '&travelmode=driving';
  return url;
}

/* ---------- 拖拉排序 ----------
   用 Pointer Events，滑鼠和觸控走同一套邏輯。
   只有左邊的握把 ⠿ 能拖（握把的 CSS 有 touch-action:none），
   這樣手機上「捲動頁面」和「拖曳排序」不會打架 —— 這是最容易踩的坑。 */
function initDrag(list, dayId) {
  if (!list) return;
  let dragging = null, rows = [], rects = [], startIdx = -1, dropIdx = -1;
  let startY = 0, gapH = 0, scroller = null, autoTimer = null;

  /** 把所有列的位移清掉 */
  const resetRows = () => rows.forEach(r => { r.style.transform = ''; r.classList.remove('shifted'); });

  /** 依照「要插在第 idx 個位置」把其他列推開，空出一個洞 */
  const openGap = idx => {
    rows.forEach((r, i) => {
      if (i === startIdx) return;
      let dy = 0;
      if (i > startIdx && i < idx) dy = -gapH;        // 往上補位
      else if (i < startIdx && i >= idx) dy = gapH;   // 往下讓位
      r.style.transform = dy ? `translateY(${dy}px)` : '';
      r.classList.toggle('shifted', !!dy);
    });
  };

  /** 拖到清單上下緣時自動捲動，不然長清單根本拖不到底 */
  const autoScroll = y => {
    clearInterval(autoTimer);
    if (!scroller) return;
    const box = scroller.getBoundingClientRect();
    const edge = 70;
    const speed = y < box.top + edge ? -12 : (y > box.bottom - edge ? 12 : 0);
    if (!speed) return;
    autoTimer = setInterval(() => { scroller.scrollTop += speed; }, 16);
  };

  list.addEventListener('pointerdown', e => {
    // 平常只有握把能拖；排序模式下整列都能拖（手機上握把太小不好按）
    const handle = view.sortMode
      ? (e.target.closest('a, button') ? null : e.target.closest('.stop'))
      : e.target.closest('.stop-grip');
    if (!handle) return;

    dragging = handle.closest('.stop') || handle;
    rows = Array.from(list.querySelectorAll('.stop'));
    rects = rows.map(r => r.getBoundingClientRect());
    startIdx = rows.indexOf(dragging);
    dropIdx = startIdx;
    startY = e.clientY;
    // 讓出來的空隙＝這張卡的高度（含列與列之間的間距）
    gapH = rects[startIdx].height + (rects[1] && rects[0] ? Math.max(0, rects[1].top - rects[0].bottom) : 0);
    scroller = list.closest('.screen');

    dragging.classList.add('dragging');
    document.body.classList.add('dragging-now');
    handle.setPointerCapture(e.pointerId);
    if (navigator.vibrate) navigator.vibrate(12);   // 手機上「抓起來了」的回饋（iOS 沒有，不影響）
    e.preventDefault();
  });

  list.addEventListener('pointermove', e => {
    if (!dragging) return;
    e.preventDefault();

    // 卡片跟著手指走 —— 這是「有在拖」最直接的感覺
    dragging.style.transform = `translateY(${e.clientY - startY}px) scale(1.03)`;

    // 用卡片目前的中心點，判斷會插在第幾個位置
    const mid = rects[startIdx].top + rects[startIdx].height / 2 + (e.clientY - startY);
    let idx = rows.length;
    for (let i = 0; i < rows.length; i++) {
      if (mid < rects[i].top + rects[i].height / 2) { idx = i; break; }
    }
    if (idx !== dropIdx) {
      dropIdx = idx;
      openGap(idx);
      if (navigator.vibrate) navigator.vibrate(8);   // 每換一格震一下
    }
    autoScroll(e.clientY);
  });

  const finish = () => {
    if (!dragging) return;
    clearInterval(autoTimer);
    dragging.style.transform = '';
    dragging.classList.remove('dragging');
    document.body.classList.remove('dragging-now');
    resetRows();
    // 往下搬的時候，因為自己會先被抽走，目標位置要往前一格
    const to = dropIdx > startIdx ? dropIdx - 1 : dropIdx;
    dragging = null;
    if (to !== startIdx && to >= 0) {
      moveStop(view.tripId, dayId, startIdx, to);
      renderPlan();
      toast('順序已更新');
    }
  };
  list.addEventListener('pointerup', finish);
  list.addEventListener('pointercancel', finish);
}

/* ============================================================
   三、新增分頁（對話式）
   ============================================================ */
const CHIPS = [
  '貼一段 IG 貼文',
  '19:30 火星 Cafe Mars 永和街69號 已訂位',
  '一次貼好幾家（每家之間空一行）'
];

function pushMsg(msg) {
  view.chat.push(msg);
  if (view.chat.length > 60) view.chat = view.chat.slice(-60);
  renderChat();
}

function renderChat() {
  const box = $('#chatList');
  if (!view.chat.length) {
    box.innerHTML = `
      <div class="empty">
        把找到的資料貼進下面的輸入框，會自動拆成一筆一筆的行程。<br><br>
        <strong>可以貼什麼：</strong><br>
        IG 貼文、部落格片段、Google Maps 分享的文字<br>
        店名、地址、營業時間、電話都認得<br><br>
        <strong>有截圖？</strong><br>
        按左邊的 🖼 選一張，會教你怎麼把圖上的字抓下來。
      </div>`;
    return;
  }

  box.innerHTML = view.chat.map(m => {
    if (m.role === 'me') {
      const inner = m.image
        ? `<div class="shot-wrap"><img class="shot" src="${m.image}" alt="你加入的截圖"></div>`
        : `<div class="bubble">${esc(m.text)}</div>`;
      return `<div class="msg me"><div class="col" style="flex:1">${inner}</div></div>`;
    }
    const body = m.guide ? renderGuide() : (m.card ? renderCard(m) : `<div class="bubble">${esc(m.text)}</div>`);
    return `<div class="msg">
        <div class="avatar" style="background:var(--surface-2)">🧭</div>
        <div class="col" style="flex:1">${body}</div>
      </div>`;
  }).join('');
  requestAnimationFrame(() => { $('#scAdd').scrollTop = $('#scAdd').scrollHeight; });
}

/* ---------- 截圖取字 ----------
   這個 App 是純靜態網頁，裡面沒有 AI，沒辦法自己「看懂」圖片。
   但手機的作業系統本身就會認字：iPhone 的「實況文字」、Android 的 Google 鏡頭，
   而且對「網頁裡顯示的圖片」一樣有效。
   所以做法是：把截圖放大顯示在這裡，你在圖上長按取字，再按一下貼上就好。 */

/** 認一下是什麼裝置，好把對應的步驟排在最前面 */
function detectOS() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

const GUIDE_STEPS = {
  ios: [
    '<strong>點一下圖片</strong>放到全螢幕，在文字上<strong>長按</strong>，拖曳選取範圍',
    '選<strong>「拷貝」</strong>，關掉大圖，按下面的<strong>「貼上並解析」</strong>',
    '選不到字的話改用<strong>「照片」App</strong>：打開這張截圖 → 點右下角的<strong>取字圖示</strong>（方框裡三條線）→ 全選 → 拷貝 → 回來按「貼上並解析」'
  ],
  android: [
    '截圖後在通知列選 <strong>Google 鏡頭</strong>，或到相簿按<strong>鏡頭圖示</strong>',
    '框選文字後選<strong>「複製文字」</strong>',
    '回來按下面的<strong>「貼上並解析」</strong>'
  ],
  desktop: [
    '電腦的瀏覽器沒有內建取字功能',
    '把這張截圖<strong>丟給 Claude Code</strong> 說「加行程」',
    '複製它給的資料，從 <strong>☰ →「匯入資料」</strong>貼進來'
  ]
};
const OS_LABEL = { ios: 'iPhone', android: 'Android', desktop: '電腦' };

function renderGuide() {
  const os = view.guideOS || detectOS();
  return `<div class="guide">
    <h4>接下來，用手機把圖上的字抓下來</h4>
    <div class="tabs-os">
      ${['ios', 'android', 'desktop'].map(k =>
        `<button type="button" data-os="${k}" aria-pressed="${k === os}">${OS_LABEL[k]}</button>`
      ).join('')}
    </div>
    <ol>${GUIDE_STEPS[os].map(s => `<li>${s}</li>`).join('')}</ol>
    ${os === 'desktop' ? '' : '<button class="paste" data-paste>📋 貼上並解析</button>'}
    <p class="hint">截圖只是暫時顯示，不會被存起來（瀏覽器的儲存空間很小，存圖片一下就滿了）。</p>
  </div>`;
}

/** 把選到的圖片放進對話裡 */
function showImage(file) {
  if (!file || !file.type.startsWith('image/')) { toast('請選擇圖片檔'); return; }
  const trip = currentTrip();
  if (!trip) { toast('請先進入一趟旅程'); return; }
  const url = URL.createObjectURL(file);
  view.shots.push(url);            // 記著，等一下要回收，不然記憶體會一直長
  pushMsg({ role: 'me', image: url });
  pushMsg({ role: 'bot', guide: true });
}

/** 讀剪貼簿 → 填進輸入框 → 直接解析 */
async function pasteAndParse() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text || !text.trim()) { toast('剪貼簿是空的，先在圖上取字'); return; }
    $('#msgInput').value = text.trim();
    autoGrow();
    handleSend();
  } catch (e) {
    // Safari 會擋自動讀剪貼簿，或使用者按了不允許 —— 退回請他自己貼
    const t = $('#msgInput');
    t.focus();
    toast('請直接在下面的輸入框長按貼上');
  }
}

/**
 * 全螢幕看圖。
 * 在對話裡的圖被夾在可以捲動的區域中，手指一按常常變成「捲動」而不是「選字」。
 * 放到全螢幕、圖以原本寬度顯示，長按選字就穩定得多，也可以兩指放大看小字。
 */
/** 看某一筆行程的所有照片 */
async function openGallery(stopId) {
  const day = currentDay();
  const stop = day && day.stops.find(s => s.id === stopId);
  const ids = stop && Array.isArray(stop.photos) ? stop.photos : [];
  if (!ids.length) return;
  closeViewer();
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `
    <button class="viewer-close" aria-label="關閉">✕ 關閉</button>
    <div class="viewer-scroll" id="galleryBox"></div>
    <div class="viewer-tip">${esc(stop.name)}　${ids.length} 張</div>`;
  v.querySelector('.viewer-close').onclick = closeViewer;
  $('.app').appendChild(v);
  const box = v.querySelector('#galleryBox');
  for (const id of ids) {
    const data = await photoLoad(id);
    if (!data) continue;
    const img = document.createElement('img');
    img.src = data;
    img.alt = '行程照片';
    box.appendChild(img);
  }
  if (!box.children.length) box.innerHTML = '<p class="viewer-tip">照片還在同步中，等一下再看看</p>';
}

function openViewer(src) {
  closeViewer();
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `
    <button class="viewer-close" aria-label="關閉大圖">✕ 關閉</button>
    <div class="viewer-scroll"><img src="${src}" alt="截圖大圖"></div>
    <div class="viewer-tip">在文字上長按 → 拖曳選取 → 拷貝</div>`;
  v.querySelector('.viewer-close').onclick = closeViewer;
  $('.app').appendChild(v);
}
function closeViewer() {
  const v = document.querySelector('.viewer');
  if (v) v.remove();
}

/** 對話清空時把圖片的暫存網址收回來 */
function releaseShots() {
  view.shots.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
  view.shots = [];
}

/* ---------- 查店名 ----------
   App 自己沒辦法查到店名（免費的地圖資料庫幾乎沒收錄 IG 小店，Google 的要綁信用卡），
   所以做成「一鍵帶你去看」：用地址開 Google 地圖，或直接打開那個 IG 帳號。
   你看到店名切回來時，編輯視窗會自動打開等你貼上。 */
function lookupLinks(it, i) {
  const links = [];
  if (it._address) {
    // 店名待確認的那筆，mapQuery 只有地址（已補好縣市），剛好拿來查
    const q = it.mapQuery || it._address;
    links.push(`<a class="lk" data-lookup="${i}" target="_blank" rel="noopener"
      href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}">🗺 地圖看這個地址</a>`);
  }
  if (it._handle) {
    // 手機上這個網址會直接跳到 IG App 的那個帳號
    links.push(`<a class="lk" data-lookup="${i}" target="_blank" rel="noopener"
      href="https://www.instagram.com/${encodeURIComponent(it._handle)}/">📷 打開 IG @${esc(it._handle)}</a>`);
  }
  if (!links.length) {
    const trip = currentTrip();
    const q = ((trip ? guessCity(trip.name) + ' ' : '') + it.name).trim();
    links.push(`<a class="lk" data-lookup="${i}" target="_blank" rel="noopener"
      href="https://www.google.com/search?q=${encodeURIComponent(q)}">🔍 Google 搜尋</a>`);
  }
  return `<span class="lookup">${links.join('')}</span>`;
}

/** 從 Google 地圖 / IG 切回來：幫你打開那一筆的編輯視窗，名稱欄選好等你貼 */
function onReturnFromLookup() {
  if (view.lookupIndex == null || !view.pending) return;
  if (Date.now() - view.lookupAt < 800) return;      // 剛按下就觸發的不算「回來」
  const i = view.lookupIndex;
  view.lookupIndex = null;
  if (!view.pending.items[i]) return;

  let nameInput = document.querySelector('.sheet #sName');
  if (!nameInput) {
    openStopForm({ mode: 'pending', stop: view.pending.items[i], index: i });
    nameInput = document.querySelector('.sheet #sName');
  }
  if (nameInput) { nameInput.focus(); nameInput.select(); }
  toast('查到店名了嗎？點名稱欄貼上或打字');
}

/* ---------- 文字裡有寫日期就自動對到那一天 ----------
   解析器會把「10/18」收進 _date，這裡把它對回這趟旅程的第幾天，
   就不用每次加完再自己選。對不到（不在這趟的日期範圍內）就維持手動選。 */
function dayIdForDate(trip, d) {
  if (!trip || !d) return null;
  const hit = trip.days.find(day => {
    if (!day.date) return false;
    const dt = fromYmd(day.date);
    return dt.getMonth() + 1 === d.month && dt.getDate() === d.day;
  });
  return hit ? hit.id : null;
}

/** '2026-10-18' 或 '10/18' → { month, day }。給匯入的 JSON 用 */
function parseYmdish(str) {
  const m = String(str || '').match(/(\d{1,2})\s*[\/月-]\s*(\d{1,2})\s*日?\s*$/);
  return m ? { month: +m[1], day: +m[2] } : null;
}

/** 'Day 2　10/18 週六' 這種標籤 */
function dayLabelOf(trip, dayId) {
  const i = trip.days.findIndex(d => d.id === dayId);
  if (i < 0) return '';
  return `Day ${i + 1}　${formatDateLabel(trip.days[i].date)}`;
}

/** 這一筆最後會被加到哪一天：優先用文字裡寫的日期，沒有才用下面下拉選的 */
function targetDayOf(item, fallbackDayId) {
  return item._dayId || fallbackDayId;
}

/** 解析結果的確認卡 —— 一定要你看過、勾過才寫進行程 */
function renderCard(msg) {
  const trip = currentTrip();
  if (!trip) return '<div class="bubble">找不到這趟旅程。</div>';
  const items = msg.card.items;
  const chosen = items.filter(i => i._on).length;

  return `<div class="card">
    <div class="ok">解析出 ${items.length} 筆，確認一下要加哪些：</div>
    <div class="items">
      ${items.map((it, i) => `
        <label class="pick" data-on="${it._on ? 1 : 0}">
          <input type="checkbox" data-pick="${i}" ${it._on ? 'checked' : ''}>
          <span class="pk-body">
            <span class="pk-top">
              <span class="pk-time">${esc(it.time)}</span>
              <span class="pk-name">${TYPE_ICONS[it.type] || '📍'} ${esc(it.name)}</span>
              ${it._dayId ? `<span class="pill pill-day">${esc(dayLabelOf(trip, it._dayId))}</span>` : ''}
              ${it._nameUnsure ? '<span class="pill pill-alt">店名待確認 ✎</span>' : ''}
              ${it.booked ? '<span class="pill pill-booked">已訂位</span>' : ''}
              ${it.alt ? '<span class="pill pill-alt">備案</span>' : ''}
            </span>
            ${it.note ? `<span class="pk-note">${noteLines(it.note)}</span>` : ''}
            ${safeUrl(it.link) ? `<span class="pk-note">🔗 ${esc(linkLabel(it.link))} 連結已帶入</span>` : ''}
            ${it._nameUnsure ? lookupLinks(it, i) : ''}
          </span>
          <button class="pk-edit" data-fix="${i}" type="button" aria-label="修改這筆">✎</button>
        </label>`).join('')}
    </div>
    <div class="where">
      ${items.some(i => i._dayId) ? '<p class="note" style="margin:0 0 6px">有寫日期的那幾筆，已經自動排到對應的那一天。</p>' : ''}
      其餘加到：
      <select data-target-day>
        ${trip.days.map((d, i) =>
          `<option value="${d.id}" ${d.id === view.dayId ? 'selected' : ''}>Day ${i + 1}　${esc(formatDateLabel(d.date))}</option>`
        ).join('')}
      </select>
    </div>
    <button class="go" data-commit ${chosen ? '' : 'disabled'}>加入 ${chosen} 筆行程</button>
  </div>`;
}

/** 使用者按下送出：解析 → 出確認卡 */
function handleSend() {
  const input = $('#msgInput');
  const text = input.value.trim();
  if (!text) return;
  const trip = currentTrip();
  if (!trip) { toast('請先進入一趟旅程'); return; }

  input.value = '';
  autoGrow();
  pushMsg({ role: 'me', text });

  const stops = parseText(text, guessCity(trip.name));
  if (!stops.length) {
    pushMsg({ role: 'bot', text: '這段我看不出來有店名耶。可以試著把「店名、地址、營業時間」都貼進來，或每家之間空一行。' });
    return;
  }
  stops.forEach(s => { s._on = true; s._dayId = dayIdForDate(trip, s._date); });
  view.pending = { items: stops };
  pushMsg({ role: 'bot', card: view.pending });
}

/** 確認卡按下「加入」 */
function commitPending(dayId) {
  if (!view.pending) return;
  const picked = view.pending.items.filter(i => i._on);
  if (!picked.length) return;
  const used = new Set();
  picked.forEach(item => {
    const target = targetDayOf(item, dayId);
    used.add(target);
    addStop(view.tripId, target, {
      time: item.time, name: item.name, note: item.note,
      type: item.type, mapQuery: item.mapQuery, link: item.link || '',
      booked: !!item.booked, alt: !!item.alt
    });
  });
  const trip = currentTrip();
  const dayIdx = trip.days.findIndex(d => d.id === dayId);
  view.dayId = dayId;
  view.pending = null;
  // 把卡片換成完成訊息，避免重複按
  const spread = used.size > 1 ? `，分別排進 ${used.size} 天` : '';
  view.chat[view.chat.length - 1] = { role: 'bot', text: `✅ 已加入 ${picked.length} 筆到 Day ${dayIdx + 1}${spread}。\n可以到「行程」分頁看看，順序可以用左邊的 ⠿ 拖曳調整。` };
  renderChat();
  renderPlan();
  toast(`已加入 ${picked.length} 筆`);
}

/* 輸入框跟著內容長高，最高 130px */
function autoGrow() {
  const t = $('#msgInput');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 130) + 'px';
}

/* ============================================================
   三之二、搜尋 ＋ 口袋清單

   行程結束後，沒去成的店不該就這樣被埋在舊旅程裡。
   這一頁把所有旅程的行程攤平，依地區分組，
   想得起來就用搜尋找，想不起來就從口袋清單挑。
   ============================================================ */

/** 目前這一頁要顯示哪些資料 */
function findRows() {
  const f = view.find;
  const base = f.mode === 'pocket' ? collectPocket(f.includeActive) : allStops();
  return base.filter(r => matchStop(r, f.q) && (f.region === '全部' || r.region === f.region));
}

/** 第二行要寫什麼
 *  口袋清單：只留店家自己的資訊（地址），因為那是「以後要去哪」在看的。
 *  全部行程：留旅程名稱和第幾天，因為那是「我把它排在哪」在找的。 */
function findMeta(r, mode) {
  if (mode === 'pocket') {
    const addr = cleanAddress(`${r.stop.mapQuery || ''}\n${r.stop.note || ''}`, guessCity(r.trip.name));
    return addr ? `<span class="fi-meta">📍 ${esc(addr)}</span>` : '';
  }
  return `<span class="fi-meta">${esc(r.trip.emoji || '')} ${esc(r.trip.name)}　Day ${r.dayIdx + 1}　${esc(formatDateLabel(r.day.date))}</span>`;
}

function renderFind() {
  const f = view.find;
  // 地區按鈕要從「還沒套地區篩選」的清單算，否則按下去之後其他地區就消失了
  const pool = (f.mode === 'pocket' ? collectPocket(f.includeActive) : allStops())
    .filter(r => matchStop(r, f.q));

  const counts = {};
  pool.forEach(r => { counts[r.region] = (counts[r.region] || 0) + 1; });
  const regions = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (f.region !== '全部' && !counts[f.region]) f.region = '全部';   // 篩到空的就自動放寬

  $('#findRegions').innerHTML =
    [`<button type="button" class="rg" data-rg="全部" aria-pressed="${f.region === '全部'}">全部 ${pool.length}</button>`]
      .concat(regions.map(r =>
        `<button type="button" class="rg" data-rg="${esc(r)}" aria-pressed="${f.region === r}">${esc(r)} ${counts[r]}</button>`))
      .join('');

  // 標籤快捷鍵：點一下就等於在搜尋框打那個字
  const tags = collectTags(pool);
  const tagBox = $('#findTags');
  tagBox.innerHTML = tags.slice(0, 14).map(t =>
    `<button type="button" class="tag-chip" data-tag="${esc(t)}"
             aria-pressed="${f.q.trim() === t}">${esc(t)}</button>`).join('');
  tagBox.hidden = !tags.length;

  const addBtn = $('#btnPocketAdd');
  if (addBtn) addBtn.hidden = f.mode !== 'pocket';

  const rows = findRows();
  const box = $('#findList');

  if (!rows.length) {
    box.innerHTML = `<div class="empty">${f.q
      ? '找不到符合的行程。<br>換個關鍵字試試，店名、地址、備註都找得到。'
      : (f.mode === 'pocket'
        ? '口袋清單是空的。<br><br>看到想去的店，按上面的 <strong>＋ 存一家店</strong> 貼進來，<br>之後排行程時再從這裡撈。<br><br>旅程結束後沒打勾的，也會自動出現在這裡。'
        : '還沒有任何行程。')}</div>`;
    return;
  }

  // 依地區分組，同一地區內已結束的旅程排前面（那些才是真的還沒去到的）
  const groups = {};
  rows.forEach(r => { (groups[r.region] = groups[r.region] || []).push(r); });

  box.innerHTML = (f.region !== '全部' ? findMapBar(rows) : '') +
    Object.keys(groups).map(region => `
    <section class="find-group">
      <h3 class="find-region">${esc(region)}<span>${groups[region].length}</span></h3>
      ${groups[region].map(r => `
        <div class="find-item">
          <div class="fi-row">
          <button class="fi-main" data-jump="${r.trip.id}|${r.day.id}|${r.stop.id}">
            <span class="fi-name">${TYPE_ICONS[r.stop.type] || '📍'} ${esc(r.stop.name)}
              ${r.stop.done ? '<span class="pill pill-booked">已完成</span>' : ''}
              ${r.stop.booked ? '<span class="pill pill-booked">已訂位</span>' : ''}</span>
            ${findMeta(r, f.mode)}
            ${r.stop.note ? `<span class="fi-note">${esc(r.stop.note)}</span>` : ''}
            ${(r.stop.tags && r.stop.tags.length) ? `<span class="fi-tags">${
              r.stop.tags.map(t => `<span class="tag-chip">${esc(t)}</span>`).join('')}</span>` : ''}
          </button>
          <button class="fi-add" data-pocket="${r.trip.id}|${r.day.id}|${r.stop.id}"
                  title="排進另一趟旅程">＋</button>
          </div>
          ${findActions(r)}
        </div>`).join('')}
    </section>`).join('') +
    (f.mode === 'pocket' ? `
      <div class="find-foot">
        <label class="check"><input type="checkbox" id="incActive" ${f.includeActive ? 'checked' : ''}>
          連還沒出發的旅程一起看</label>
      </div>` : '');
}

/**
 * 存一家店進口袋收藏。
 * 用的是跟「新增行程」同一套文字解析 —— 從 IG 整段複製過來，
 * 店名、地址、營業時間會自己拆好，不用一欄一欄填。
 */
function openPocketAdd() {
  openSheet(`
    <h2>存一家店</h2>
    <p>從 IG、Google 地圖、朋友的訊息整段複製過來都可以，一次貼好幾家也行（中間空一行）。</p>
    <div class="field"><label>貼上文字</label>
      <textarea id="pkText" class="tall" rows="6"
        placeholder="例：&#10;潮汐 hái-tiâu&#10;台南市東區德東街16巷2號&#10;11:00-20:00 週二公休&#10;@haitiau_"></textarea></div>
    <div class="field"><label>標籤（選填）</label>
      <input type="text" id="pkTags" placeholder="燒肉 咖啡 下次一定">
      <p class="note">用空格分開，整批都會加上。之後在搜尋框打那個字就找得到</p></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>取消</button>
      <button class="btn btn-primary" id="pkSave">存進口袋</button>
    </div>
  `, root => {
    root.querySelector('[data-close]').onclick = closeSheet;
    const box = root.querySelector('#pkText');
    setTimeout(() => box.focus(), 50);

    root.querySelector('#pkSave').onclick = () => {
      const text = box.value.trim();
      if (!text) { toast('先貼上文字'); return; }
      const tags = parseTags(root.querySelector('#pkTags').value);
      const stops = parseText(text, '');
      if (!stops.length) {
        toast('這段看不出來有店名，試著把店名和地址一起貼');
        return;
      }
      const saved = stops.map(item => pocketSave({
        name: item.name, note: item.note, type: item.type,
        mapQuery: item.mapQuery, link: item.link || '', tags
      }));
      closeSheet();
      /* 篩選一定要歸零 —— 之前只清了搜尋字，地區還停在上次點的那一個，
         存了台北的店卻還篩在台南，就會以為「明明顯示成功卻沒出現」。 */
      view.find = Object.assign({}, view.find,
        { mode: 'pocket', q: '', region: '全部' });
      const input = $('#findInput');
      if (input) input.value = '';
      paintFindMode();
      renderFind();
      flashFindRows(saved.map(s => s.id));
      toast(stops.length > 1 ? `已存 ${stops.length} 家` : `已存「${stops[0].name}」`);
    };
  });
}

/**
 * 口袋清單那一列底下的動作。
 * 存在這裡的店不一定會排進某一趟旅程 —— 常常是人已經在那個城市、
 * 臨時決定要去。所以「導航、訂位、打電話、去過了」要在這一頁就做得完，
 * 不用先建一趟旅程。
 */
function findActions(r) {
  const s = r.stop;
  const map = stopMapUrl(s);
  const link = safeUrl(s.link);
  const phone = stopPhone(s);
  const acts = [];
  if (map) acts.push(`<a class="fi-act" href="${map}" target="_blank" rel="noopener">🗺 導航</a>`);
  if (link) acts.push(`<a class="fi-act go" href="${esc(link)}" target="_blank" rel="noopener">🔗 ${esc(linkLabel(s.link))}</a>`);
  if (phone) acts.push(`<a class="fi-act" href="tel:${esc(phone.replace(/[^\d+]/g, ''))}">📞 ${esc(phone)}</a>`);
  acts.push(`<button type="button" class="fi-act"
      data-fdone="${r.trip.id}|${r.day.id}|${s.id}">✓ 去過了</button>`);
  return `<div class="fi-acts">${acts.join('')}</div>`;
}

/** 篩了某個地區時，可以一次在地圖上看這幾家 */
function findMapBar(rows) {
  const pts = rows.map(r => r.stop.mapQuery).filter(Boolean).slice(0, ROUTE_MAX);
  if (pts.length < 2) return '';
  const url = buildRouteUrl(pts);
  if (!url) return '';
  return `<div class="find-maplink">
    <a href="${url}" target="_blank" rel="noopener">🗺 在地圖上一次看這 ${pts.length} 家</a>
  </div>`;
}

/** 剛存進來的捲到看得見的地方，閃一下 —— 存完要看得到東西才安心 */
function flashFindRows(ids) {
  requestAnimationFrame(() => {
    const first = document.querySelector(`[data-jump$="|${ids[0]}"]`);
    if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    ids.forEach(id => {
      const el = document.querySelector(`[data-jump$="|${id}"]`);
      if (!el) return;
      el.closest('.find-item').classList.add('flash');
      setTimeout(() => el.closest('.find-item').classList.remove('flash'), 2000);
    });
  });
}

/** 從搜尋結果跳到那一筆行程所在的那一天，並讓它閃一下 */
function jumpToStop(tripId, dayId, stopId) {
  // 收藏的沒有「哪一天」可以跳，直接打開編輯視窗
  if (tripId === POCKET_TRIP_ID) {
    const day = getDay(getTrip(tripId), dayId);
    const stop = day ? day.stops.find(x => x.id === stopId) : null;
    if (stop) openStopForm({ mode: 'db', stop, dayId, tripId });
    return;
  }
  view.tripId = tripId;
  DB.activeTripId = tripId;
  saveDB();
  view.dayId = dayId;
  view.chat = [];
  view.pending = null;
  view.flashStop = stopId;
  renderPlan();
  go('plan');
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-stop="${stopId}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1800);
  });
}

/** 把口袋清單裡的一筆，排進另一趟旅程的某一天 */
function openPocketPicker(srcTripId, srcDayId, stopId) {
  const src = getDay(getTrip(srcTripId), srcDayId);
  const stop = src ? src.stops.find(s => s.id === stopId) : null;
  if (!stop) return;
  /* 排序：還沒出發的旅程排前面（那才是你想排進去的），同組再依出發日。
     預設選「不是它自己那一趟」的第一個 —— 會用這個功能就是要換一趟。 */
  const others = visibleTrips().slice().sort((a, b) => {
    const oa = tripIsOver(a) ? 1 : 0, ob = tripIsOver(b) ? 1 : 0;
    return oa - ob || String(a.dateStart).localeCompare(String(b.dateStart));
  });
  if (!others.length) { toast('還沒有其他旅程'); return; }
  const preferred = (others.find(t => t.id !== srcTripId) || others[0]).id;

  openSheet(`
    <h2>排進哪一趟？</h2>
    <p>把「${esc(stop.name)}」複製到另一趟旅程。原本那筆會留著，只是不再出現在口袋清單。</p>
    <div class="field"><label>旅程</label><select id="pkTrip">
      ${others.map(t => `<option value="${t.id}" ${t.id === preferred ? 'selected' : ''}>${esc(t.emoji || '')} ${esc(t.name)}${tripIsOver(t) ? '（已結束）' : ''}</option>`).join('')}
    </select></div>
    <div class="field"><label>哪一天</label><select id="pkDay"></select></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>取消</button>
      <button class="btn btn-primary" id="pkGo">排進去</button>
    </div>
  `, root => {
    const tripSel = root.querySelector('#pkTrip');
    const daySel = root.querySelector('#pkDay');
    const fillDays = () => {
      const t = getTrip(tripSel.value);
      daySel.innerHTML = t.days.map((d, i) =>
        `<option value="${d.id}">Day ${i + 1}　${esc(formatDateLabel(d.date))}</option>`).join('');
    };
    fillDays();
    tripSel.onchange = fillDays;
    root.querySelector('[data-close]').onclick = closeSheet;
    root.querySelector('#pkGo').onclick = () => {
      const dstTripId = tripSel.value, dstDayId = daySel.value;
      const added = copyStopToTrip(srcTripId, srcDayId, stopId, dstTripId, dstDayId);
      closeSheet();
      renderFind(); renderTrips();
      if (!added) { toast('排不進去，再試一次'); return; }
      toastUndo(`已排進「${getTrip(dstTripId).name}」`, () => {
        undoCopyToTrip(srcTripId, srcDayId, stopId, dstTripId, dstDayId, added.id);
        renderFind(); renderTrips();
        if (view.tripId === dstTripId) renderPlan();
        toast('已復原，放回清單了');
      });
    };
  });
}

/* ============================================================
   四、彈出面板（表單）
   ============================================================ */
function openSheet(html, onMount) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
  $('.app').appendChild(bg);
  if (onMount) onMount(bg);
  return bg;
}
function closeSheet() {
  const el = document.querySelector('.sheet-bg');
  if (el) el.remove();
}

/** 色票 + emoji 選擇器（共用小元件） */
function swatchHtml(current) {
  return `<div class="swatches" id="colorPick">` + TRIP_COLORS.map(c =>
    `<button type="button" class="sw" data-c="${c}" style="--c:${c}" aria-pressed="${c === current}" aria-label="顏色 ${c}"></button>`
  ).join('') + `</div>`;
}
function emojiHtml(current) {
  // 目前用的若不在預設清單裡，就是之前自己輸入的，顯示在自訂框裡
  const custom = TRIP_EMOJIS.includes(current) ? '' : current;
  return `<div class="emojis" id="emojiPick">` + TRIP_EMOJIS.map(e =>
    `<button type="button" class="emoji-btn" data-e="${e}" aria-pressed="${e === current}">${e}</button>`
  ).join('') +
  `<input type="text" class="emoji-custom" id="emojiCustom" value="${esc(custom)}"
     placeholder="＋" aria-label="自己輸入 emoji" autocomplete="off" data-on="${custom ? 1 : 0}">` +
  `</div>
  <p class="note">沒有喜歡的？點最後的 ＋ 框，用鍵盤的 emoji 面板選任何一個（打一個字也可以，例如「京」）。</p>`;
}

/**
 * 只留「第一個字」。
 * 注意不能用 str[0] 或 str.slice(0,1)：很多 emoji 其實是好幾個碼拼起來的
 * （例如 👨‍👩‍👧 是 5 個碼、國旗 🇯🇵 是 2 個），硬切會切成半個亂碼。
 * Intl.Segmenter 會照「人眼看到的一個字」來切。
 */
function firstGrapheme(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter('zh-TW', { granularity: 'grapheme' });
    const first = seg.segment(s)[Symbol.iterator]().next();
    return first.done ? '' : first.value.segment;
  }
  return Array.from(s)[0] || '';   // 舊瀏覽器的退路：至少不會切到半個碼
}
/** 讓一組按鈕變成「單選」行為 */
function bindPick(root, sel, attr, onPick) {
  const box = root.querySelector(sel);
  if (!box) return;
  box.addEventListener('click', e => {
    const btn = e.target.closest('button[' + attr + ']');
    if (!btn) return;
    box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', 'false'));
    btn.setAttribute('aria-pressed', 'true');
    onPick(btn.getAttribute(attr));
  });
}

/* ---------- 旅程表單 ---------- */
function openTripForm(tripId) {
  const trip = tripId ? getTrip(tripId) : null;
  let color = trip ? trip.color : TRIP_COLORS[0];
  let emoji = trip ? trip.emoji : '✈️';
  const today = toYmd(new Date());

  openSheet(`
    <h2>${trip ? '編輯旅程' : '新增旅程'}</h2>
    <p>填好起訖日期，系統會自動幫你排好每一天。</p>
    <div class="field">
      <label>旅程名稱</label>
      <input type="text" id="tName" value="${esc(trip ? trip.name : '')}" placeholder="例如：京都五日、花蓮小旅行">
    </div>
    <div class="row">
      <div class="field"><label>出發日</label><input type="date" id="tStart" value="${trip ? trip.dateStart : today}"></div>
      <div class="field"><label>回程日</label><input type="date" id="tEnd" value="${trip ? trip.dateEnd : today}"></div>
    </div>
    <div class="field">
      <label>備註</label>
      <input type="text" id="tNote" value="${esc(trip ? trip.note : '')}" placeholder="幾人同行、交通方式…">
    </div>
    <h3>封面圖示</h3>${emojiHtml(emoji)}
    <h3>主題色</h3>${swatchHtml(color)}
    <p class="note">主題色會決定每一天的顏色（同色系深淺變化）。</p>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>取消</button>
      ${trip ? '<button class="btn btn-danger" id="tDelete">刪除</button>' : ''}
      <button class="btn btn-primary" id="tSave">儲存</button>
    </div>
  `, root => {
    bindPick(root, '#colorPick', 'data-c', v => { color = v; });
    const customBox = root.querySelector('#emojiCustom');
    bindPick(root, '#emojiPick', 'data-e', v => {
      emoji = v;
      customBox.value = '';            // 點了預設的，就把自訂框清掉，避免兩個都像被選中
      customBox.dataset.on = '0';
    });
    // 自己輸入：只留第一個字，並取消預設按鈕的選取狀態
    customBox.addEventListener('input', () => {
      const g = firstGrapheme(customBox.value);
      customBox.value = g;
      customBox.dataset.on = g ? '1' : '0';
      if (!g) return;
      emoji = g;
      root.querySelectorAll('#emojiPick .emoji-btn').forEach(b => b.setAttribute('aria-pressed', 'false'));
    });
    root.querySelector('[data-close]').onclick = closeSheet;

    root.querySelector('#tSave').onclick = () => {
      const name = root.querySelector('#tName').value.trim();
      const dateStart = root.querySelector('#tStart').value;
      const dateEnd = root.querySelector('#tEnd').value;
      const note = root.querySelector('#tNote').value.trim();
      if (!name) { toast('請輸入旅程名稱'); return; }
      if (!dateStart || !dateEnd) { toast('請選擇起訖日期'); return; }
      if (dateEnd < dateStart) { toast('回程日不能早於出發日'); return; }

      if (trip) {
        const before = trip.days.length;
        updateTrip(trip.id, { name, emoji, color, dateStart, dateEnd, note });
        const after = trip.days.length;
        closeSheet();
        renderTrips(); renderPlan();
        toast(after !== before ? `已更新，天數改為 ${after} 天` : '已更新');
      } else {
        const t = createTrip({ name, emoji, color, dateStart, dateEnd, note });
        closeSheet();
        openTrip(t.id);
        toast(`已建立「${t.name}」，共 ${t.days.length} 天`);
      }
    };

    const del = root.querySelector('#tDelete');
    if (del) del.onclick = () => {
      if (!confirm(`確定要刪除「${trip.name}」？這趟的所有行程都會一起消失，且無法復原。`)) return;
      deleteTrip(trip.id);
      closeSheet();
      go('trips');
      renderTrips();
      toast('已刪除');
    };
  });
}

/* ---------- 景點表單 ----------
   mode: 'db'（直接改資料）或 'pending'（改確認卡裡還沒寫進去的那筆） */
function openStopForm(opts) {
  const { mode, stop, dayId, index, tripId } = opts;
  const editTripId = tripId || view.tripId;
  const isPocket = editTripId === POCKET_TRIP_ID;
  const trip = getTrip(editTripId) || currentTrip();
  const isNew = !stop;
  const s = stop || { time: '', name: '', note: '', mapQuery: '', type: 'food', booked: false, alt: false };

  openSheet(`
    <h2>${isNew ? '新增行程' : '編輯行程'}</h2>
    ${(mode === 'pending' && s._raw) ? `
      <div class="field"><label>取到的原文（對照用）</label>
        <div class="raw-box">${esc(s._raw)}</div></div>` : ''}
    <div class="row">
      <div class="field"><label>時間</label>
        <input type="time" id="sTime" value="${clockValue(s.time)}" step="300"></div>
      ${(mode === 'db' && !isPocket) ? `<div class="field"><label>哪一天</label><select id="sDay">
        ${trip.days.map((d, i) => `<option value="${d.id}" ${d.id === dayId ? 'selected' : ''}>Day ${i + 1}　${esc(formatDateLabel(d.date))}</option>`).join('')}
      </select></div>` : ''}
    </div>
    <div class="field time-quick-field">
      <div class="time-quick" id="timeQuick">
        ${TIME_QUICK.map(t => `<button type="button" data-tq="${t}"
           aria-pressed="${s.time === t}">${t}</button>`).join('')}
      </div>
      <p class="note">不知道確切時間就選一個時段</p>
    </div>
    <div class="field"><label>名稱</label><input type="text" id="sName" value="${esc(s.name)}" placeholder="店名或景點名稱">
      ${(mode === 'pending' && s._nameUnsure) ? lookupLinks(s, index) : ''}</div>
    <div class="field"><label>備註</label>
      <textarea id="sNote" class="tall" placeholder="一行一項：&#10;營業時間&#10;電話&#10;IG 帳號">${esc(noteToLines(s.note))}</textarea>
      <p class="note">一行一項，存檔時會自動串好</p></div>
    <div class="field"><label>標籤</label>
      <input type="text" id="sTags" value="${esc((s.tags || []).join(' '))}"
             placeholder="燒肉 咖啡 下次一定">
      <p class="note">用空格分開。打什麼都可以，之後在搜尋框打那個字就找得到</p></div>
    <div class="field"><label>Google Maps 搜尋詞</label>
      <input type="text" id="sMap" value="${esc(s.mapQuery)}" placeholder="地址 + 店名，找得最準">
      <button type="button" class="link-btn" id="sMapSync">↻ 用上面的名稱重算</button>
      <p class="note">改了名稱就按一下，地址會留著、名字換成新的（「辦理入住」這類字不會帶進去）</p></div>
    <div class="field"><label>照片紀錄</label>
      <div class="photo-edit" id="sPhotos"></div>
      <button type="button" class="ghost-btn photo-add" id="sPhotoAdd">＋ 加照片</button>
      <input type="file" id="sPhotoFile" accept="image/*" multiple hidden>
      <p class="note">拍的照片會縮到長邊 1280 再存，開著同步的話其他裝置也看得到</p></div>
    <div class="field"><label>分享連結</label>
      <input type="url" id="sLink" value="${esc(s.link || '')}" placeholder="貼上 IG / Threads 貼文連結" inputmode="url" autocapitalize="off">
      <p class="note">別人分享的貼文網址貼這裡，行程上就能直接點開</p></div>
    <div class="field"><label>類型</label><select id="sType">
      ${Object.keys(TYPE_NAMES).map(k => `<option value="${k}" ${k === s.type ? 'selected' : ''}>${TYPE_ICONS[k]} ${TYPE_NAMES[k]}</option>`).join('')}
    </select></div>
    <div class="field"><div class="check-row">
      <label class="check"><input type="checkbox" id="sBooked" ${s.booked ? 'checked' : ''}> ✅ 已訂位</label>
      <label class="check"><input type="checkbox" id="sAlt" ${s.alt ? 'checked' : ''}> 🔄 備案</label>
      ${mode === 'db' ? `<label class="check"><input type="checkbox" id="sDone" ${s.done ? 'checked' : ''}> ✓ 已完成</label>` : ''}
    </div></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>取消</button>
      ${(!isNew && mode === 'db') ? '<button class="btn btn-danger" id="sDelete">刪除</button>' : ''}
      <button class="btn btn-primary" id="sSave">儲存</button>
    </div>
  `, root => {
    root.querySelector('[data-close]').onclick = closeSheet;

    /* 照片在這個視窗裡是「馬上生效」的（存進 IndexedDB 和雲端），
       不像其他欄位要按儲存。所以用一份暫存清單，取消時也不會回朔 ——
       照片是紀錄，誤刪比誤留麻煩得多。 */
    let photoIds = Array.isArray(s.photos) ? s.photos.slice() : [];

    const drawPhotos = () => {
      const box = root.querySelector('#sPhotos');
      box.innerHTML = photoIds.map(id =>
        `<span class="photo-cell"><img data-photo="${esc(id)}" alt="照片">
           <button type="button" class="photo-del" data-del="${esc(id)}" aria-label="刪除這張">✕</button></span>`
      ).join('') || '<span class="note">還沒有照片</span>';
      hydratePhotos(box);
    };
    drawPhotos();

    root.querySelector('#sPhotoAdd').onclick = () => root.querySelector('#sPhotoFile').click();
    root.querySelector('#sPhotoFile').onchange = async e => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';                       // 清掉才能連續選同一張
      for (const f of files) {
        try {
          const { id } = await photoSave(f);
          photoIds.push(id);
          drawPhotos();
        } catch (err) { toast(err.message || '這張圖存不起來'); }
      }
      if (files.length) toast(`已加入 ${files.length} 張`);
    };
    root.querySelector('#sPhotos').onclick = e => {
      const del = e.target.closest('[data-del]');
      if (del) {
        const id = del.getAttribute('data-del');
        if (!confirm('刪掉這張照片？')) return;
        photoIds = photoIds.filter(x => x !== id);
        photoDelete(id);
        drawPhotos();
        return;
      }
      const img = e.target.closest('img[data-photo]');
      if (img && img.src) openViewer(img.src);
    };

    /* 時間有兩種來源：上面的時鐘，或下面的「下午／傍晚」。
       選了一邊就把另一邊取消，避免兩個都亮著卻不知道以哪個為準。 */
    let quickTime = TIME_QUICK.includes(s.time) ? s.time : '';
    const timeBox = root.querySelector('#sTime');
    const quickBox = root.querySelector('#timeQuick');
    const paintQuick = () => quickBox.querySelectorAll('button').forEach(
      b => b.setAttribute('aria-pressed', String(b.getAttribute('data-tq') === quickTime)));
    quickBox.addEventListener('click', e => {
      const b = e.target.closest('[data-tq]');
      if (!b) return;
      const v = b.getAttribute('data-tq');
      quickTime = quickTime === v ? '' : v;      // 再按一次取消
      if (quickTime) timeBox.value = '';
      paintQuick();
    });
    timeBox.addEventListener('input', () => { if (timeBox.value) { quickTime = ''; paintQuick(); } });

    const cityHint = guessCity(trip ? trip.name : '');
    root.querySelector('#sMapSync').onclick = () => {
      const box = root.querySelector('#sMap');
      box.value = buildMapQuery(root.querySelector('#sName').value,
                                root.querySelector('#sNote').value, box.value, cityHint);
      toast('搜尋詞已重算');
    };

    root.querySelector('#sSave').onclick = () => {
      const name = root.querySelector('#sName').value.trim();
      if (!name) { toast('請輸入名稱'); return; }
      const data = {
        time: timeBox.value.trim() || quickTime || '待定',
        name,
        note: linesToNote(root.querySelector('#sNote').value),
        mapQuery: root.querySelector('#sMap').value.trim(),
        link: root.querySelector('#sLink').value.trim(),
        type: root.querySelector('#sType').value,
        booked: root.querySelector('#sBooked').checked,
        alt: root.querySelector('#sAlt').checked,
        tags: parseTags(root.querySelector('#sTags').value)
      };
      data.photos = photoIds;
      const doneBox = root.querySelector('#sDone');
      if (doneBox) data.done = doneBox.checked;

      /* 改了名稱但沒手動改搜尋詞的話，把搜尋詞裡的舊店名換成新的。
         不這樣做的話，搜尋詞會一直留著當初解析出來的舊名字。 */
      if (name !== s.name && data.mapQuery === s.mapQuery && s.name && data.mapQuery.includes(s.name)) {
        data.mapQuery = data.mapQuery.replace(s.name, nameForMap(name)).replace(/\s{2,}/g, ' ').trim();
      }

      if (mode === 'pending') {
        // 只改確認卡上的那一筆，還沒寫進行程；你親手改過，就不再標「待確認」
        Object.assign(view.pending.items[index], data, { _nameUnsure: false });
        closeSheet();
        renderChat();
        return;
      }

      const targetDay = root.querySelector('#sDay') ? root.querySelector('#sDay').value : dayId;
      if (isNew) {
        addStop(editTripId, targetDay, data);
        view.dayId = targetDay;
        toast('已新增');
      } else {
        const res = updateStop(editTripId, dayId, stop.id, data, targetDay);
        if (res && res.moved) view.dayId = targetDay;
        toast('已更新');
      }
      closeSheet();
      if (isPocket) renderFind(); else renderPlan();
    };

    const del = root.querySelector('#sDelete');
    if (del) del.onclick = () => {
      if (!confirm(`確定要刪除「${s.name}」？`)) return;
      deleteStop(editTripId, dayId, stop.id);
      closeSheet();
      if (isPocket) renderFind(); else renderPlan();
      toast('已刪除');
    };
  });
}

/* ---------- 這一天的標題 ---------- */
function openDayForm() {
  const trip = currentTrip();
  const day = currentDay();
  if (!day) return;
  openSheet(`
    <h2>Day ${trip.days.indexOf(day) + 1} 設定</h2>
    <div class="field"><label>這天的主題</label>
      <input type="text" id="dTitle" value="${esc(day.title)}" placeholder="例如：早午餐＋逛街＋展覽"></div>
    <div class="field"><label>日期</label><input type="date" id="dDate" value="${esc(day.date)}"></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>取消</button>
      <button class="btn btn-primary" id="dSave">儲存</button>
    </div>
  `, root => {
    root.querySelector('[data-close]').onclick = closeSheet;
    root.querySelector('#dSave').onclick = () => {
      day.title = root.querySelector('#dTitle').value.trim();
      day.date = root.querySelector('#dDate').value;
      saveDB();
      closeSheet();
      renderPlan(); renderTrips();
      toast('已更新');
    };
  });
}

/* ---------- 設定 / 說明 ---------- */
function openMenu() {
  const theme = getTheme();
  openSheet(`
    <h2>設定與說明</h2>

    <h3>外觀</h3>
    <div class="seg-theme" id="themePick">
      <button type="button" data-t="auto" aria-pressed="${theme === 'auto'}">跟隨系統</button>
      <button type="button" data-t="light" aria-pressed="${theme === 'light'}">淺色</button>
      <button type="button" data-t="dark" aria-pressed="${theme === 'dark'}">深色</button>
    </div>

    <h3>跨裝置同步</h3>
    <div id="syncBox"></div>

    <h3>匯出行程手冊</h3>
    <p>把目前這一趟做成一份<strong>可以瀏覽、可以印成 PDF</strong> 的行程手冊。
      它是一個獨立的檔案，傳給同行的人，對方不用安裝任何東西就打得開。</p>
    <div class="sync-actions">
      <button class="btn btn-secondary" id="btnZineView" style="flex:1">👀 預覽</button>
      <button class="btn btn-secondary" id="btnZineSave">⬇ 下載</button>
    </div>
    <p class="note">開啟後右下角有「列印／存成 PDF」。手機上是分享 → 列印 → 兩指放大 → 存成 PDF。</p>

    <h3>備份你的資料</h3>
    <p>行程存在<strong>這台裝置的瀏覽器</strong>裡。清除瀏覽資料、換手機都會消失，記得定期匯出備份。</p>
    <button class="btn btn-secondary" id="btnExport" style="width:100%">⬇ 匯出備份檔</button>
    <button class="btn btn-secondary" id="btnCopyAll" style="width:100%; margin-top:8px">📋 複製全部資料到剪貼簿</button>
    <p class="note">在 iPhone 上，<strong>Safari 開的網頁</strong>和<strong>加到主畫面的 App</strong>
      是兩個分開的儲存空間，資料不會互通（這是 iOS 的設計，不是壞掉）。<br>
      要把資料搬過去：在有資料的那邊按「複製全部資料」，到另一邊貼進下面的匯入框。</p>

    <h3>匯入資料</h3>
    <p>兩種東西都可以貼進來：<br>
      ① 之前匯出的備份檔內容（會覆蓋現在全部資料）<br>
      ② Claude Code 幫你辨識截圖後給的行程資料</p>
    <div class="field"><textarea id="importText" class="tall" placeholder='把 JSON 整段貼進來，開頭是 { 結尾是 }'></textarea></div>
    <button class="btn btn-secondary" id="btnImport" style="width:100%">貼上並匯入</button>

    <h3>請 Claude 幫我排順序</h3>
    <p>App 自己排不出來（它不知道每家店在哪、也看不懂「賣完就收」）。
      按下面這顆，會把<strong>說明和這趟的資料一起複製</strong>，
      貼進 Claude App 問它就好；它回你的那段 JSON 再貼回上面的匯入框。</p>
    <button class="btn btn-secondary" id="btnPlanPrompt" style="width:100%">🤖 複製「幫我排順序」給 Claude</button>
    <p class="note">只會換掉這一趟，其他旅程不受影響。</p>

    <h3>截圖怎麼變成行程？</h3>
    <p>在 Claude Code 把截圖丟給它，說「<code>加行程</code>」，它會回你一段資料，複製後貼到上面的匯入框即可。</p>

    <h3>貼文字的訣竅</h3>
    <ul>
      <li>店名、地址、營業時間、電話一起貼，認得最準</li>
      <li>一次貼好幾家時，<strong>每家之間空一行</strong></li>
      <li>時間寫在最前面（<code>19:30 火星咖啡…</code>）才會被當成到訪時間</li>
      <li>寫「已訂位」「備案」會自動標記</li>
      <li>解析難免猜錯，加入前的確認卡上可以逐筆修改</li>
      <li>寫了日期（<code>10/18</code>）會自動排到那一天，不用再選</li>
      <li><code>11:40台中出發 12:17到台南</code> 會自動拆成出發、抵達兩筆</li>
    </ul>

    <h3>打勾與口袋清單</h3>
    <p>行程左邊的 <strong>✓</strong> 是「這次有去成」。旅程結束後<strong>沒打勾</strong>的，
      會自動收進上方 🔍 的<strong>口袋清單</strong>，依地區分好（台南／台北…），
      下次規劃時按 ＋ 就能排進新旅程。</p>

    <p class="note" style="margin-top:18px; text-align:center">目前版本：${APP_VERSION}</p>
    <div class="sheet-actions"><button class="btn btn-primary" data-close>關閉</button></div>
  `, root => {
    root.querySelector('[data-close]').onclick = closeSheet;
    bindPick(root, '#themePick', 'data-t', v => { setTheme(v); });
    renderSyncBox();

    const zineTrip = () => currentTrip() || visibleTrips()[0];
    root.querySelector('#btnZineView').onclick = () => {
      const t = zineTrip();
      if (!t) { toast('還沒有任何旅程'); return; }
      if (!zinePreview(t)) toast('瀏覽器擋了新分頁，改用「下載」');
    };
    root.querySelector('#btnZineSave').onclick = () => {
      const t = zineTrip();
      if (!t) { toast('還沒有任何旅程'); return; }
      zineDownload(t);
      toast('已下載，雙擊就能打開');
    };

    root.querySelector('#btnExport').onclick = () => {
      exportJSON();
      toast('已下載備份檔');
    };

    // 搬家用：不下載檔案，直接複製成文字，到另一邊貼上就好
    root.querySelector('#btnCopyAll').onclick = async () => {
      const text = JSON.stringify({ type: 'backup', version: 2, trips: DB.trips });
      try {
        await navigator.clipboard.writeText(text);
        toast('已複製，到另一邊貼進匯入框');
      } catch (e) {
        // 有些瀏覽器不給程式寫剪貼簿 —— 退而求其次，填進匯入框讓她自己全選複製
        const box = root.querySelector('#importText');
        box.value = text;
        box.focus(); box.select();
        toast('無法自動複製，請長按這個框選「全選 → 拷貝」');
      }
    };

    root.querySelector('#btnPlanPrompt').onclick = copyPlanPrompt;

    root.querySelector('#btnImport').onclick = () => {
      const text = root.querySelector('#importText').value.trim();
      if (!text) { toast('請先貼上資料'); return; }
      const res = parseImportText(text);

      if (res.kind === 'error') { alert(res.error); return; }

      if (res.kind === 'trip') {
        const old = getTrip(res.trip.id);
        const what = old ? `用新版本取代「${old.name}」這一趟` : `新增「${res.trip.name}」這一趟`;
        if (!confirm(`${what}。\n其他旅程不受影響，確定嗎？`)) return;
        const t = importTrip(res.trip);
        closeSheet();
        view.tripId = t.id;
        view.dayId = t.days[0] ? t.days[0].id : null;
        renderTrips(); renderPlan(); go('plan');
        toast('已更新這趟行程');
        return;
      }

      if (res.kind === 'backup') {
        if (!confirm(`這是一份完整備份（${res.trips.length} 趟旅程）。\n匯入會覆蓋現在全部資料，確定嗎？`)) return;
        importBackup(res.trips);
        closeSheet();
        go('trips'); renderTrips();
        toast(`已還原 ${res.trips.length} 趟旅程`);
        return;
      }

      // 一批景點 → 丟進確認卡，跟貼文字走同一條路
      if (!currentTrip()) { alert('請先進入一趟旅程，再匯入景點。'); return; }
      const tripNow = currentTrip();
      const items = res.stops.map(s => Object.assign(
        { time: '待定', note: '', type: 'sight', mapQuery: '', booked: false, alt: false },
        s,
        { _on: true, _dayId: dayIdForDate(tripNow, s.date ? parseYmdish(s.date) : null) }
      ));
      view.pending = { items };
      closeSheet();
      go('add');
      pushMsg({ role: 'me', text: `（匯入 ${items.length} 筆資料）` });
      pushMsg({ role: 'bot', card: view.pending });
    };
  });
}

/* ---------- 請 Claude 幫忙排順序 ----------
   App 自己排不出順序：它沒有每家店的座標，也看不懂「賣完就收」這種話。
   但這些資訊其實都在備註裡，交給 Claude 讀最快。
   這裡做的事很單純：把「要怎麼排」的說明和這趟的資料一起複製起來，
   在手機上貼進 Claude App 就好，不用自己打一長串。 */
const PLAN_PROMPT = `我在用一個行程 App，想請你幫我排這趟旅程的順序。

排的時候請考慮：
1. 公休日最優先 —— 備註裡的「週二休」「週一定休」要對照那天是週幾，不要排在公休日
2. 營業時間 —— 「15:00-售完」「13:00-甜點售完」這種要排早一點，太晚去就沒了
3. 同一區的串在一起（看 mapQuery 裡的地址），不要一天來回跑
4. 正餐排 11:30-13:30、18:00-20:00，咖啡甜點和逛街塞中間
5. booked 是 true 的先固定住，其他繞著它排
6. alt 是 true 的是備案，排在那天最後面就好

請把每一筆放到合適的那一天，並填上 time（24 小時制，例如 "09:30"）。
除了 time 和「放在哪一天」之外，其他欄位（id、name、note、mapQuery、link、booked、alt、done）
請原封不動，不要改字、不要刪、不要自己補沒寫過的資訊。

最後用一個 json 程式碼區塊輸出完整結果，格式跟我貼給你的一模一樣
（最外層是 {"type":"trip","trip":{...}}），我要整段複製貼回 App。
JSON 之外再用幾句話說明你為什麼這樣排，還有哪些地方要我自己確認。

以下是我的行程資料：`;

/** 這趟的資料 + 提示詞，一起複製 */
async function copyPlanPrompt() {
  const trip = currentTrip() || visibleTrips()[0];
  if (!trip) { toast('還沒有任何旅程'); return; }
  const text = PLAN_PROMPT + '\n\n' + JSON.stringify({ type: 'trip', trip }, null, 1);
  try {
    await navigator.clipboard.writeText(text);
    toast(`已複製「${trip.name}」，貼進 Claude App 就好`);
  } catch (e) {
    const box = document.querySelector('#importText');
    if (box) { box.value = text; box.focus(); box.select(); }
    toast('無法自動複製，請長按這個框選「全選 → 拷貝」');
  }
}

/* ============================================================
   四之二、跨裝置同步的介面

   同步本身在 sync.js，這裡只管「看起來怎麼樣、按下去做什麼」。
   ============================================================ */

const SYNC_LABEL = {
  off: '未開啟', connecting: '連線中…', on: '同步中', error: '連線有問題'
};

/** 標題列那朵雲：一眼看得出現在是不是連著的 */
function renderSyncBadge() {
  const btn = $('#btnSync');
  btn.hidden = sync.state === 'off';
  btn.textContent = sync.state === 'on' ? '☁' : (sync.state === 'connecting' ? '⟳' : '⚠');
  btn.className = 'icon-btn sync-' + sync.state;
  btn.setAttribute('aria-label', '同步狀態：' + SYNC_LABEL[sync.state]);
}

/** 設定面板裡那一塊（面板沒開就什麼都不用做） */
function renderSyncBox() {
  const box = document.querySelector('#syncBox');
  if (!box) return;

  if (sync.state === 'off') {
    box.innerHTML = `
      <p>開啟之後，手機、電腦、主畫面 App 看到的會是<strong>同一份資料</strong>，改了馬上同步。
         代碼就是鑰匙，打同一組代碼的人看到同一份資料，所以<strong>不要公開貼出去</strong>。</p>
      <div class="field">
        <label>同步代碼</label>
        <input type="text" id="syncCode" placeholder="至少 8 個字，英數與 - _"
               autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="text">
      </div>
      <div class="sync-actions">
        <button class="btn btn-primary" id="syncGo" style="flex:1">開始同步</button>
        <button class="btn btn-secondary" id="syncGen">幫我產一組</button>
      </div>
      <p class="note">第一次開：這台的旅程會被上傳。之後在另一台打同一組代碼，就會全部出現。</p>`;
  } else {
    const err = sync.state === 'error';
    box.innerHTML = `
      <p class="sync-state sync-${sync.state}">${err ? '⚠' : (sync.state === 'on' ? '☁' : '⟳')}
         ${esc(SYNC_LABEL[sync.state])}${sync.message ? '：' + esc(sync.message) : ''}</p>
      <div class="field">
        <label>目前的同步代碼</label>
        <input type="text" id="syncCodeShow" value="${esc(sync.code || '')}" readonly>
      </div>
      <div class="sync-actions">
        <button class="btn btn-secondary" id="syncShare" style="flex:1">🔗 複製同步連結</button>
        <button class="btn btn-secondary" id="syncOff">停止同步</button>
      </div>
      <p class="note">把連結傳給同行的人，他點開就會看到同一份行程，也可以一起編輯。<br>
        停止同步只是這台不再連線，<strong>資料會留著</strong>，雲端那份也不會刪。</p>`;
  }

  // --- 綁事件 ---
  const go = box.querySelector('#syncGo');
  if (go) {
    const input = box.querySelector('#syncCode');
    go.onclick = async () => {
      go.disabled = true;
      const ok = await syncConnect(input.value);
      go.disabled = false;
      toast(ok ? '連上了，正在同步' : (sync.message || '連線失敗'));
    };
    box.querySelector('#syncGen').onclick = () => {
      input.value = syncMakeCode();
      input.focus();
      toast('產好了，記得抄下來或等一下複製連結');
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') go.click(); });
  }

  const share = box.querySelector('#syncShare');
  if (share) {
    share.onclick = async () => {
      const url = syncShareUrl();
      try {
        await navigator.clipboard.writeText(url);
        toast('連結複製好了');
      } catch (e) {
        // 擋了剪貼簿就退回「選起來讓你自己複製」
        const show = box.querySelector('#syncCodeShow');
        show.value = url; show.focus(); show.select();
        toast('請長按選「拷貝」');
      }
    };
    box.querySelector('#syncOff').onclick = () => {
      if (!confirm('停止同步？這台的資料會留著，只是不再跟其他裝置互通。')) return;
      syncDisconnect(true);
      toast('已停止同步');
    };
  }
}

/* 同步層的兩個回呼：狀態變了更新介面、雲端資料變了重畫 */
sync.onState = () => { renderSyncBadge(); renderSyncBox(); };
sync.onRemote = () => {
  renderTrips();
  if (view.screen === 'plan') renderPlan();
  if (view.screen === 'find') renderFind();
};

/* ============================================================
   四之三、旅程盤點

   旅程結束後走一次：一次勾完哪些去成了，
   沒去成的就自動留在口袋清單裡（依縣市分好）等下次撈。
   ============================================================ */

function openWrapSheet(tripId) {
  const trip = getTrip(tripId);
  if (!trip) return;
  const groups = wrapCandidates(trip);
  const total = groups.reduce((n, g) => n + g.stops.length, 0);
  const transit = trip.days.reduce((n, d) => n + d.stops.filter(s => s.type === 'transit').length, 0);

  if (!total) { toast('這趟沒有可以盤點的行程'); return; }

  // 一份暫存的勾選狀態，按「完成盤點」才真的寫進去
  const picked = new Set();
  groups.forEach(g => g.stops.forEach(s => { if (s.done) picked.add(s.id); }));

  openSheet(`
    <h2>盤點「${esc(trip.name)}」</h2>
    <p>哪些真的去成了？勾起來的算去過，<strong>沒勾的會留在口袋清單</strong>，下次規劃時撈得回來。</p>
    <div class="wrap-count" id="wrapCount"></div>
    <div class="wrap-list" id="wrapList">
      ${groups.map(g => `
        <section class="wrap-day">
          <header>
            <h4>Day ${g.dayIdx + 1}　${esc(formatDateLabel(g.day.date))}</h4>
            <button type="button" class="link-btn" data-allday="${g.dayIdx}">這天全勾</button>
          </header>
          ${g.stops.map(st => `
            <label class="wrap-row">
              <input type="checkbox" data-pick="${esc(st.id)}" ${st.done ? 'checked' : ''}>
              <span class="wrap-name">${TYPE_ICONS[st.type] || '📍'} ${esc(st.name)}</span>
              <span class="wrap-time">${esc(st.time || '')}</span>
            </label>`).join('')}
        </section>`).join('')}
    </div>
    ${transit ? `<p class="note">交通 ${transit} 筆（高鐵、車站）已自動算成去過，不用勾。</p>` : ''}
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>取消</button>
      <button class="btn btn-primary" id="wrapGo">完成盤點</button>
    </div>
  `, root => {
    const paint = () => {
      root.querySelector('#wrapCount').innerHTML =
        `<span class="ok">去了 ${picked.size}</span><span class="no">沒去成 ${total - picked.size}</span>`;
      groups.forEach(g => {
        const all = g.stops.every(st => picked.has(st.id));
        const btn = root.querySelector(`[data-allday="${g.dayIdx}"]`);
        if (btn) btn.textContent = all ? '這天全不勾' : '這天全勾';
      });
    };
    paint();

    root.querySelector('#wrapList').addEventListener('change', e => {
      const box = e.target.closest('[data-pick]');
      if (!box) return;
      const id = box.getAttribute('data-pick');
      if (box.checked) picked.add(id); else picked.delete(id);
      paint();
    });

    root.querySelector('#wrapList').addEventListener('click', e => {
      const btn = e.target.closest('[data-allday]');
      if (!btn) return;
      e.preventDefault();
      const g = groups[+btn.getAttribute('data-allday')];
      const all = g.stops.every(st => picked.has(st.id));
      g.stops.forEach(st => { if (all) picked.delete(st.id); else picked.add(st.id); });
      root.querySelectorAll('[data-pick]').forEach(b => { b.checked = picked.has(b.getAttribute('data-pick')); });
      paint();
    });

    root.querySelector('[data-close]').onclick = closeSheet;
    root.querySelector('#wrapGo').onclick = () => {
      const res = wrapTrip(trip.id, [...picked]);
      renderTrips(); renderPlan();
      showWrapResult(trip, res);
    };
  });
}

/** 盤點完的結算畫面：沒去成的依縣市列出來 */
function showWrapResult(trip, res) {
  const regions = Object.keys(res.byRegion).sort((a, b) => res.byRegion[b] - res.byRegion[a]);
  openSheet(`
    <h2>盤點完成</h2>
    <div class="wrap-count big">
      <span class="ok">去了 ${res.done}</span><span class="no">沒去成 ${res.undone}</span>
    </div>
    ${res.undone ? `
      <p>這 ${res.undone} 家已經收進<strong>口袋清單</strong>，依縣市分好了：</p>
      <div class="wrap-regions">
        ${regions.map(r => `<span class="rg-chip">${esc(r)} <b>${res.byRegion[r]}</b></span>`).join('')}
      </div>
      <p class="note">它們還留在「${esc(trip.name)}」的紀錄裡（以後查得到、匯出的手冊也不會缺），
        只是同時出現在口袋清單。下次規劃時按 ＋ 就能排進新旅程。</p>`
      : '<p>全部都去到了，漂亮。🎉</p>'}
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-close>關閉</button>
      ${res.undone ? '<button class="btn btn-primary" id="wrapToPocket">看口袋清單</button>' : ''}
    </div>
  `, root => {
    root.querySelector('[data-close]').onclick = closeSheet;
    const go2 = root.querySelector('#wrapToPocket');
    if (go2) go2.onclick = () => {
      closeSheet();
      view.find = { mode: 'pocket', q: '', region: '全部', includeActive: false };
      go('find');
    };
  });
}

/* ============================================================
   五、畫面切換
   ============================================================ */
function go(screen) {
  view.screen = screen;
  $('#scTrips').hidden = screen !== 'trips';
  $('#scPlan').hidden = screen !== 'plan';
  $('#scAdd').hidden = screen !== 'add';
  $('#scFind').hidden = screen !== 'find';
  $('#composer').hidden = screen !== 'add';
  $('#tabBar').hidden = screen === 'trips' || screen === 'find';
  $('#btnBack').hidden = screen === 'trips';
  $('#btnFind').hidden = screen === 'find';
  $('#tabPlan').setAttribute('aria-selected', String(screen === 'plan'));
  $('#tabAdd').setAttribute('aria-selected', String(screen === 'add'));

  const trip = currentTrip();
  if (screen === 'trips') {
    $('#barTitle').textContent = '我的旅程';
  } else if (screen === 'find') {
    $('#barTitle').textContent = '搜尋與口袋清單';
  } else if (trip) {
    $('#barTitle').innerHTML = `${esc(trip.emoji || '')} ${esc(trip.name)}<span class="sub">${esc(formatDateLabel(trip.dateStart))} 起</span>`;
  }
  if (screen === 'add') { renderChat(); setTimeout(autoGrow, 0); }
  if (screen === 'find') renderFind();
}

function openTrip(tripId) {
  view.tripId = tripId;
  DB.activeTripId = tripId;
  saveDB();
  const trip = currentTrip();
  view.dayId = trip && trip.days[0] ? trip.days[0].id : null;
  view.chat = [];
  view.pending = null;
  releaseShots();
  renderPlan();
  go('plan');
}

/* ============================================================
   六、事件綁定
   ============================================================ */

// 旅程列表
$('#tripList').addEventListener('click', e => {
  const open = e.target.closest('[data-open]');
  const edit = e.target.closest('[data-edit]');
  if (edit) { openTripForm(edit.getAttribute('data-edit')); return; }
  if (open) { openTrip(open.getAttribute('data-open')); return; }
  const wrap = e.target.closest('[data-wrap]');
  if (wrap) { openWrapSheet(wrap.getAttribute('data-wrap')); return; }
  if (e.target.closest('#btnNewTrip')) openTripForm(null);
});
$('#tripList').addEventListener('keydown', e => {
  const open = e.target.closest('[data-open]');
  if (open && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTrip(open.getAttribute('data-open')); }
});

// 天數 tabs
$('#dayTabs').addEventListener('click', e => {
  const tab = e.target.closest('[data-day]');
  if (!tab) return;
  view.dayId = tab.getAttribute('data-day');
  renderPlan();
});

// 行程頁的各種按鈕
$('#dayView').addEventListener('click', e => {
  const trip = currentTrip();
  const day = currentDay();
  if (!trip || !day) return;

  const doneBtn = e.target.closest('[data-done]');
  if (doneBtn) {
    const on = toggleDone(trip.id, day.id, doneBtn.getAttribute('data-done'));
    renderPlan();
    toast(on ? '打勾了 ✓' : '取消打勾，之後會出現在口袋清單');
    return;
  }
  if (e.target.closest('#btnWrap')) { openWrapSheet(trip.id); return; }
  if (e.target.closest('#btnSortMode') || e.target.closest('#btnSortDone')) {
    view.sortMode = !view.sortMode;
    renderPlan();
    if (view.sortMode) toast('整列按住就可以拖');
    return;
  }
  if (e.target.closest('#btnSplitTransit')) {
    const targets = splittableStops(day).map(s => s.id);
    let made = 0;
    targets.forEach(id => { made += splitTransitStop(trip.id, day.id, id); });
    renderPlan();
    toast(made ? `已拆成 ${made} 筆` : '這次沒有可以拆的');
    return;
  }
  if (e.target.closest('#btnSortTime')) {
    sortDayByTime(trip.id, day.id);
    renderPlan();
    toast('已依時間排好');
    return;
  }

  const gal = e.target.closest('[data-gallery]');
  if (gal) { openGallery(gal.getAttribute('data-gallery')); return; }

  const editStop = e.target.closest('[data-edit-stop]');
  if (editStop) {
    const stop = day.stops.find(s => s.id === editStop.getAttribute('data-edit-stop'));
    if (stop) openStopForm({ mode: 'db', stop, dayId: day.id });
    return;
  }
  if (e.target.closest('#btnAddStop')) { openStopForm({ mode: 'db', stop: null, dayId: day.id }); return; }
  if (e.target.closest('#btnEditDay')) { openDayForm(); return; }
  if (e.target.closest('#btnAddDay')) {
    const d = addDay(trip.id);
    view.dayId = d.id;
    renderPlan(); renderTrips();
    toast(`已加一天（Day ${trip.days.length}）`);
    return;
  }
  if (e.target.closest('#btnDelDay')) {
    const idx = trip.days.indexOf(day);
    if (day.stops.length && !confirm(`Day ${idx + 1} 裡還有 ${day.stops.length} 筆行程，刪除後就沒了。確定嗎？`)) return;
    deleteDay(trip.id, day.id);
    view.dayId = null;
    renderPlan(); renderTrips();
    toast('已刪除這天');
    return;
  }
  const routeBtn = e.target.closest('[data-route]');
  if (routeBtn) {
    const segs = routeSegments(day);
    const seg = segs[+routeBtn.getAttribute('data-route')];
    if (!seg) return;
    if (segs.length > 1) toast(`這段 ${seg.length} 個點（Google 一次最多 11 個）`);
    window.open(buildRouteUrl(seg), '_blank', 'noopener');
  }
});

// 確認卡上的操作
$('#chatList').addEventListener('click', e => {
  // 點截圖 → 全螢幕，比較好長按取字
  const shot = e.target.closest('.shot');
  if (shot) { openViewer(shot.getAttribute('src')); return; }

  // 取字引導卡：切換系統、貼上解析
  const os = e.target.closest('[data-os]');
  if (os) { view.guideOS = os.getAttribute('data-os'); renderChat(); return; }
  if (e.target.closest('[data-paste]')) { pasteAndParse(); return; }

  const fix = e.target.closest('[data-fix]');
  if (fix) {
    e.preventDefault();
    const i = +fix.getAttribute('data-fix');
    openStopForm({ mode: 'pending', stop: view.pending.items[i], index: i });
    return;
  }
  const commit = e.target.closest('[data-commit]');
  if (commit) {
    const sel = $('#chatList').querySelector('[data-target-day]');
    commitPending(sel ? sel.value : view.dayId);
  }
});
$('#chatList').addEventListener('change', e => {
  const pick = e.target.closest('[data-pick]');
  if (!pick || !view.pending) return;
  view.pending.items[+pick.getAttribute('data-pick')]._on = pick.checked;
  renderChat();
});

// 輸入區
$('#btnSend').addEventListener('click', handleSend);
$('#msgInput').addEventListener('input', autoGrow);
// 手機上 Enter 要能換行（貼多筆資料靠換行），所以只有滑鼠裝置按 Enter 才送出
const isTouch = window.matchMedia('(pointer: coarse)').matches;
$('#msgInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !isTouch) { e.preventDefault(); handleSend(); }
});
/* --- 截圖的三種進入方式：按鈕選檔、直接貼上、桌機拖曳 --- */
$('#btnPic').addEventListener('click', () => $('#filePic').click());
$('#filePic').addEventListener('change', e => {
  if (e.target.files && e.target.files[0]) showImage(e.target.files[0]);
  e.target.value = '';       // 清掉才能連續選同一張圖
});
// 在輸入框直接貼上圖片（電腦剪下畫面、手機複製圖片都算）
$('#msgInput').addEventListener('paste', e => {
  const item = Array.from(e.clipboardData ? e.clipboardData.items : [])
    .find(i => i.type.startsWith('image/'));
  if (!item) return;         // 貼的是文字就照原本的行為
  e.preventDefault();
  showImage(item.getAsFile());
});
// 桌機把圖拖進對話區
const chatBox = $('#scAdd');
['dragenter', 'dragover'].forEach(ev => chatBox.addEventListener(ev, e => {
  e.preventDefault(); $('#chatList').classList.add('drop-on');
}));
['dragleave', 'drop'].forEach(ev => chatBox.addEventListener(ev, e => {
  if (ev === 'dragleave' && chatBox.contains(e.relatedTarget)) return;
  $('#chatList').classList.remove('drop-on');
}));
chatBox.addEventListener('drop', e => {
  e.preventDefault();
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) showImage(f);
});

$('#chips').innerHTML = CHIPS.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('');
$('#chips').addEventListener('click', e => {
  if (!e.target.classList.contains('chip')) return;
  const t = $('#msgInput');
  // 第一顆和第三顆只是說明，不要真的填進去
  if (e.target.textContent.startsWith('貼一段') || e.target.textContent.startsWith('一次貼')) {
    t.focus(); return;
  }
  t.value = e.target.textContent;
  autoGrow(); t.focus();
});

// 查店名：記住按的是哪一筆（不擋連結，讓它照常打開地圖 / IG）
document.addEventListener('click', e => {
  const a = e.target.closest('[data-lookup]');
  if (!a) return;
  view.lookupIndex = +a.getAttribute('data-lookup');
  view.lookupAt = Date.now();
});
// 切回 App 的兩種訊號：手機是「畫面重新出現」，電腦是「分頁重新取得焦點」
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') onReturnFromLookup();
});
window.addEventListener('focus', onReturnFromLookup);

// 分頁與返回
$('#tabPlan').onclick = () => go('plan');
$('#tabAdd').onclick = () => go('add');
$('#btnBack').onclick = () => {
  // 從搜尋頁返回：如果本來就在某趟旅程裡，退回那趟；否則回列表
  if (view.screen === 'find' && currentTrip()) { renderPlan(); go('plan'); return; }
  renderTrips(); go('trips');
};
$('#btnFind').onclick = () => go('find');

/* --- 搜尋 / 口袋清單頁的操作 --- */
let findTimer = null;
$('#findInput').addEventListener('input', e => {
  view.find.q = e.target.value;
  // 每打一個字就重畫會卡，等手停下來再畫
  clearTimeout(findTimer);
  findTimer = setTimeout(renderFind, 160);
});
function paintFindMode() {
  $('#findMode').querySelectorAll('button').forEach(x =>
    x.setAttribute('aria-pressed', String(x.getAttribute('data-m') === view.find.mode)));
}
$('#findMode').addEventListener('click', e => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  view.find.mode = b.getAttribute('data-m');
  view.find.region = '全部';
  paintFindMode();
  renderFind();
});
$('#btnPocketAdd').onclick = openPocketAdd;
// 點標籤 = 在搜尋框打那個字；點已經亮著的那顆就取消
$('#findTags').addEventListener('click', e => {
  const b = e.target.closest('[data-tag]');
  if (!b) return;
  const tag = b.getAttribute('data-tag');
  view.find.q = view.find.q.trim() === tag ? '' : tag;
  view.find.region = '全部';
  $('#findInput').value = view.find.q;
  renderFind();
});
$('#findRegions').addEventListener('click', e => {
  const b = e.target.closest('[data-rg]');
  if (!b) return;
  view.find.region = b.getAttribute('data-rg');
  renderFind();
});
$('#findList').addEventListener('click', e => {
  const fdone = e.target.closest('[data-fdone]');
  if (fdone) {
    const [tid, did, sid] = fdone.getAttribute('data-fdone').split('|');
    const on = toggleDone(tid, did, sid);
    renderFind();
    if (view.tripId === tid) renderPlan();
    if (on) {
      toastUndo('標記成去過了，從清單收起來', () => {
        toggleDone(tid, did, sid);
        renderFind();
        if (view.tripId === tid) renderPlan();
        toast('已復原，放回清單了');
      });
    } else {
      toast('取消完成');
    }
    return;
  }
  const jump = e.target.closest('[data-jump]');
  if (jump) { jumpToStop(...jump.getAttribute('data-jump').split('|')); return; }
  const add = e.target.closest('[data-pocket]');
  if (add) { openPocketPicker(...add.getAttribute('data-pocket').split('|')); return; }
});
$('#findList').addEventListener('change', e => {
  if (e.target.id !== 'incActive') return;
  view.find.includeActive = e.target.checked;
  view.find.region = '全部';
  renderFind();
});
$('#btnMenu').onclick = openMenu;
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  // 大圖疊在最上層，先關它；沒有大圖才關面板
  if (document.querySelector('.viewer')) closeViewer();
  else closeSheet();
});

/* ============================================================
   七、啟動
   ============================================================ */
loadDB();
setTheme(getTheme());
renderTrips();
go('trips');

// 之前設過同步代碼（或網址帶著 ?c=）就自動接回去
$('#btnSync').onclick = openMenu;
syncAutoStart();

/* 註冊 Service Worker：出門沒網路也打得開。
   路徑一定要用相對路徑 —— GitHub Pages 放在 /trip-app/ 子目錄下，
   寫成 '/sw.js' 會找不到檔案。 */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // 本來就有舊版在管這個頁面，才需要在換版時重新整理；第一次安裝不用
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;

  // 新版 Service Worker 接手的那一刻，自動重新整理一次，畫面才會換成新版
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(reg => {
        // 手機上 App 常常只是「切到背景又切回來」而不是重開，
        // 所以每次回到畫面時也主動問一次有沒有新版
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch(err => console.log('SW 註冊失敗（本機開發時很正常）', err));
  });
}
