/* ============================================================
   세 페이지(번호 입력 · 궁합수 찾기 · 100회귀 분석)가 함께 쓰는 코드
   lotto_draws.js 다음, 각 페이지 스크립트 앞에 불러옵니다.
   모든 것은 window.LC 아래에 있습니다.
   ============================================================ */
(function(){
  'use strict';
  const DAY_MS = 864e5;
  const pad = n => String(n).padStart(2, '0');
  const isNum = n => Number.isInteger(n) && n >= 1 && n <= 45;
  function escapeHtml(v){
    return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // 공 색 (동행복권과 같은 구간: 1~10 노랑, 11~20 파랑, 21~30 빨강, 31~40 회색, 41~45 초록)
  function ballClass(n){
    if(n <= 10) return 'yellow';
    if(n <= 20) return 'blue';
    if(n <= 30) return 'red';
    if(n <= 40) return 'gray';
    return 'green';
  }

  /* ---------- 날짜 ("2026/10/10" ↔ UTC 시각) ----------
     strict: 연·월·일 사이에 / . - 년 월 같은 구분이 꼭 있어야 함 (OCR 글자 속 숫자를 날짜로 잘못 읽지 않게)
     loose : 20261010 처럼 붙여 써도 됨 */
  function parseDate(v, loose){
    const re = loose ? /(20\d{2})\s*[\/.\-년]?\s*(\d{1,2})\s*[\/.\-월]?\s*(\d{1,2})/
                     : /(20\d{2})\s*[\/.\-년]\s*(\d{1,2})\s*[\/.\-월]\s*(\d{1,2})/;
    const m = String(v || '').match(re);
    if(!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if(mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const t = Date.UTC(y, mo - 1, d);
    const back = new Date(t);
    return back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t : null;
  }
  function fmtDate(t){ const d = new Date(t); return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`; }
  // 오늘 날짜 (이 컴퓨터의 날짜 기준, 시각은 버림)
  function todayUTC(){ const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); }

  /* ---------- 당첨번호 저장소 ----------
     기본 = lotto_draws.js (GitHub에 올린 파일)
     추가분 = 이 브라우저 localStorage (궁합수 찾기에서 직접 추가·자동으로 가져온 회차, 같은 회차면 추가분 우선)
     한 회차 = {r: 회차, d: 추첨일, m: [번호 6개, 작은 순], b: 보너스} */
  const DB_KEY = 'lottoCompatDraws';
  const toDraw = a => Array.isArray(a)
    ? {r: Number(a[0]), d: String(a[1] ?? ''), m: a.slice(2, 8).map(Number).sort((x, y) => x - y), b: Number(a[8])}
    : {r: NaN, d: '', m: [], b: NaN};
  const toRow = x => [x.r, x.d, ...x.m, x.b];
  const sameDraw = (x, y) => x.d === y.d && x.b === y.b && x.m.join() === y.m.join();
  function validDraw(x){
    return Number.isInteger(x.r) && x.r >= 1 && Array.isArray(x.m) && x.m.length === 6 && x.m.every(isNum)
      && isNum(x.b) && new Set([...x.m, x.b]).size === 7;
  }
  // 불러오기: 검사를 통과한 회차만. GitHub 파일에 이미 같은 내용이 들어간 추가분은 정리
  function loadDraws(){
    const baseMap = new Map(), localMap = new Map();
    (Array.isArray(window.LOTTO_DRAWS) ? window.LOTTO_DRAWS : []).forEach(a => { const x = toDraw(a); if(validDraw(x)) baseMap.set(x.r, x); });
    let dropped = false;
    try{
      JSON.parse(localStorage.getItem(DB_KEY) || '[]').forEach(a => {
        const x = toDraw(a);
        if(!validDraw(x)){ dropped = true; return; }
        if(baseMap.has(x.r) && sameDraw(baseMap.get(x.r), x)){ dropped = true; return; }
        localMap.set(x.r, x);
      });
    }catch(e){}
    const db = {baseMap, localMap, draws: [], byRound: new Map()};
    rebuild(db);
    if(dropped) saveLocal(db);
    return db;
  }
  function rebuild(db){
    const all = new Map(db.baseMap);
    db.localMap.forEach((x, r) => all.set(r, x));
    db.draws = [...all.values()].sort((a, b) => a.r - b.r);
    db.byRound = all;
    return db;
  }
  function saveLocal(db){
    try{ localStorage.setItem(DB_KEY, JSON.stringify([...db.localMap.values()].sort((a, b) => a.r - b.r).map(toRow))); }catch(e){}
  }
  // 회차 하나 넣기 (검사 실패면 false)
  function putDraw(db, x){
    x = {...x, m: [...x.m].map(Number).sort((a, b) => a - b), r: Number(x.r), b: Number(x.b)};
    if(!validDraw(x)) return false;
    if(db.baseMap.has(x.r) && sameDraw(db.baseMap.get(x.r), x)) db.localMap.delete(x.r);
    else db.localMap.set(x.r, x);
    return true;
  }

  /* ---------- 회차 ↔ 날짜 ----------
     기준점 = 가지고 있는 당첨번호 중 가장 최근 회차와 그 추첨일 (매주 토요일 추첨)
     자료가 없을 때만 예전 기준(1245회 = 2026/10/10)을 씀 */
  const FALLBACK_ANCHOR = {r: 1245, t: Date.UTC(2026, 9, 10)};
  let anchorCache = null;
  function anchor(db){
    if(!db && anchorCache) return anchorCache;
    const draws = (db || loadDraws()).draws;
    for(let i = draws.length - 1; i >= 0; i--){
      const t = parseDate(draws[i].d, true);
      if(t != null && new Date(t).getUTCDay() === 6) return (anchorCache = {r: draws[i].r, t});
    }
    return (anchorCache = FALLBACK_ANCHOR);
  }
  function resetAnchor(){ anchorCache = null; }
  // 발행일 t가 속한 회차: 토요일 추첨일 당일은 그 회차, 일요일부터는 다음 회차
  // (토요일 저녁 8시 판매 마감 뒤에 산 표는 다음 회차지만, 날짜만으로는 알 수 없음)
  function roundFromDate(t){ const a = anchor(); return a.r + Math.ceil((t - a.t) / DAY_MS / 7); }
  // 회차 r의 추첨일(토요일)
  function dateOfRound(r){ const a = anchor(); return a.t + (r - a.r) * 7 * DAY_MS; }

  /* ---------- 오래된 자료 알림 ----------
     최신 회차 추첨일이 14일 넘게 지났으면 페이지 맨 위에 알림 */
  const STALE_DAYS = 14;
  function staleInfo(db){
    const L = db.draws[db.draws.length - 1];
    if(!L) return null;
    const t = parseDate(L.d, true);
    if(t == null) return null;
    const days = Math.floor((todayUTC() - t) / DAY_MS);
    return {latest: L, days, missing: Math.floor(days / 7), stale: days > STALE_DAYS};
  }
  // where: 알림을 넣을 요소 (그 맨 앞에 넣음). fixHtml: 고치는 방법 안내
  function renderStale(db, where, fixHtml){
    let box = document.getElementById('staleNotice');
    const s = staleInfo(db);
    if(!s || !s.stale){ if(box) box.remove(); return; }
    if(!box){
      box = document.createElement('div');
      box.id = 'staleNotice';
      box.className = 'stale-notice';
      box.setAttribute('role', 'status');
      where.insertBefore(box, where.firstChild);
    }
    box.innerHTML = `⚠️ 당첨번호 자료가 <b>제 ${s.latest.r}회 (${escapeHtml(s.latest.d)})</b>에서 멈춰 있습니다. `
      + `그 뒤로 약 <b>${s.missing}회</b>가 빠져 있어, 최근 회차가 통계에 들어가지 않습니다. ${fixHtml || ''}`;
  }

  /* ---------- 통계 기준선 ----------
     번호 total개가 1~45에 고르게 나왔다면 한 번호당 평균 몇 번인지 */
  function average(total, kinds = 45){ return kinds ? total / kinds : 0; }
  const fmtAvg = a => (Math.round(a * 10) / 10).toFixed(1).replace(/\.0$/, '');
  function averageNote(total, kinds = 45){
    if(!total) return '';
    return `고르게 나왔다면 한 번호당 <b>평균 ${fmtAvg(average(total, kinds))}회</b> (번호 ${total.toLocaleString()}개 ÷ ${kinds})`;
  }
  // 횟수별 줄 목록 사이에 끼울 기준선. 줄은 횟수 순으로 정렬된 상태여야 함
  function avgLineHtml(total, kinds = 45){
    return total ? `<div class="avg-line"><span>평균 ${fmtAvg(average(total, kinds))}회</span></div>` : '';
  }
  // counts: 줄마다의 횟수 배열(그려진 순서), 같은 길이의 htmls에 기준선을 알맞은 자리에 끼움
  function withAvgLine(counts, htmls, total, kinds = 45){
    if(!total || !counts.length) return htmls.join('');
    const avg = average(total, kinds), desc = counts.length < 2 || counts[0] >= counts[counts.length - 1];
    let at = counts.findIndex(c => desc ? c < avg : c > avg);
    if(at < 0) at = counts.length;
    const out = htmls.slice();
    out.splice(at, 0, avgLineHtml(total, kinds));
    return out.join('');
  }

  // 알림·기준선 모양 (세 페이지 공통)
  const css = document.createElement('style');
  css.textContent = `
.stale-notice{background:#fff6e5;border:1px solid #f0c674;color:#6b4a07;border-radius:12px;padding:11px 14px;margin:0 0 16px;font-size:14px;line-height:1.6}
.stale-notice a{color:#2453b8;font-weight:700}
.avg-line{display:flex;align-items:center;gap:8px;margin:2px 0;color:#2f6fed;font-size:12px;font-weight:700}
.avg-line::before,.avg-line::after{content:"";flex:1;border-top:1px dashed #9db8ef}
.avg-note{font-size:13px;color:#4a5160;margin:4px 0 8px}
@media print{.stale-notice{display:none !important}}`;
  document.head.appendChild(css);

  window.LC = {
    DAY_MS, pad, isNum, escapeHtml, ballClass,
    parseDate, fmtDate, todayUTC,
    DB_KEY, toDraw, toRow, sameDraw, validDraw, loadDraws, rebuild, saveLocal, putDraw,
    anchor, resetAnchor, roundFromDate, dateOfRound,
    STALE_DAYS, staleInfo, renderStale,
    average, fmtAvg, averageNote, avgLineHtml, withAvgLine
  };
})();
