/* =========================================================================
 * 제때페이 공통 코어 (owner.html / worker.html / pay.html / index.html 공용)
 * - 날짜/시간 유틸, 출력 이스케이프, API 호출
 * - 급여 엔진: 분 단위 근무시간, 시급 이력, 주휴수당(주 15시간 이상 + 개근), 정산 기간
 * - 시연 기준시각(epoch): 공유 시트에 남은 이전 리허설 기록을 무시
 * 두 앱이 같은 엔진과 같은 시드를 쓰므로 금액이 서로 어긋나지 않는다.
 * ========================================================================= */

const API_URL = "https://script.google.com/macros/s/AKfycbw-49EygA9PcbPlqzBiXHoJ3quJXP8qTdauQJBuhNadyqi29cy7Ae03J-SEmOZWeu_p/exec";

// 시연 기준일 (기말 시연: 2026-12-11 금요일 = 김민수 월급날 12/14의 D-3)
const TODAY_STR = '2026-12-11';
const TODAY_DAY = 11;
const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
const STORE_ID = 'S_001';
const STORE_LAT = 37.56209;   // 시연 매장 위치: 연세대 제4공학관 (수업 장소)
const STORE_LNG = 126.93569;
const MIN_WAGE_2026 = 10320;          // 2026년 최저시급
const HOLIDAY_MIN_WEEKLY_MIN = 15 * 60; // 주휴수당: 1주 소정근로 15시간 이상
const DEMO_GPS_ALLOWED = true;        // 시연용 위치 적용 버튼 허용 (실서비스에서는 false)

// -------------------------------------------------------------------------
// 기본 유틸
// -------------------------------------------------------------------------
function pad2(n) { return String(n).padStart(2, '0'); }
function makeDateStr(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }
function parseDateStr(s) { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); }
function toDateStr(dt) { return makeDateStr(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()); }
function addDays(s, n) { const d = parseDateStr(s); d.setDate(d.getDate() + n); return toDateStr(d); }
function getDowLabelByDateStr(s) { return DAY_NAMES[parseDateStr(s).getDay()]; }
function formatShortDateLabel(s) { const [, m, d] = s.split('-').map(Number); return `${m}/${d} (${getDowLabelByDateStr(s)})`; }
function formatLongDateLabel(s) { const [y, m, d] = s.split('-').map(Number); return `${y}년 ${m}월 ${d}일 (${getDowLabelByDateStr(s)})`; }
function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function periodOf(dateStr) { return String(dateStr).slice(0, 7); }
function periodLabel(period) { const [y, m] = period.split('-').map(Number); return `${y}년 ${m}월`; }
function shortPeriodLabel(period) { return `${Number(period.split('-')[1])}월`; }
function prevPeriod(period) { let [y, m] = period.split('-').map(Number); m -= 1; if (m < 1) { m = 12; y -= 1; } return `${y}-${pad2(m)}`; }
function nextPeriod(period) { let [y, m] = period.split('-').map(Number); m += 1; if (m > 12) { m = 1; y += 1; } return `${y}-${pad2(m)}`; }
function diffDays(a, b) { return Math.round((parseDateStr(b) - parseDateStr(a)) / 86400000); }

function formatWon(num) { return Math.round(Number(num || 0)).toLocaleString('ko-KR') + '원'; }

function timeToMin(t) { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); }
function minToTime(min) { return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
function minutesBetween(start, end) { const d = timeToMin(end) - timeToMin(start); return d > 0 ? d : 0; }
function formatMinutes(min) {
  min = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(min / 60), m = min % 60;
  if (h && m) return `${h}시간 ${m}분`;
  if (h) return `${h}시간`;
  return `${m}분`;
}
function isValidTimeRange(start, end) { return timeToMin(end) > timeToMin(start); }

// 30분 단위 시간 선택지 (+ 현재 값이 목록에 없으면 맨 앞에 추가: GPS 기록 11:02 등)
// 06:00 ~ 24:00, 30분 단위 (자정을 넘기는 근무는 이번 버전 범위 밖)
const TIME_OPTIONS = (() => { const a = []; for (let m = 6 * 60; m <= 24 * 60; m += 30) a.push(minToTime(m)); return a; })();
function renderTimeSelectOptions(selected) {
  const opts = TIME_OPTIONS.slice();
  if (selected && !opts.includes(selected)) { opts.push(selected); opts.sort(); }
  return opts.map(t => `<option value="${t}" ${t === selected ? 'selected' : ''}>${t}</option>`).join('');
}

// HTML 이스케이프: 시트/입력에서 온 문자열은 화면에 넣기 전에 반드시 통과
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function sanitizeRow(r) {
  const o = {};
  Object.keys(r || {}).forEach(k => { o[k] = typeof r[k] === 'string' ? esc(r[k]) : r[k]; });
  return o;
}

// 시트 값 파싱: 텍스트("14:00", "2026-12-07") 우선, 과거 행의 ISO(1899-12-30T..Z)도 처리
function formatSheetTime(val, fallback = '') {
  const s = String(val == null ? '' : val).trim();
  if (!s) return fallback;
  if (/^\d{1,2}:\d{2}$/.test(s)) { const [h, m] = s.split(':'); return pad2(Number(h)) + ':' + pad2(Number(m)); }
  if (s.includes('T') && (s.endsWith('Z') || s.includes('+'))) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      // 1899년 기준 시각은 브라우저가 지방평균시를 적용하므로 초 단위를 반올림해 분 오차를 흡수
      const total = d.getHours() * 60 + d.getMinutes() + (d.getSeconds() >= 30 ? 1 : 0);
      return minToTime(total % (24 * 60));
    }
  }
  const match = s.match(/(\d{1,2}):(\d{2})/);
  if (match) return pad2(Number(match[1])) + ':' + pad2(Number(match[2]));
  return fallback;
}
function formatSheetDate(val, fallback = '') {
  const s = String(val == null ? '' : val).trim();
  if (!s) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (s.includes('T')) { const d = new Date(s); if (!isNaN(d.getTime())) return toDateStr(d); }
  return fallback;
}
// "14:00 ~ 18:00" → {start, end} (없으면 null)
function parseTimeRange(v) {
  const s = String(v == null ? '' : v);
  if (!s.includes('~')) return null;
  const [a, b] = s.split('~');
  const start = formatSheetTime(a), end = formatSheetTime(b);
  return start && end ? { start, end } : null;
}

// -------------------------------------------------------------------------
// API
// -------------------------------------------------------------------------
async function apiCall(params, opts = {}) {
  try {
    const qs = new URLSearchParams();
    Object.keys(params).forEach(k => {
      const v = params[k];
      if (v !== undefined && v !== null) qs.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    });
    const ctrl = opts.timeoutMs ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs) : null;
    // insert(행동 로그 등)는 페이지 이동 중에도 전송되도록 keepalive
    const res = await fetch(API_URL + '?' + qs.toString(), {
      method: 'GET',
      keepalive: params.action === 'insert',
      signal: ctrl ? ctrl.signal : undefined
    });
    if (timer) clearTimeout(timer);
    return await res.json();
  } catch (err) {
    console.warn('API 호출 실패:', err);
    // network: 서버에 닿지 못함(연결 끊김, 시간 초과). 서버가 오류로 답한 것과 구분한다
    return { success: false, network: true, error: String(err && err.message || err) };
  }
}

function getVisitorId() {
  let vid = null;
  try { vid = localStorage.getItem('jp_visitor_id'); } catch (e) {}
  if (!vid) {
    vid = 'JP' + Math.random().toString(36).substring(2, 8).toUpperCase();
    try { localStorage.setItem('jp_visitor_id', vid); } catch (e) {}
  }
  return vid;
}
function currentUtm() {
  const u = new URLSearchParams(window.location.search).get('utm');
  if (u) { try { sessionStorage.setItem('jp_utm', u); } catch (e) {} return u; }
  try { return sessionStorage.getItem('jp_utm') || 'direct'; } catch (e) { return 'direct'; }
}
function deviceType() { return /Mobi|Android/i.test(navigator.userAgent) ? 'mobile' : 'desktop'; }

// -------------------------------------------------------------------------
// 시연방(room): 발표 기기끼리만 데이터를 주고받도록 격리
// - ?sync=on 일 때만 시트에 운영 데이터를 쓰고 읽는다 (1분 체험 방문자는 tab_event만 기록)
// - 모든 행의 store_id 를 'S_001-방코드' 로 저장해 같은 방끼리만 동기화
// -------------------------------------------------------------------------
const SYNC_MODE = new URLSearchParams(window.location.search).get('sync') === 'on';
function normalizeRoom(v) { const r = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); return r.length >= 4 ? r : ''; }
function getRoom() {
  const u = normalizeRoom(new URLSearchParams(window.location.search).get('room'));
  if (u) { try { localStorage.setItem('jp_room', u); } catch (e) {} return u; }
  try { return normalizeRoom(localStorage.getItem('jp_room')); } catch (e) { return ''; }
}
function setRoom(r) {
  r = normalizeRoom(r);
  try { localStorage.setItem('jp_room', r); } catch (e) {}
  try { const q = new URLSearchParams(window.location.search); q.set('room', r); history.replaceState(history.state, '', window.location.pathname + '?' + q.toString()); } catch (e) {}
  return r;
}
function generateRoomCode() { const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let r = ''; for (let i = 0; i < 4; i++) r += cs[Math.floor(Math.random() * cs.length)]; return r; }
function storeKey() { const r = SYNC_MODE ? getRoom() : ''; return r ? `${STORE_ID}-${r}` : STORE_ID; }
// 예전(v9) 결제 기록처럼 항목 키가 없으면, 지급일 순으로 결제 금액만큼을 결제된 항목으로 본다
function legacyBilledKeys(rec, items) {
  const out = []; let left = Number(rec && rec.amount) || 0;
  items.filter(it => it.chargeable).sort((a, b) => String(a.payDate).localeCompare(String(b.payDate))).forEach(it => {
    if (left >= Number(it.amount) && Number(it.amount) > 0) { out.push(it.key); left -= Number(it.amount); }
  });
  return out;
}
function paidKeyFor(billingMonth) { return 'jp_paid_' + (SYNC_MODE ? (getRoom() || 'none') : 'local') + '_' + String(billingMonth || '').replace('-', ''); }
function inRoom(row) { return String(row && row.store_id || '') === storeKey(); }

// 운영 데이터 쓰기: 시연 모드(?sync=on + 방 코드)에서만 전송
function opCall(params, opts) {
  if (!SYNC_MODE || !getRoom()) return Promise.resolve({ success: false, skipped: true });
  const p = Object.assign({}, params);
  if (p.data && typeof p.data === 'object') p.data = Object.assign({}, p.data, { store_id: storeKey() });
  if (['clock', 'read', 'confirm_payment', 'update_status', 'update_row'].includes(p.action)) p.store_id = storeKey();
  // 출퇴근(clock)도 재전송 대상: 서버가 같은 날 열린 기록을 재사용하므로 다시 보내도 중복 출근이 생기지 않는다
  const retriable = ['insert', 'update_status', 'update_row', 'clock'].includes(p.action);
  // 이미 보낼 함에 밀린 쓰기가 있으면 순서를 지키기 위해 새 쓰기도 뒤에 줄 세운다 (출근보다 퇴근이 먼저 가는 일 방지)
  if (retriable && outboxList().length) {
    outboxPush(p); onOutboxChange(true);
    flushOutbox();
    return Promise.resolve({ success: false, queued: true });
  }
  return apiCall(p, opts).then(res => {
    if (retriable && !(res && res.success)) {
      if (isFinalError(res)) return res; // 반경 밖 등 다시 보내도 결과가 같은 거절은 보관하지 않음
      outboxPush(p); onOutboxChange(true);
      return Object.assign({}, res, { queued: true });
    }
    return res;
  });
}
// 다시 보내도 같은 결과인 거절 (네트워크 문제가 아님)
function isFinalError(res) {
  const e = String(res && res.error || '');
  return /OUT_OF_RADIUS|DEMO_GPS_DISABLED|NO_OPEN_RECORD|not allowed|bad status|BAD_CODE|use worker_join|STORE_MISMATCH|store_id required|worker_id required/.test(e);
}
// 보낼 함: 전송에 실패한 쓰기는 기기에 보관했다가 다음 동기화 때 다시 보낸다 (같은 req_id라 중복 적용되지 않음)
function outboxKey() { return 'jp_outbox_' + (getRoom() || 'none'); }
function outboxList() { try { return JSON.parse(localStorage.getItem(outboxKey()) || '[]'); } catch (e) { return []; } }
function outboxSave(list) { try { localStorage.setItem(outboxKey(), JSON.stringify(list)); } catch (e) {} }
function outboxPush(p) { const list = outboxList(); list.push(p); outboxSave(list); }
let outboxBusy = false;
async function flushOutbox() {
  if (!SYNC_MODE || !getRoom() || outboxBusy) return;
  const list = outboxList(); if (!list.length) return;
  outboxBusy = true;
  // 순서대로 보내고, 네트워크 실패가 나면 그 뒤는 다음 동기화로 미룬다 (출근 → 퇴근 순서 보장)
  let i = 0;
  const kept = [];
  for (; i < list.length; i++) {
    const p = list[i];
    const res = await apiCall(p, { timeoutMs: 12000 });
    if (res && res.success) continue;
    if (isFinalError(res)) continue;               // 확정 거절은 버림
    if (res && res.network) break;                 // 서버에 못 닿음: 뒤 항목도 다음 동기화 때 순서대로
    // 서버가 오류로 답함(일시적 잠금 등): 몇 번만 다시 시도하고, 뒤 항목은 막지 않는다
    p._tries = (p._tries || 0) + 1;
    if (p._tries < 3) kept.push(p);
    if (p.action === 'clock' && p.mode === 'IN' && p._tries < 3) { i++; break; } // 출근이 안 됐으면 퇴근은 기다림
  }
  const left = kept.concat(list.slice(i));
  // 보내는 동안 새로 쌓인 항목 유지
  const now = outboxList();
  outboxSave(left.concat(now.slice(list.length)));
  outboxBusy = false;
  onOutboxChange(outboxList().length > 0);
}
// 화면 맨 위 안내 띠 (전송 대기, 구버전 서버)
function setSystemBanner(id, text, tone) {
  let box = document.getElementById('jpSystemBanners');
  if (!box) {
    box = document.createElement('div'); box.id = 'jpSystemBanners';
    box.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;display:flex;flex-direction:column;gap:2px;pointer-events:none;';
    document.body.appendChild(box);
  }
  let el = document.getElementById(id);
  if (!text) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = id; box.appendChild(el); }
  el.style.cssText = 'padding:8px 14px;font-size:13px;font-weight:700;text-align:center;' + (tone === 'red' ? 'background:#FDECEC;color:#B42318;' : 'background:#FFF8E1;color:#92400E;');
  el.textContent = text;
}
function onOutboxChange(hasPending) {
  const n = hasPending ? outboxList().length : 0;
  setSystemBanner('jpOutboxBanner', n ? `전송 대기 ${n}건: 네트워크가 연결되면 자동으로 다시 보내요` : '', 'amber');
}
// 구버전 Code.gs(v8 이하)는 방 코드 없이 출퇴근을 기록해 상대 기기에 보이지 않는다. 시작할 때 바로 알린다
async function checkServerVersion() {
  if (!SYNC_MODE || !getRoom()) return null;
  const t0 = Date.now();
  const res = await apiCall({ action: 'ping' }, { timeoutMs: 10000 });
  // 서버 시각으로 기기 시계 차이를 맞춘다 (기록 번호와 초기화 기준시각이 같은 시계를 쓰도록)
  if (res && res.success && Number(res.server_time)) {
    const off = Math.round(Number(res.server_time) - (t0 + Date.now()) / 2);
    try { localStorage.setItem('jp_clock_offset', String(off)); } catch (e) {}
  }
  if (res && res.success && !res.version) setSystemBanner('jpServerBanner', '서버가 구버전이에요. Code.gs를 새 버전으로 재배포해야 출퇴근이 상대 기기에 보여요', 'red');
  else if (res && res.success && res.version === 'v9') setSystemBanner('jpServerBanner', '서버가 v9예요. Code.gs를 v10으로 재배포해야 결제 기록 공유와 리허설 기록 정리가 동작해요', 'red');
  else setSystemBanner('jpServerBanner', '');
  if (outboxList().length) onOutboxChange(true);
  return res;
}
// 방 안의 행만 읽기 (구버전 서버는 전체를 돌려주므로 화면에서 한 번 더 거른다)
async function readRoom(table) {
  const res = await opCall({ action: 'read', table }, { timeoutMs: 15000 });
  if (!res || !res.success || !Array.isArray(res.rows)) return null;
  return res.rows.filter(inRoom);
}

// 시연 기준시각(epoch): 같은 방 안에서 [시연 데이터 초기화] 이전 기록을 무시
function rowTs(id) { const m = String(id || '').match(/(\d{13})/); return m ? Number(m[1]) : 0; }
// 서버 시계 기준 현재 시각 (기기 시계가 몇 초~몇 분 어긋나도 초기화 직후 기록이 무시되지 않게)
function nowTs() { let off = 0; try { off = Number(localStorage.getItem('jp_clock_offset')) || 0; } catch (e) {} return Date.now() + off; }
function epochKey() { return 'jp_demo_epoch_' + (SYNC_MODE ? (getRoom() || 'none') : 'local'); }
function getDemoEpoch() {
  try { const v = localStorage.getItem(epochKey()); return v === null ? null : Number(v); } catch (e) { return null; }
}
function setDemoEpoch(ts) { try { localStorage.setItem(epochKey(), String(ts)); } catch (e) {} }
function latestResetTs(rows) {
  let max = 0;
  (rows || []).forEach(r => { if (String(r.req_type) === 'demo_reset') max = Math.max(max, rowTs(r.req_id)); });
  return max;
}
// 이 기기가 방에 처음 들어왔으면 방의 마지막 초기화 시각(없으면 0 = 방의 모든 기록)을 기준으로 삼는다.
// 늦게 연 기기도 그 전에 오간 요청을 모두 받는다. 더 최근 초기화가 생기면 changed=true (호출 측 새로고침)
function resolveEpoch(roomReqRows) {
  const reset = latestResetTs(roomReqRows);
  const cur = getDemoEpoch();
  if (cur === null) { setDemoEpoch(reset); return { epoch: reset, changed: false, first: true }; }
  if (reset > cur) { setDemoEpoch(reset); return { epoch: reset, changed: true }; }
  return { epoch: cur, changed: false };
}
// 체험 모드(동기화 없음)는 기기 안에서만 상태를 저장
function ensureLocalEpoch() { if (!SYNC_MODE && getDemoEpoch() === null) setDemoEpoch(0); return getDemoEpoch(); }

// -------------------------------------------------------------------------
// 시드 데이터 (두 앱 공통: 같은 함수로 생성하므로 김민수 기록이 양쪽에서 동일)
// -------------------------------------------------------------------------
const SEED_START = '2026-10-01';
const SEED_LOG_END = '2026-12-10';   // 시연 전날까지는 승인 완료 기록
const SEED_SCHED_END = '2027-03-31';

function seedWorkers() {
  return [
    { id: '1', name: '김민수', shortName: '민수', color: '#2DD4BF', pastelBg: '#CCFBF1', pastelText: '#115E59',
      wageHistory: [{ from: '2026-01-01', wage: 10320 }], payday: 14, fixedDays: ['월', '수', '금'],
      fixedStart: '14:00', fixedEnd: '19:00', startDate: SEED_START, endScheduledDate: null, status: 'active' },
    { id: '2', name: '이서연', shortName: '서연', color: '#818CF8', pastelBg: '#E0E7FF', pastelText: '#3730A3',
      wageHistory: [{ from: '2026-01-01', wage: 10800 }], payday: 15, fixedDays: ['화', '목', '토'],
      fixedStart: '09:00', fixedEnd: '14:00', startDate: SEED_START, endScheduledDate: null, status: 'active' },
    { id: '3', name: '박민지', shortName: '민지', color: '#F472B6', pastelBg: '#FCE7F3', pastelText: '#9D174D',
      wageHistory: [{ from: '2026-01-01', wage: 14500 }], payday: 18, fixedDays: ['목', '금', '일'],
      fixedStart: '18:00', fixedEnd: '22:00', startDate: SEED_START, endScheduledDate: null, status: 'active' }
  ];
}
// 시연 시작 화면의 '확인이 필요해요' 예시: 김민수가 어제 보낸 추가 근무 요청 (사장님이 승인하면 알바생 폰에 알림)
const SEED_PENDING_EXTRA = { workerId: '1', dateStr: '2026-12-10', start: '14:00', end: '18:00', reason: '서연님 대신 대타로 4시간 근무했어요.', title: '12/10 (목) 추가 근무 요청' };
const SEED_EXTRA_LOGS = [
  { workerId: '1', dateStr: '2026-11-21', start: '14:00', end: '18:00', reason: '토요일 오후 대타 근무' },
  { workerId: '3', dateStr: '2026-12-05', start: '18:00', end: '22:00', reason: '토요일 저녁 단체 예약 대응' }
];

function hashInt(str) { let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return Math.abs(h); }

function generateFixedSchedules(w, fromStr, toStr, deletedKeys) {
  const out = [];
  for (let s = fromStr; s <= toStr; s = addDays(s, 1)) {
    if (s < w.startDate) continue;
    if (w.endScheduledDate && s > w.endScheduledDate) continue;
    if (!w.fixedDays.includes(getDowLabelByDateStr(s))) continue;
    if (deletedKeys && deletedKeys[`${w.id}|${s}`]) continue;
    out.push({ id: `fx-${w.id}-${s}`, workerId: String(w.id), dateStr: s, start: w.fixedStart, end: w.fixedEnd, kind: 'fixed' });
  }
  return out;
}

// 고정 스케줄 변경: from 이후의 고정 일정만 새 패턴으로 다시 만들고,
// 사장님이 하루 단위로 바꾸거나 추가한 일정(kind 'owner')이 있는 날은 건드리지 않는다 (같은 날 2칸 방지)
function regenFixedSchedules(schedules, w, fromStr, deletedKeys) {
  const wid = String(w.id);
  const kept = schedules.filter(s => !(String(s.workerId) === wid && s.kind === 'fixed' && s.dateStr >= fromStr));
  const taken = new Set(kept.filter(s => String(s.workerId) === wid && s.kind !== 'extra').map(s => s.dateStr));
  return kept.concat(generateFixedSchedules(w, fromStr, SEED_SCHED_END, deletedKeys).filter(s => !taken.has(s.dateStr)));
}
// 같은 날 이미 있는 근무 기록과 시간이 겹치는지 (추가 근무 이중 지급 방지)
function findOverlapLog(logs, wid, dateStr, range) {
  const a = timeToMin(range.start), b = timeToMin(range.end);
  return (logs || []).find(l => String(l.workerId) === String(wid) && l.dateStr === dateStr && !['deleted', 'rejected'].includes(l.status)
    && l.start && (l.end || l.status === 'working')
    && a < (l.end ? timeToMin(l.end) : 24 * 60) && timeToMin(l.start) < b) || null;
}
// [결제 완료 상태만 초기화] 시각: 이 시각 이전 tab_pay 행은 이 기기에서 다시 가져오지 않는다
function payResetKey() { return 'jp_pay_reset_' + (SYNC_MODE ? (getRoom() || 'none') : 'local'); }
function getPayResetTs() { try { return Number(localStorage.getItem(payResetKey())) || 0; } catch (e) { return 0; } }
function setPayResetTs(ts) { try { localStorage.setItem(payResetKey(), String(ts)); } catch (e) {} }
// tab_pay 행 → 이 기기의 결제 기록 형식 (다른 브라우저/기기에서 결제해도 같은 상태를 보게)
function payRecordFromRows(rows, billingMonth) {
  const mine = (rows || []).filter(r => String(r.pay_month) === String(billingMonth) && (r.status === 'PAID' || r.status === 'MOCK_PAID'));
  if (!mine.length) return null;
  const keys = [];
  let hasKeys = true;
  mine.forEach(r => { const k = String(r.pay_keys || '').split(',').map(x => x.trim()).filter(Boolean); if (!k.length) hasKeys = false; keys.push(...k); });
  const last = mine[mine.length - 1];
  return { orderId: String(last.order_id || ''), status: String(last.status || ''), method: last.status === 'MOCK_PAID' ? '시연용 모의 결제' : '토스페이먼츠 결제',
    approvedAt: '', amount: mine.reduce((a, r) => a + (Number(r.amount) || 0), 0), keys: hasKeys ? [...new Set(keys)] : undefined,
    orders: mine.map(r => ({ orderId: String(r.order_id || ''), amount: Number(r.amount) || 0 })), fromSheet: true };
}
// 시트 기록이 이 기기 기록보다 많이 결제된 상태면 시트 기준으로 맞춘다
function syncPayRecordFromSheet(rows, billingMonth) {
  const resetTs = getPayResetTs();
  const sheetRec = payRecordFromRows((rows || []).filter(r => rowTs(r.pay_id) >= resetTs), billingMonth);
  if (!sheetRec) return false;
  const key = paidKeyFor(billingMonth);
  let local = null; try { local = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {}
  const localOrders = new Set(((local && local.orders) || []).map(o => o.orderId).concat(local && local.orderId ? [local.orderId] : []));
  const missing = sheetRec.orders.some(o => !localOrders.has(o.orderId));
  if (!missing) return false;
  const merged = Object.assign({}, sheetRec, { approvedAt: (local && local.approvedAt) || '' });
  if (local && Array.isArray(local.keys) && Array.isArray(merged.keys)) merged.keys = [...new Set(local.keys.concat(merged.keys))];
  try { localStorage.setItem(key, JSON.stringify(merged)); } catch (e) {}
  return true;
}

function seedLogsFor(w) {
  const logs = [];
  generateFixedSchedules(w, w.startDate, SEED_LOG_END).forEach(sc => {
    const h = hashInt(w.id + sc.dateStr);
    const inMin = timeToMin(sc.start) - (2 + (h % 5));
    const outMin = timeToMin(sc.end) + (h % 4);
    logs.push({
      id: `seed-${w.id}-${sc.dateStr}`, workerId: String(w.id), dateStr: sc.dateStr,
      start: sc.start, end: sc.end, minutes: minutesBetween(sc.start, sc.end),
      category: 'regular', status: 'approved', gpsMode: 'gps',
      checkInTime: minToTime(inMin), checkInDist: 6 + (h % 14), checkOutTime: minToTime(outMin), checkOutDist: 5 + ((h >> 3) % 13)
    });
  });
  SEED_EXTRA_LOGS.filter(x => x.workerId === String(w.id)).forEach(x => {
    const h = hashInt(w.id + x.dateStr + 'x');
    logs.push({
      id: `seed-x-${w.id}-${x.dateStr}`, workerId: String(w.id), dateStr: x.dateStr, start: x.start, end: x.end,
      minutes: minutesBetween(x.start, x.end), category: 'extra', reason: x.reason, status: 'approved', gpsMode: 'gps',
      checkInTime: minToTime(timeToMin(x.start) - 3), checkInDist: 8 + (h % 9), checkOutTime: minToTime(timeToMin(x.end) + 1), checkOutDist: 7 + (h % 7)
    });
  });
  return logs.sort((a, b) => b.dateStr.localeCompare(a.dateStr));
}
function seedSchedulesFor(w) {
  const list = generateFixedSchedules(w, w.startDate, SEED_SCHED_END);
  SEED_EXTRA_LOGS.filter(x => x.workerId === String(w.id)).forEach(x => {
    list.push({ id: `sx-${w.id}-${x.dateStr}`, workerId: String(w.id), dateStr: x.dateStr, start: x.start, end: x.end, kind: 'extra' });
  });
  return list;
}

// -------------------------------------------------------------------------
// 급여 엔진
// -------------------------------------------------------------------------
function wageOn(w, dateStr) {
  const hist = (w.wageHistory || []).slice().sort((a, b) => a.from.localeCompare(b.from));
  let wage = hist.length ? hist[0].wage : 0;
  hist.forEach(h => { if (h.from <= dateStr) wage = h.wage; });
  return wage;
}
function currentWage(w) { return wageOn(w, TODAY_STR); }
function upcomingWageChange(w) {
  return (w.wageHistory || []).filter(h => h.from > TODAY_STR).sort((a, b) => a.from.localeCompare(b.from))[0] || null;
}
function inEmployment(w, dateStr) { return dateStr >= (w.startDate || '1900-01-01') && (!w.endScheduledDate || dateStr <= w.endScheduledDate); }
function logMinutes(l) { return Number.isFinite(Number(l.minutes)) ? Number(l.minutes) : minutesBetween(l.start, l.end); }
function payDateOf(w, period) { const np = nextPeriod(period); const [y, m] = np.split('-').map(Number); return makeDateStr(y, m, Math.min(w.payday, daysInMonth(y, m))); }
// 지급일 → 정산 기간 (월급날 = 다음 달 지급, 전월 1일~말일 근무분)
function periodForPayDate(w, payDateStr) { return prevPeriod(periodOf(payDateStr)); }
const COUNTS_FOR_ATTENDANCE = ['working', 'pending', 'approved'];

// 주휴수당 (근로기준법 제18조 제3항, 시행령 제30조)
// - 대상: 4주 동안(근무 4주 미만이면 그 기간)을 평균한 1주 소정근로시간이 15시간 이상
//   (판정 창: 해당 주를 포함한 직전 4주, 고용 시작 전 주는 제외)
// - 지급: 그 주 소정근로일을 개근 (지각, 조퇴는 출근으로 인정, 미래 날짜는 개근 예정으로 봄)
// - 금액: min(4주 평균 소정근로, 40시간) / 40 × 8시간 × 시급
// - 소정근로 = 근로계약의 고정 스케줄(요일, 시간)만. 하루짜리 시간 변경, 단발 일정 추가/삭제, 추가 근무는 소정근로를 바꾸지 않음
//   고정 스케줄 자체를 바꾸면(fixedHistory) 적용일부터 새 소정근로로 계산. 주는 일요일이 속한 달에 귀속
function fixedPatternOn(w, dateStr) {
  const cur = { days: w.fixedDays || [], start: w.fixedStart, end: w.fixedEnd };
  const hist = (w.fixedHistory || []).slice().sort((a, b) => a.from.localeCompare(b.from));
  if (!hist.length) return cur;
  let pat = hist[0];
  hist.forEach(h => { if (h.from <= dateStr) pat = h; });
  return pat;
}
// 고정 스케줄 변경 (이력을 남겨 과거 주휴 계산이 바뀌지 않게)
function setFixedPattern(w, from, days, start, end) {
  if (!Array.isArray(w.fixedHistory) || !w.fixedHistory.length) {
    w.fixedHistory = [{ from: w.startDate || '1900-01-01', days: (w.fixedDays || []).slice(), start: w.fixedStart, end: w.fixedEnd }];
  }
  w.fixedHistory = w.fixedHistory.filter(h => h.from !== from);
  w.fixedHistory.push({ from, days: days.slice(), start, end });
  w.fixedDays = days.slice(); w.fixedStart = start; w.fixedEnd = end;
}
function weekSoMin(w, schedules, mon, sun) {
  let total = 0;
  for (let d = mon; d <= sun; d = addDays(d, 1)) {
    if (!inEmployment(w, d)) continue;
    const pat = fixedPatternOn(w, d);
    if ((pat.days || []).includes(getDowLabelByDateStr(d)) && pat.start && pat.end) total += minutesBetween(pat.start, pat.end);
  }
  return total;
}
function holidayWeeks(w, logs, schedules, period) {
  const [y, m] = period.split('-').map(Number);
  const first = makeDateStr(y, m, 1), last = makeDateStr(y, m, daysInMonth(y, m));
  let sun = first; while (parseDateStr(sun).getDay() !== 0) sun = addDays(sun, 1);
  const weeks = [];
  for (; sun <= last; sun = addDays(sun, 7)) {
    const mon = addDays(sun, -6);
    // 개근 판정 대상: 그 주에 남아 있는 근무일 중 사장님이 단발로 추가한 날(added)과 추가 근무를 뺀 날
    const so = schedules.filter(s => String(s.workerId) === String(w.id) && s.kind !== 'extra' && !s.added && s.dateStr >= mon && s.dateStr <= sun && inEmployment(w, s.dateStr));
    const soMin = weekSoMin(w, schedules, mon, sun);
    // 4주 평균은 온전히 고용된 주(월요일이 입사일 이후, 일요일이 마지막 근무일 이전)만으로 계산
    const fullWeek = (mk, sk) => mk >= (w.startDate || '1900-01-01') && (!w.endScheduledDate || sk <= w.endScheduledDate);
    let total = 0, n = 0;
    for (let k = 0; k < 4; k++) {
      const sk = addDays(sun, -7 * k), mk = addDays(sk, -6);
      if (sk < (w.startDate || '1900-01-01')) break;
      if (!fullWeek(mk, sk)) continue;
      total += weekSoMin(w, schedules, mk, sk); n += 1;
    }
    if (!n) { // 입사 첫 주처럼 온전한 주가 아직 없으면 다음 온전한 주의 계약 시간을 기준으로 판정
      let mk = addDays(mon, 7); while (!fullWeek(mk, addDays(mk, 6)) && mk < addDays(mon, 35)) mk = addDays(mk, 7);
      total = weekSoMin(w, schedules, mk, addDays(mk, 6)); n = 1;
    }
    const avgMin = total / n;
    const partial = !fullWeek(mon, sun);
    const past = so.filter(s => s.dateStr < TODAY_STR);
    const attended = past.every(s => logs.some(l => String(l.workerId) === String(w.id) && l.dateStr === s.dateStr && l.category === 'regular' && COUNTS_FOR_ATTENDANCE.includes(l.status)));
    const eligible = soMin > 0 && avgMin >= HOLIDAY_MIN_WEEKLY_MIN && attended;
    // 금액 기준: 온전한 주는 4주 평균 소정근로, 입사/퇴사로 잘린 주는 그 주 소정근로
    const basis = partial ? soMin : avgMin;
    const pay = eligible ? Math.round(Math.min(basis, 40 * 60) / (40 * 60) * 8 * wageOn(w, sun)) : 0;
    weeks.push({ mon, sun, soMin, avgMin, partial, attended, eligible, pay, confirmed: sun < TODAY_STR });
  }
  return weeks;
}

function computePeriod(w, allLogs, allSchedules, period) {
  const wid = String(w.id);
  const logs = allLogs.filter(l => String(l.workerId) === wid);
  const schedules = allSchedules.filter(s => String(s.workerId) === wid);
  const inP = d => periodOf(d) === period;
  let regularMin = 0, extraMin = 0, regularPay = 0, extraPay = 0, pendingMin = 0;
  const approvedLogs = [];
  logs.filter(l => inP(l.dateStr) && inEmployment(w, l.dateStr)).forEach(l => {
    const mins = logMinutes(l);
    if (l.status === 'approved') {
      approvedLogs.push(l);
      const pay = mins / 60 * wageOn(w, l.dateStr);
      if (l.category === 'extra') { extraMin += mins; extraPay += pay; } else { regularMin += mins; regularPay += pay; }
    } else if (l.status === 'pending' || l.status === 'working') pendingMin += mins;
  });
  // 예정 근무: 오늘 이후(오늘 포함) 일정 중 아직 기록이 없는 것
  const plannedScheds = schedules.filter(s => inP(s.dateStr) && s.dateStr >= TODAY_STR && s.kind !== 'extra' && inEmployment(w, s.dateStr)
    && !logs.some(l => l.dateStr === s.dateStr && l.category === 'regular' && COUNTS_FOR_ATTENDANCE.includes(l.status)));
  let plannedMin = 0, plannedPay = 0;
  plannedScheds.forEach(s => { const mm = minutesBetween(s.start, s.end); plannedMin += mm; plannedPay += mm / 60 * wageOn(w, s.dateStr); });
  const weeks = holidayWeeks(w, logs, schedules, period);
  const holidayConfirmed = weeks.filter(x => x.confirmed).reduce((a, x) => a + x.pay, 0);
  const holidayExpected = weeks.filter(x => !x.confirmed).reduce((a, x) => a + x.pay, 0);
  regularPay = Math.round(regularPay); extraPay = Math.round(extraPay); plannedPay = Math.round(plannedPay);
  const accrued = regularPay + extraPay + holidayConfirmed;
  const expected = accrued + plannedPay + holidayExpected;
  return {
    period, payDate: payDateOf(w, period), wage: currentWage(w),
    regularMin, extraMin, regularPay, extraPay, plannedMin, plannedPay, plannedScheds, pendingMin,
    holidayConfirmed, holidayExpected, holidayPay: holidayConfirmed + holidayExpected, weeks,
    accrued, expected, approvedLogs,
    complete: payDateOf(w, period) && makeDateStr(...nextPeriod(period).split('-').map(Number), 1) <= TODAY_STR
  };
}

// 다음 지급(오늘 이후 가장 가까운 월급날)과 그 정산 기간
function nextPayout(w) {
  let p = prevPeriod(periodOf(TODAY_STR));
  for (let i = 0; i < 3; i++) { if (payDateOf(w, p) >= TODAY_STR) return { period: p, payDate: payDateOf(w, p) }; p = nextPeriod(p); }
  return { period: p, payDate: payDateOf(w, p) };
}

// 카드 결제일 주기: (이전 결제일, 이번 결제일] 사이 지급된/지급될 급여를 이번 결제일에 정산
function billingCycle(billingDay) {
  const [ty, tm] = TODAY_STR.split('-').map(Number);
  let y = ty, m = tm;
  let bill = makeDateStr(y, m, Math.min(billingDay, daysInMonth(y, m)));
  if (bill < TODAY_STR) { m += 1; if (m > 12) { m = 1; y += 1; } bill = makeDateStr(y, m, Math.min(billingDay, daysInMonth(y, m))); }
  let py = y, pm = m - 1; if (pm < 1) { pm = 12; py -= 1; }
  const prev = makeDateStr(py, pm, Math.min(billingDay, daysInMonth(py, pm)));
  return { billDate: bill, prevBillDate: prev, billingMonth: periodOf(bill) };
}

// -------------------------------------------------------------------------
// 행동 데이터 트래커 (tab_event): 페이지뷰, 체류 10/30/60초(화면에 보일 때만), 클릭
// 클릭 라벨은 숫자와 사람 이름을 가려 개인정보와 이벤트 종류 폭증을 막는다
// -------------------------------------------------------------------------
function initPhase2Tracker(pageName, opts = {}) {
  const utm = currentUtm();
  const dev = deviceType();
  // maskNames: 배열 또는 함수(클릭할 때마다 현재 명단을 가져옴: 새로 추가한 알바생 이름도 가리기 위해)
  const getMaskNames = () => { try { const v = typeof opts.maskNames === 'function' ? opts.maskNames() : (opts.maskNames || []); return (v || []).map(String).filter(Boolean).sort((a, b) => b.length - a.length); } catch (e) { return []; } };
  function logEvent(eventName) {
    apiCall({ action: 'insert', table: 'tab_event', data: { id: getVisitorId(), event: pageName + ':' + eventName, utm, device: dev } });
  }
  if (!opts.skipPageView) logEvent('page_view');
  let visibleMs = 0, last = Date.now();
  const marks = [10, 30, 60], sent = {};
  setInterval(() => {
    const now = Date.now();
    if (!document.hidden) visibleMs += now - last;
    last = now;
    marks.forEach(s => { if (!sent[s] && visibleMs >= s * 1000) { sent[s] = true; logEvent('stay_' + s + 's'); } });
  }, 1000);
  document.addEventListener('click', (e) => {
    // 버튼, 링크뿐 아니라 onclick이 붙은 카드(홈 금액 카드, 인증 항목 등)도 기록
    const btn = e.target.closest('button, a, [onclick]');
    if (!btn) return;
    if (btn.id === 'sheetOverlay' || btn.id === 'sheetPanel') return; // 시트 바깥 탭(닫기)은 클릭으로 세지 않음
    // 버튼, 링크가 아닌 카드는 화면 글자(이름, 주소, 금액 등)가 섞이므로 data-track 고정 라벨이 있을 때만 기록
    const isCard = !/^(BUTTON|A)$/.test(btn.tagName);
    if (isCard && !btn.getAttribute('data-track')) return;
    let label = btn.getAttribute('data-track') || (btn.innerText || btn.getAttribute('aria-label') || '');
    label = label.replace(/\s+/g, ' ').trim();
    getMaskNames().forEach(n => { label = label.split(n).join('○'); });
    label = label.replace(/[0-9]+/g, '#').slice(0, 24);
    if (!label) return;
    logEvent('click_' + label);
  }, true);
  return logEvent;
}

// -------------------------------------------------------------------------
// 사장님 변경(일정/기록)을 상태에 적용: 사장님 앱(보낼 때, 다른 기기 재생)과 알바생 앱(확인 완료 시)이 같은 규칙 사용
// reason 끝의 '(추가 근무)'는 추가 근무 기록, '(기존 YYYY-MM-DD에서 이동)'은 일정 이동 표시
// -------------------------------------------------------------------------
function ownerEventDates(t, d, reason) {
  const moved = String(reason || '').match(/기존\s+(\d{4}-\d{2}-\d{2})에서\s*이동/);
  return moved && moved[1] !== d ? [d, moved[1]] : [d];
}
function snapshotDates(st, wid, dates) {
  wid = String(wid);
  const pick = arr => JSON.parse(JSON.stringify(arr.filter(x => String(x.workerId) === wid && dates.includes(x.dateStr))));
  const logs = pick(st.workLogs);
  const edits = {}; logs.forEach(l => { if (st.localEdits[l.id]) edits[l.id] = st.localEdits[l.id]; });
  const keys = {}; dates.forEach(d => { keys[d] = !!st.deletedSchedKeys[`${wid}|${d}`]; });
  return { wid, dates, schedules: pick(st.schedules), logs, edits, keys };
}
function restoreSnapshot(st, snap) {
  const hit = x => String(x.workerId) === snap.wid && snap.dates.includes(x.dateStr);
  st.schedules = st.schedules.filter(x => !hit(x)).concat(JSON.parse(JSON.stringify(snap.schedules)));
  const restoredIds = new Set(snap.logs.map(l => l.id));
  st.workLogs.filter(hit).forEach(l => { if (!restoredIds.has(l.id)) delete st.localEdits[l.id]; });
  st.workLogs = st.workLogs.filter(x => !hit(x)).concat(JSON.parse(JSON.stringify(snap.logs)));
  snap.logs.forEach(l => { if (snap.edits[l.id]) st.localEdits[l.id] = snap.edits[l.id]; else delete st.localEdits[l.id]; });
  snap.dates.forEach(d => { if (snap.keys[d]) st.deletedSchedKeys[`${snap.wid}|${d}`] = true; else delete st.deletedSchedKeys[`${snap.wid}|${d}`]; });
}
function applyOwnerEvent(st, wid, t, d, range, reason, rid) {
  wid = String(wid);
  const cat = /\(추가 근무\)\s*$/.test(String(reason || '')) ? 'extra' : 'regular';
  const live = l => String(l.workerId) === wid && l.status !== 'deleted';
  const schedOn = date => st.schedules.find(s => String(s.workerId) === wid && s.dateStr === date && s.kind !== 'extra');
  if (t === 'owner_schedule_confirm' && range) {
    const dates = ownerEventDates(t, d, reason);
    if (dates[1]) {
      st.schedules = st.schedules.filter(s => !(String(s.workerId) === wid && s.dateStr === dates[1] && s.kind !== 'extra'));
      st.deletedSchedKeys[`${wid}|${dates[1]}`] = true;
    }
    const ex = schedOn(d);
    // 하루만 바꾼 고정 일정은 'owner'로 표시해, 나중에 고정 스케줄을 다시 만들 때 덮어쓰지 않게 한다
    if (ex) { ex.start = range.start; ex.end = range.end; if (ex.kind === 'fixed') ex.kind = 'owner'; }
    else st.schedules.push({ id: 'own-' + rid, workerId: wid, dateStr: d, start: range.start, end: range.end, kind: 'owner', added: !dates[1] });
    delete st.deletedSchedKeys[`${wid}|${d}`];
  } else if (t === 'owner_log_confirm' && range) {
    const log = st.workLogs.find(l => live(l) && l.dateStr === d && l.category === cat);
    if (log) {
      log.start = range.start; log.end = range.end; log.minutes = minutesBetween(range.start, range.end); log.status = 'approved';
      st.localEdits[log.id] = { start: log.start, end: log.end, minutes: log.minutes };
    } else {
      st.workLogs.unshift({ id: 'own-log-' + rid, workerId: wid, dateStr: d, start: range.start, end: range.end, minutes: minutesBetween(range.start, range.end),
        category: cat, status: 'approved', gpsMode: 'owner', checkInTime: null, checkOutTime: null });
      if (cat === 'regular' && !schedOn(d)) st.schedules.push({ id: 'own-' + rid, workerId: wid, dateStr: d, start: range.start, end: range.end, kind: 'owner', added: true });
      if (cat === 'extra') st.schedules.push({ id: 'sx-own-' + rid, workerId: wid, dateStr: d, start: range.start, end: range.end, kind: 'extra' });
    }
  } else if (t === 'owner_schedule_delete') {
    st.schedules = st.schedules.filter(s => !(String(s.workerId) === wid && s.dateStr === d && s.kind !== 'extra'));
    st.deletedSchedKeys[`${wid}|${d}`] = true;
    if (d < TODAY_STR) st.workLogs.forEach(l => { if (live(l) && l.dateStr === d && l.category === 'regular') l.status = 'deleted'; });
  } else if (t === 'owner_log_delete') {
    const log = st.workLogs.find(l => live(l) && l.dateStr === d && l.category === cat && (!range || (l.start === range.start && l.end === range.end)))
      || st.workLogs.find(l => live(l) && l.dateStr === d && l.category === cat);
    if (log) {
      log.status = 'deleted';
      if (cat === 'extra') st.schedules = st.schedules.filter(s => !(String(s.workerId) === wid && s.dateStr === d && s.kind === 'extra'));
    }
  }
}
// 정산 기간 잠금: 명세가 승인(지급 확정)되었거나 지급된 기간은 기록을 바꿀 수 없다
function firstOpenPeriod(w, statusOf) {
  let p = periodOf(w.startDate || TODAY_STR);
  while (p < periodOf(TODAY_STR) && ['approved', 'paid'].includes(statusOf(p))) p = nextPeriod(p);
  return p;
}

// -------------------------------------------------------------------------
// 가입코드로 알바생 계정 연결 (index 온보딩, worker 설정 공용)
// 새 서버: worker_join (코드 한 건만 확인하고 연결 처리) / 구버전 서버: tab_worker 조회로 대체
// 코드가 발급된 시연방(store_id 'S_001-방코드')도 함께 알려 준다
// -------------------------------------------------------------------------
async function joinByInviteCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^JT-\d{4}$/.test(code)) return { ok: false, message: '가입코드는 JT-0000 형식이에요' };
  if (code === 'JT-4821') {
    try { localStorage.removeItem('jp_worker_identity'); } catch (e) {}
    return { ok: true, identity: { id: '1', name: '김민수' }, room: '', roomChanged: false, seed: true };
  }
  let row = null;
  const res = await apiCall({ action: 'worker_join', code }, { timeoutMs: 15000 });
  if (res && res.success && res.worker) row = res.worker;
  else if (!(res && res.error === 'NOT_FOUND')) {
    const all = await apiCall({ action: 'read', table: 'tab_worker' }, { timeoutMs: 15000 });
    row = ((all && all.rows) || []).slice().reverse().find(r => String(r.invite_code || '').toUpperCase() === code) || null;
    if (row) apiCall({ action: 'update_row', table: 'tab_worker', id: row.worker_id, invite_code: code, fields: { status: 'active' } });
  }
  if (!row) return { ok: false, message: '유효하지 않은 가입코드예요. 사장님께 다시 확인해 주세요' };
  const days = String(row.fixed_days || '').split(',').map(s => s.trim()).filter(Boolean);
  const identity = { id: String(row.worker_id), name: String(row.name || '알바생'), shortName: String(row.name || '알바').slice(-2),
    wageHistory: [{ from: '2026-01-01', wage: Math.max(MIN_WAGE_2026, Number(row.wage) || MIN_WAGE_2026) }], payday: Number(row.payday) || 10,
    fixedDays: days.length ? days : ['월'], fixedStart: formatSheetTime(row.fixed_start, '14:00'), fixedEnd: formatSheetTime(row.fixed_end, '18:00'),
    startDate: TODAY_STR, endScheduledDate: null };
  try { localStorage.setItem('jp_worker_identity', JSON.stringify(identity)); } catch (e) {}
  const sk = String(row.store_id || '');
  const room = sk.startsWith(STORE_ID + '-') ? normalizeRoom(sk.slice(STORE_ID.length + 1)) : '';
  const roomChanged = !!room && room !== getRoom();
  if (room) { try { localStorage.setItem('jp_room', room); } catch (e) {} }
  return { ok: true, identity, room, roomChanged };
}
