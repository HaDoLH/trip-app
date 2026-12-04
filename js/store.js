/* ============================================================
   store.js — 資料層
   這一層只管「資料怎麼存、怎麼改」，完全不碰畫面。
   就像印刷廠的原稿庫：畫面（app.js）要什麼就來拿，改完再放回去。
   ============================================================ */

/* ---------- localStorage 安全存取 ----------
   瀏覽器的 localStorage 不保證存得住：無痕視窗、App 內嵌瀏覽器、
   使用者關閉網站資料，都會直接丟出錯誤。
   所以包一層 try/catch，讀不到就當作沒有，不讓整支程式當掉。      */
const safeStorage = {
  get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch (e) {} }
};

const STORE_KEY = 'trip_app_v2';      // 新版資料
const OLD_KEY = 'tainan_itinerary';   // 網頁版 Claude 舊版資料（只讀不刪）
const THEME_KEY = 'trip_app_theme';   // 深色 / 淺色偏好

/* ---------- 小工具 ---------- */

/** 產生一組不會重複的 id：時間戳 + 亂數 */
function uid(prefix = 's') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const pad2 = n => String(n).padStart(2, '0');

/** Date 物件 → '2026-04-24' 這種字串（存檔一律用這個格式，才排得了序） */
function toYmd(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** '2026-04-24' → Date 物件。
    注意：不能直接 new Date('2026-04-24')，那會被當成「格林威治時間的午夜」，
    在台灣時區會變成前一天早上 8 點，日期就少一天。所以拆開來自己組。 */
function fromYmd(str) {
  const [y, m, d] = String(str).split('-').map(Number);
  return new Date(y, m - 1, d);
}

const WEEK_TXT = ['日', '一', '二', '三', '四', '五', '六'];

/** '2026-04-24' → '4/24 週五'（畫面上顯示用） */
function formatDateLabel(ymdStr) {
  if (!ymdStr) return '';
  const d = fromYmd(ymdStr);
  if (isNaN(d)) return ymdStr;
  return `${d.getMonth() + 1}/${d.getDate()} 週${WEEK_TXT[d.getDay()]}`;
}

/** 算兩個日期之間共有幾天（含頭含尾） */
function daysBetween(startYmd, endYmd) {
  const a = fromYmd(startYmd), b = fromYmd(endYmd);
  if (isNaN(a) || isNaN(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

/* ---------- 顏色：由旅程主題色推算每一天的顏色 ----------
   同一趟旅程的各天，用「同色系但色相稍微轉一點」的做法，
   看起來會是一整套，而不是各自為政的雜色。
   （就像同一個品牌的延伸色，不是隨便挑四個顏色）           */

/** #C05020 → {h, s, l}。HSL 比 RGB 好操作：h 是色相角度、s 彩度、l 明度 */
function hexToHsl(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

/**
 * 第 index 天該用什麼顏色。
 * 每往後一天，色相轉 26 度、明度微調，四天下來是一組漸變的同家族色。
 */
function dayColor(tripColor, index) {
  const { h, s, l } = hexToHsl(tripColor || '#C05020');
  const hue = (h + index * 26 + 360) % 360;
  const sat = Math.min(72, Math.max(38, s));
  const lig = Math.min(58, Math.max(38, l + (index % 2 === 0 ? 0 : 5)));
  return `hsl(${Math.round(hue)} ${Math.round(sat)}% ${Math.round(lig)}%)`;
}

/** 這個底色上該放黑字還是白字（用亮度判斷，跟印刷選反白同個道理） */
function inkOn(color) {
  let r, g, b;
  if (color.startsWith('#')) {
    const n = parseInt(color.slice(1), 16);
    r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
  } else {
    // hsl(...) 的情況，交給瀏覽器算：畫一個 1px 的點再讀回顏色
    const probe = document.createElement('canvas').getContext('2d');
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  }
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#1A1916' : '#FFFFFF';
}

/* ============================================================
   資料存取
   ============================================================ */

/** 全部資料。畫面層直接讀這個物件 */
let DB = { version: 2, activeTripId: null, trips: [] };

function saveDB() {
  const ok = safeStorage.set(STORE_KEY, JSON.stringify(DB));
  if (!ok) console.warn('存檔失敗：瀏覽器不允許寫入 localStorage');
  // 有開跨裝置同步的話，順便把改動送上雲端（沒開就什麼都不會發生）
  if (typeof syncQueuePush === 'function') syncQueuePush();
  return ok;
}

/**
 * 把網頁版 Claude 的舊資料（只有天、沒有旅程）包成一趟旅程。
 * 舊 key 不刪，萬一新版出問題還救得回來。
 */
function migrateOldData(oldDays) {
  const dateMap = ['2026-04-24', '2026-04-25', '2026-04-26', '2026-04-27'];
  return {
    id: 'trip-tainan',
    name: '台南四日遊',
    emoji: '🏮',
    color: '#C05020',
    dateStart: dateMap[0],
    dateEnd: dateMap[3],
    note: '從舊版自動搬移',
    stay: null,
    days: oldDays.map((d, i) => ({
      id: d.id || uid('day'),
      date: dateMap[i] || '',
      title: d.title || '',
      stops: d.stops || []
    }))
  };
}

/** App 啟動時呼叫一次 */
/**
 * v27 的口袋收藏用了 Firestore 不收的 id，這裡幫已經存過東西的人改名。
 * 兩邊都有的話就合併，不會弄丟任何一筆。
 */
function migratePocketId() {
  const old = DB.trips.find(t => t.id === POCKET_OLD_ID);
  if (!old) return false;
  const cur = DB.trips.find(t => t.id === POCKET_TRIP_ID);
  const oldStops = old.days.reduce((all, d) => all.concat(d.stops), []);
  if (cur) {
    cur.days[0].stops = oldStops.concat(cur.days[0].stops);
    DB.trips = DB.trips.filter(t => t !== old);
  } else {
    old.id = POCKET_TRIP_ID;
    old.days = [{ id: POCKET_DAY_ID, date: '', title: '', stops: oldStops }];
  }
  if (DB.activeTripId === POCKET_OLD_ID) DB.activeTripId = null;
  return true;
}

function loadDB() {
  // 1. 先找新版資料
  const raw = safeStorage.get(STORE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.trips)) {
        DB = parsed;
        if (!DB.trips.some(t => t.id === DB.activeTripId)) DB.activeTripId = null;
        if (migratePocketId()) saveDB();
        return DB;
      }
    } catch (e) { console.warn('新版資料讀取失敗，改用預設資料', e); }
  }

  // 2. 沒有新版 → 找舊版來搬家
  const old = safeStorage.get(OLD_KEY);
  if (old) {
    try {
      const oldDays = JSON.parse(old);
      if (Array.isArray(oldDays) && oldDays.length) {
        DB = { version: 2, activeTripId: null, trips: [migrateOldData(oldDays)] };
        saveDB();
        return DB;
      }
    } catch (e) { console.warn('舊版資料搬移失敗', e); }
  }

  // 3. 都沒有 → 用範例資料
  DB = {
    version: 2,
    activeTripId: null,
    trips: JSON.parse(JSON.stringify(typeof SAMPLE_TRIPS !== 'undefined' ? SAMPLE_TRIPS : []))
  };
  saveDB();
  return DB;
}

/* ---------- 旅程 CRUD ---------- */

const getTrip = id => DB.trips.find(t => t.id === id) || null;
const getDay = (trip, dayId) => (trip ? trip.days.find(d => d.id === dayId) : null) || null;

/**
 * 新增一趟旅程。依起訖日自動生成 Day 1～N，日期自動帶入。
 */
function createTrip({ name, emoji, color, dateStart, dateEnd, note }) {
  const total = daysBetween(dateStart, dateEnd);
  const days = [];
  for (let i = 0; i < total; i++) {
    const d = fromYmd(dateStart);
    d.setDate(d.getDate() + i);
    days.push({ id: uid('day'), date: toYmd(d), title: '', stops: [] });
  }
  const trip = {
    id: uid('trip'),
    name: name || '未命名旅程',
    emoji: emoji || '✈️',
    color: color || '#C05020',
    dateStart, dateEnd,
    note: note || '',
    stay: null,
    days
  };
  DB.trips.push(trip);
  saveDB();
  return trip;
}

/**
 * 更新旅程基本資料。若日期區間有變，天數跟著增減：
 * 變多 → 後面補空白天；變少 → 砍掉的那幾天，行程併到最後一天，不會憑空消失。
 */
function updateTrip(tripId, patch) {
  const trip = getTrip(tripId);
  if (!trip) return null;
  const dateChanged =
    (patch.dateStart && patch.dateStart !== trip.dateStart) ||
    (patch.dateEnd && patch.dateEnd !== trip.dateEnd);

  Object.assign(trip, patch);

  if (dateChanged) {
    const total = daysBetween(trip.dateStart, trip.dateEnd);
    // 天數變少：把要砍掉的那幾天的行程，全部搬到留下來的最後一天
    if (trip.days.length > total) {
      const removed = trip.days.slice(total);
      trip.days = trip.days.slice(0, total);
      const last = trip.days[trip.days.length - 1];
      removed.forEach(d => { last.stops = last.stops.concat(d.stops); });
    }
    // 天數變多：後面補空白天
    while (trip.days.length < total) {
      trip.days.push({ id: uid('day'), date: '', title: '', stops: [] });
    }
    // 重新依起始日排日期
    trip.days.forEach((d, i) => {
      const dt = fromYmd(trip.dateStart);
      dt.setDate(dt.getDate() + i);
      d.date = toYmd(dt);
    });
  }
  saveDB();
  return trip;
}

function deleteTrip(tripId) {
  DB.trips = DB.trips.filter(t => t.id !== tripId);
  if (DB.activeTripId === tripId) DB.activeTripId = null;
  saveDB();
}

/** 在最後面加一天（日期接續前一天） */
function addDay(tripId) {
  const trip = getTrip(tripId);
  if (!trip) return null;
  const last = trip.days[trip.days.length - 1];
  let date = trip.dateStart;
  if (last && last.date) {
    const d = fromYmd(last.date);
    d.setDate(d.getDate() + 1);
    date = toYmd(d);
  }
  const day = { id: uid('day'), date, title: '', stops: [] };
  trip.days.push(day);
  trip.dateEnd = date;
  saveDB();
  return day;
}

function deleteDay(tripId, dayId) {
  const trip = getTrip(tripId);
  if (!trip || trip.days.length <= 1) return false;   // 至少留一天
  trip.days = trip.days.filter(d => d.id !== dayId);
  const last = trip.days[trip.days.length - 1];
  if (last && last.date) trip.dateEnd = last.date;
  saveDB();
  return true;
}

/* ---------- 景點 CRUD ---------- */

/* ---------- 依時間自動排序 ----------
   有寫時間的照時間由早到晚排在前面，寫「待定」「下午」這種的沉到最後，
   而且維持你原本拖曳的順序 —— 這樣拖曳跟自動排序才不會互相打架。 */

/** '19:30' → 1170（分鐘）。不是明確時間的回傳 null */
function timeMinutes(t) {
  const m = String(t || '').match(/^\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*$/);
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

/** 把某一天的行程重新排好 */
function sortDayByTime(tripId, dayId) {
  const day = getDay(getTrip(tripId), dayId);
  if (!day) return false;
  day.stops = day.stops
    .map((s, i) => ({ s, i, t: timeMinutes(s.time) }))   // 記住原本的位置，同時間的才不會亂跳
    .sort((a, b) => {
      if (a.t === null && b.t === null) return a.i - b.i;   // 都沒時間 → 維持原順序
      if (a.t === null) return 1;                            // 沒時間的排後面
      if (b.t === null) return -1;
      return a.t - b.t || a.i - b.i;
    })
    .map(x => x.s);
  saveDB();
  return true;
}

function addStop(tripId, dayId, stopData) {
  const day = getDay(getTrip(tripId), dayId);
  if (!day) return null;
  const stop = Object.assign({ id: uid(), time: '待定', name: '', note: '', type: 'sight', mapQuery: '', link: '', booked: false, alt: false, done: false }, stopData);
  if (!stop.id) stop.id = uid();
  day.stops.push(stop);
  sortDayByTime(tripId, dayId);   // 裡面會存檔
  return stop;
}

function updateStop(tripId, dayId, stopId, stopData, newDayId) {
  const trip = getTrip(tripId);
  const day = getDay(trip, dayId);
  if (!day) return null;
  const idx = day.stops.findIndex(s => s.id === stopId);
  if (idx < 0) return null;

  // 換天：從舊的那天抽出來，接到新的那天最後面
  if (newDayId && newDayId !== dayId) {
    const target = getDay(trip, newDayId);
    if (target) {
      const keep = day.stops[idx];
      day.stops.splice(idx, 1);
      target.stops.push(Object.assign({}, keep, stopData, { id: stopId }));
      sortDayByTime(tripId, newDayId);
      return { moved: true, dayId: newDayId };
    }
  }
  // 用 Object.assign 疊在原本那筆上面，表單沒有的欄位（例如 done）才不會被洗掉
  day.stops[idx] = Object.assign({}, day.stops[idx], stopData, { id: stopId });
  sortDayByTime(tripId, dayId);
  return { moved: false, dayId };
}

/**
 * 把已經存進行程的「出發＋抵達」拆成兩筆。
 * 原本那筆會被這兩筆取代（位置不動），其他欄位（連結、備案）照抄。
 */
function splitTransitStop(tripId, dayId, stopId) {
  const day = getDay(getTrip(tripId), dayId);
  if (!day) return 0;
  const idx = day.stops.findIndex(s => s.id === stopId);
  if (idx < 0) return 0;
  const stop = day.stops[idx];
  const parts = typeof transitPartsOfStop === 'function' ? transitPartsOfStop(stop) : null;
  if (!parts) return 0;

  const made = parts.map(pt => Object.assign({}, stop, pt, {
    id: uid(), type: 'transit',
    // 拆出來的兩筆各自指向自己的車站，不要共用原本那筆的搜尋詞
    mapQuery: pt.mapQuery, link: stop.link || ''
  }));
  day.stops.splice(idx, 1, ...made);
  sortDayByTime(tripId, dayId);
  return made.length;
}

/** 這一天有幾筆可以拆 */
function splittableStops(day) {
  if (!day || typeof transitPartsOfStop !== 'function') return [];
  return day.stops.filter(s => transitPartsOfStop(s));
}

/** 打勾 / 取消打勾（這次有沒有真的去成） */
function toggleDone(tripId, dayId, stopId) {
  const day = getDay(getTrip(tripId), dayId);
  if (!day) return false;
  const stop = day.stops.find(s => s.id === stopId);
  if (!stop) return false;
  stop.done = !stop.done;
  if (stop.done) stop.pocketHide = false;   // 去成了就不需要「已排進別趟」的記號
  saveDB();
  return stop.done;
}

function deleteStop(tripId, dayId, stopId) {
  const day = getDay(getTrip(tripId), dayId);
  if (!day) return false;
  // 照片存在別的地方，刪行程時要順手清掉，不然會變成撿不回來的孤兒
  const gone = day.stops.find(s => s.id === stopId);
  if (gone && Array.isArray(gone.photos) && typeof photoDelete === 'function') {
    gone.photos.forEach(id => photoDelete(id));
  }
  day.stops = day.stops.filter(s => s.id !== stopId);
  saveDB();
  return true;
}

/** 拖拉排序用：把第 from 個搬到第 to 個位置 */
function moveStop(tripId, dayId, from, to) {
  const day = getDay(getTrip(tripId), dayId);
  if (!day) return false;
  if (from === to || from < 0 || from >= day.stops.length) return false;
  const [item] = day.stops.splice(from, 1);
  day.stops.splice(Math.max(0, Math.min(to, day.stops.length)), 0, item);
  saveDB();
  return true;
}

/* ============================================================
   口袋清單 與 搜尋

   「這次沒去成的」不該隨著旅程結束就被埋起來。
   這一區把所有旅程裡的行程攤平成一張表，方便搜尋，
   也方便把沒去成的撈出來、丟進下一趟。
   ============================================================ */

/** 這筆行程屬於哪個地區：先看地址，沒有就看旅程名稱 */
function stopRegion(stop, trip) {
  const fromStop = typeof guessRegion === 'function'
    ? guessRegion(`${stop.mapQuery || ''} ${stop.note || ''} ${stop.name || ''}`) : '';
  if (fromStop) return fromStop;
  const fromTrip = typeof guessRegion === 'function' ? guessRegion(trip.name || '') : '';
  return fromTrip || '其他';
}

/** 旅程是不是已經結束了（回程日在今天之前） */
function tripIsOver(trip) {
  return !!trip.dateEnd && trip.dateEnd < toYmd(new Date());
}

/** 把所有旅程的行程攤平成一張表，每筆都帶著它是誰家的 */
function allStops() {
  const out = [];
  DB.trips.forEach(trip => {
    trip.days.forEach((day, dayIdx) => {
      day.stops.forEach(stop => {
        out.push({ stop, trip, day, dayIdx, region: stopRegion(stop, trip), over: tripIsOver(trip) });
      });
    });
  });
  return out;
}

/* ---------- 口袋收藏 ----------
   看到想去的店、但還不知道哪時候會去 —— 先存進這裡。
   它骨子裡是一趟「不會出現在旅程列表上」的旅程，
   這樣文字解析、地址、照片、同步、排進旅程…全部沿用現成的，不用另寫一套。 */
/* id 不能寫成 __pocket__ ——
   Firestore 把前後都是雙底線的名字當保留字，存不上去（會整個同步卡住）。 */
const POCKET_TRIP_ID = 'pocket-saved';
const POCKET_DAY_ID = 'pocket-saved-day';
const POCKET_OLD_ID = '__pocket__';

const isPocketTrip = t => !!t && t.id === POCKET_TRIP_ID;

/** 旅程列表、選單看得到的那些（收藏不算一趟旅程） */
function visibleTrips() {
  return DB.trips.filter(t => !isPocketTrip(t));
}

/** 需要時才建，沒存過東西就不會有這一趟 */
function ensurePocketTrip() {
  let trip = getTrip(POCKET_TRIP_ID);
  if (!trip) {
    trip = {
      id: POCKET_TRIP_ID, name: '口袋收藏', emoji: '🔖', color: '#5B7C6E',
      dateStart: '', dateEnd: '', note: '', stay: null,
      days: [{ id: POCKET_DAY_ID, date: '', title: '', stops: [] }]
    };
    DB.trips.push(trip);
  }
  if (!trip.days.length) trip.days.push({ id: POCKET_DAY_ID, date: '', title: '', stops: [] });
  return trip;
}

/** 存一筆進口袋收藏。新存的放最上面 —— 剛看到的通常最想去 */
function pocketSave(stopData) {
  const trip = ensurePocketTrip();
  const stop = Object.assign({
    id: uid(), time: '待定', name: '', note: '', type: 'sight',
    mapQuery: '', link: '', booked: false, alt: false, done: false, tags: []
  }, stopData, { savedAt: new Date().toISOString() });
  if (!stop.id) stop.id = uid();
  trip.days[0].stops.unshift(stop);
  saveDB();
  return stop;
}

/**
 * 口袋清單：沒打勾（＝沒去成）的行程。
 * 預設只收已經結束的旅程，那才是真的「這次沒去到」；
 * includeActive 打開的話，還沒出發的也一起看。
 */
function collectPocket(includeActive) {
  // 收藏進來的本來就沒有日期，不受「旅程結束了沒」影響，一律顯示；
  // 而且排在最前面 —— 那是自己主動存的，比「上次沒去成」更想去。
  const rows = allStops().filter(r =>
    !r.stop.done && !r.stop.pocketHide &&
    (isPocketTrip(r.trip) || includeActive || r.over));
  return rows.sort((a, b) => (isPocketTrip(b.trip) ? 1 : 0) - (isPocketTrip(a.trip) ? 1 : 0));
}

/* ---------- 旅程盤點 ----------
   旅程結束後盤點一次：哪些去成了、哪些沒有。
   沒去成的不會被搬走（原紀錄保持完整），但會自動出現在口袋清單，
   依縣市分好，下次規劃時從那裡撈回來。 */

/** 這趟結束了，而且還沒盤點過嗎？ */
function needsWrap(trip) {
  if (!trip || trip.wrappedAt) return false;
  return tripIsOver(trip) && trip.days.some(d => d.stops.length);
}

/** 盤點時要逐筆勾的（交通類不算 —— 車一定搭到了，不用勾） */
function wrapCandidates(trip) {
  const out = [];
  (trip ? trip.days : []).forEach((day, dayIdx) => {
    const stops = day.stops.filter(s => s.type !== 'transit');
    if (stops.length) out.push({ day, dayIdx, stops });
  });
  return out;
}

/**
 * 完成盤點。doneIds 是「有去成」的那些；其餘標成沒去成。
 * 交通類一律當作去過。回傳統計，給結算畫面用。
 */
function wrapTrip(tripId, doneIds) {
  const trip = getTrip(tripId);
  if (!trip) return null;
  const picked = new Set(doneIds || []);
  let done = 0, undone = 0;
  const byRegion = {};

  trip.days.forEach(day => {
    day.stops.forEach(stop => {
      const ok = stop.type === 'transit' || picked.has(stop.id);
      stop.done = ok;
      if (ok) stop.pocketHide = false;
      if (stop.type === 'transit') return;        // 交通不計入統計
      if (ok) { done++; return; }
      undone++;
      const r = stopRegion(stop, trip);
      byRegion[r] = (byRegion[r] || 0) + 1;
    });
  });

  trip.wrappedAt = Date.now();
  saveDB();
  return { done, undone, byRegion };
}

/** 搜尋比對：店名、備註、地址、旅程名稱都找。臺／台 視為同一個字 */
/* 同一件事的不同說法。打「咖啡」也要找得到寫成 cafe、珈琲 的那幾家。
   只往外擴，不會縮小範圍 —— 寧可多找到幾筆，也不要明明有卻找不到。 */
const SEARCH_ALIAS = [
  ['咖啡', 'cafe', 'café', 'coffee', '珈琲', '喫茶', 'kissa', 'kopitiam'],
  ['甜點', '點心', 'dessert', 'sweets', '下午茶'],
  ['麵包', '烘焙', 'bakery', 'boulangerie', '吐司', '可頌'],
  ['燒肉', '烤肉', 'yakiniku', '炭火'],
  ['拉麵', 'ramen'],
  ['壽司', 'sushi'],
  ['居酒屋', 'izakaya', '串燒'],
  ['火鍋', '鍋物', '涮涮鍋'],
  ['早午餐', 'brunch'],
  ['書店', '書局', 'book', 'zine'],
  ['選物', '雜貨', 'select', 'store'],
  ['展覽', '展', 'exhibition', '美術館', '藝廊', 'gallery'],
  ['酒吧', 'bar', '調酒', 'cocktail'],
  ['住宿', '飯店', '旅館', '民宿', 'hotel', 'hostel'],
  ['冰', '冰淇淋', 'gelato', '霜淇淋', '刨冰']
];

/** 這個關鍵字還能算成哪些字 */
function searchAliases(k) {
  const out = [k];
  SEARCH_ALIAS.forEach(group => {
    if (group.some(w => w === k || k.includes(w))) out.push(...group);
  });
  return out;
}

/** 一筆行程可以被哪些字找到 */
function stopHaystack(row) {
  const typeName = (typeof TYPE_NAMES === 'object' && TYPE_NAMES[row.stop.type]) || '';
  const tags = Array.isArray(row.stop.tags) ? row.stop.tags.join(' ') : '';
  return `${row.stop.name} ${tags} ${row.stop.note} ${row.stop.mapQuery} ${typeName} ${row.trip.name}`
    .toLowerCase().replace(/臺/g, '台');
}

/**
 * 關鍵字比對。
 * 空格可以隔開好幾個字，要「每個都中」才算 —— 「台南 咖啡」就只會留下台南的咖啡店。
 * 每個字各自再展開同義詞（咖啡＝cafe＝珈琲），而且店的「類型」也算進去，
 * 所以打「咖啡」連店名裡沒有咖啡兩個字的咖啡廳都找得到。
 */
function matchStop(row, keyword) {
  const words = String(keyword || '').trim().toLowerCase().replace(/臺/g, '台')
    .split(/[\s,，、]+/).filter(Boolean);
  if (!words.length) return true;
  const hay = stopHaystack(row);
  return words.every(k => searchAliases(k).some(a => hay.includes(a)));
}

/** 這一頁出現過的標籤，照用到的次數排（給搜尋頁當快捷鍵） */
function collectTags(rows) {
  const counts = {};
  rows.forEach(r => (Array.isArray(r.stop.tags) ? r.stop.tags : [])
    .forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
}

/** 「燒肉, 咖啡 #下次一定」→ ['燒肉','咖啡','下次一定'] */
function parseTags(text) {
  return String(text || '').split(/[\s,，、#＃]+/).map(t => t.trim())
    .filter(Boolean).filter((t, i, arr) => arr.indexOf(t) === i).slice(0, 12);
}

/**
 * 把一筆行程複製到另一趟旅程。
 * 原本那筆會標上 pocketHide，從口袋清單消失（但行程紀錄還在，沒有刪掉）。
 */
function copyStopToTrip(srcTripId, srcDayId, stopId, dstTripId, dstDayId) {
  const src = getDay(getTrip(srcTripId), srcDayId);
  const stop = src ? src.stops.find(s => s.id === stopId) : null;
  if (!stop) return null;
  const copy = Object.assign({}, stop, { id: uid(), done: false, pocketHide: false });
  const added = addStop(dstTripId, dstDayId, copy);
  if (added) { stop.pocketHide = true; saveDB(); }
  return added;
}

/** 把剛剛「排進旅程」那一下收回來：刪掉複製過去的那筆，原本的放回口袋清單 */
function undoCopyToTrip(srcTripId, srcDayId, stopId, dstTripId, dstDayId, newStopId) {
  const dst = getDay(getTrip(dstTripId), dstDayId);
  if (dst) dst.stops = dst.stops.filter(s => s.id !== newStopId);
  const src = getDay(getTrip(srcTripId), srcDayId);
  const stop = src ? src.stops.find(s => s.id === stopId) : null;
  if (stop) stop.pocketHide = false;
  saveDB();
  return !!stop;
}

/* ---------- 匯出 / 匯入 ----------
   資料只存在這一台裝置的瀏覽器裡，清除瀏覽資料或換手機就沒了。
   匯出是唯一的備份手段，也是「Claude 幫我辨識截圖」的資料入口。 */

/** 整包匯出，存成 .json 檔下載 */
function exportJSON() {
  const payload = { type: 'backup', version: 2, exportedAt: new Date().toISOString(), trips: DB.trips };
  const text = JSON.stringify(payload, null, 2);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `旅程備份_${toYmd(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return text;
}

/**
 * 解析貼進來的 JSON 文字，判斷是哪一種：
 *   backup → 整包旅程（還原備份）
 *   stops  → 一批景點（Claude 辨識截圖後給的）
 * 回傳 { kind, trips? , stops? , error? }
 */
function parseImportText(text) {
  let data;
  try {
    data = JSON.parse(String(text).trim());
  } catch (e) {
    return { kind: 'error', error: '這段不是有效的 JSON。請確認整段都有複製到，開頭是 { 結尾是 }。' };
  }
  if (Array.isArray(data)) {
    // 直接給一個陣列，當作一批景點
    return { kind: 'stops', stops: data.filter(s => s && s.name) };
  }
  if (data.type === 'backup' || Array.isArray(data.trips)) {
    const trips = (data.trips || []).filter(t => t && Array.isArray(t.days));
    if (!trips.length) return { kind: 'error', error: '這份備份裡沒有任何旅程。' };
    return { kind: 'backup', trips };
  }
  if (data.type === 'trip' && data.trip && Array.isArray(data.trip.days)) {
    return { kind: 'trip', trip: data.trip };
  }
  if (data.type === 'stops' || Array.isArray(data.stops)) {
    const stops = (data.stops || []).filter(s => s && s.name);
    if (!stops.length) return { kind: 'error', error: '這段資料裡沒有任何景點。' };
    return { kind: 'stops', stops };
  }
  if (data.name && data.days) return { kind: 'backup', trips: [data] };
  return { kind: 'error', error: '看不懂這段資料的格式。可以把它丟給 Claude Code，請它轉成正確格式。' };
}

/**
 * 用新版本取代某一趟旅程（給「請 Claude 幫我排順序」用）。
 * 只動這一趟，其他旅程完全不受影響 —— 比整包還原安全得多。
 * 找不到同一個 id 就當作新旅程加進來。
 */
function importTrip(trip) {
  const i = DB.trips.findIndex(t => t.id === trip.id);
  const safe = Object.assign({ id: uid('trip'), emoji: '✈️', color: '#C05020' }, trip);
  if (i < 0) DB.trips.push(safe); else DB.trips[i] = safe;
  saveDB();
  return safe;
}

/** 還原整包備份（會覆蓋現有資料，呼叫前務必先確認） */
function importBackup(trips) {
  DB.trips = trips.map(t => Object.assign({ id: uid('trip'), emoji: '✈️', color: '#C05020' }, t));
  DB.activeTripId = null;
  saveDB();
}

/* ---------- 深色 / 淺色 ---------- */
function getTheme() { return safeStorage.get(THEME_KEY) || 'auto'; }
function setTheme(mode) {
  safeStorage.set(THEME_KEY, mode);
  if (mode === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', mode);
}
