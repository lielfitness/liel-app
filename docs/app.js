/* Liel Fitness – אפליקציית ניהול (שלב 1: לידים + בית) */
(function () {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* פרטי */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* פרטי */ } },
  };

  const state = {
    session: LS.get('lf_session'),
    email: LS.get('lf_email') || '',
    role: LS.get('lf_role') || '',
    realRole: LS.get('lf_role') || '',
    viewAs: LS.get('lf_viewas') || '',   // 'leads' = אדמין צופה כמו שי
    bookingUrl: '',
    leads: null,          // מטמון רשימת הלידים
    meta: null,           // statuses, zoomResults, hasUpdatedCol
    alertsCount: 0,
    filter: LS.get('lf_filter') || 'active',
    search: '',
    month: null,
    undoCount: 0,
    redoCount: 0,
    unread: 0,
  };

  const $app = document.getElementById('app');

  // ---------- זיכרון מקומי (לפי משתמש ותצוגה). נמחק ביציאה. ----------
  const store = {
    key(name) { return 'lf_c:' + (state.email || '') + ':' + (state.viewAs || '') + ':' + name; },
    get(name) { try { const v = LS.get(this.key(name)); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set(name, data) { try { LS.set(this.key(name), JSON.stringify(data)); } catch (e) { /* מקום */ } },
    clearAll() {
      // התור של השמירות (outbox) לא נמחק ביציאה: אחרי כניסה מחדש הוא נשלח לשרת
      try { Object.keys(localStorage).filter((k) => k.indexOf('lf_c:') === 0 && !/:outbox$/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* */ }
    },
  };

  // ---------- מדידת זמנים (מוצג רק עם ?debug=1) ----------
  if (/[?&]debug=1/.test(location.search)) LS.set('lf_debug', '1');
  if (/[?&]debug=0/.test(location.search)) LS.del('lf_debug');
  const timings = [];
  function logTiming(action, total, server, phases) {
    timings.unshift(`${action}: ${(total / 1000).toFixed(2)} שנ׳` + (server != null ? ` (שרת ${(server / 1000).toFixed(2)})` : '') +
      (phases ? ' [' + phases.join(' · ') + ']' : ''));
    timings.length = Math.min(timings.length, 8);
    if (LS.get('lf_debug') !== '1') return;
    let el = document.getElementById('dbg');
    if (!el) { el = document.createElement('div'); el.id = 'dbg'; document.body.appendChild(el); }
    el.innerHTML = timings.map(esc).join('<br>');
  }
  let navSeq = 0;   // מתחלף בכל מעבר מסך – כדי שתשובה מאוחרת לא תצייר מסך ישן
  const FINAL = ['נסגר', 'לא מעוניין', 'לא רלוונטי', 'Ghosting'];

  // ---------- עזרים ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtIso(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  function fmtTs(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function daysAgo(ms) {
    if (!ms) return null;
    return Math.floor((Date.now() - ms) / 864e5);
  }
  function ils(n) { return '₪' + Number(n || 0).toLocaleString('he-IL'); }
  function toast(msg, isError) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.className = ''; }, isError ? 4500 : 2200);
  }
  function telHref(phone) {
    const d = String(phone || '').replace(/[^\d+]/g, '');
    return d ? 'tel:' + d : '';
  }
  function waNumber(phone) {
    let d = String(phone || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('972')) return d;
    if (d.startsWith('0')) return '972' + d.slice(1);
    if (d.length === 9 && d.startsWith('5')) return '972' + d;
    return d;
  }
  function waHref(lead) {
    const n = waNumber(lead.phone);
    if (!n) return '';
    const first = String(lead.name || '').split(/[\s|]+/)[0] || '';
    const me = (CFG.senderNames || {})[state.role] || '';
    const text = String(CFG.waTemplate || '').replace('{name}', first).replace('{me}', me);
    return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
  }
  // צבע לכל סטטוס – לפי הרשימה הנפתחת בגיליון (רקע, טקסט)
  const STATUS_COLORS = {
    'ליד חדש': ['#d0e4f5', '#0b4a80'],
    'ניסיון שיחה': ['#ffe5a0', '#473821'],
    'WA נשלח': ['#fff3cd', '#7a5a00'],
    'שיחה בוצעה': ['#d4edda', '#155724'],
    'זום נקבע': ['#11734b', '#d4edbc'],
    'פגישה בוטלה': ['#ffcc99', '#993f00'],
    'נסגר': ['#b2dfdb', '#004d40'],
    'Ghosting': ['#3d3d3d', '#e5e5e5'],
    'לא מעוניין': ['#b10202', '#ffcfc9'],
    'עתידי': ['#e6cff2', '#5a3286'],
    'לא רלוונטי': ['#ffcfc9', '#b10202'],
  };
  function statusStyle(key) {
    const c = STATUS_COLORS[key];
    return c ? `background:${c[0]};color:${c[1]};border-color:${c[0]}` : '';
  }
  function statusPill(s, key) {
    if (!s) return '<span class="pill warn">ללא סטטוס</span>';
    return `<span class="pill" style="${statusStyle(key || String(s).trim())}">${esc(s)}</span>`;
  }
  function isAdmin() { return state.role === 'admin'; }
  function isTrainer() { return state.role === 'trainer'; }   // נדב (13/12/2026)
  function homeHash() { return isAdmin() ? '#/home' : isTrainer() ? '#/tcoach' : '#/leads'; }
  /** הסטטוס המנורמל מהשרת (בלי רווחים מיותרים / כתיב שונה) */
  function sk(l) { return l.statusKey != null ? l.statusKey : String(l.status || '').trim(); }

  // ---------- API ----------
  // ---------- גרסה חדשה: בודקים כל 5 דקות ובכל חזרה לאפליקציה; נטענת לבד כשלא באמצע פעולה ----------
  let newVersionShown = false;
  function checkNewVersion() {
    if (!APP_VERSION) return;
    fetch('index.html?_=' + Date.now(), { cache: 'no-store' }).then((r) => r.text()).then((html) => {
      const m = html.match(/app\.js\?v=(\d+)/);
      if (!m || Number(m[1]) <= Number(APP_VERSION)) return;
      const busy = Object.keys(pendingByLead).length || syncN > 0 || obFresh().length || isEditing() || document.querySelector('.sheet-backdrop, .booking-overlay');
      if (!busy) { location.reload(); return; }
      if (newVersionShown) return;
      newVersionShown = true;
      const bar = document.createElement('div');
      bar.className = 'update-bar';
      bar.innerHTML = '<span>גרסה חדשה של האפליקציה</span><button class="btn small">רענן</button>';
      bar.querySelector('button').onclick = refreshApp;
      document.body.appendChild(bar);
    }).catch(() => {});
  }
  setInterval(() => { if (document.visibilityState === 'visible') checkNewVersion(); }, 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(checkNewVersion, 1500); });
  setTimeout(checkNewVersion, 15000);

  // הגרסה שרצה עכשיו (מתוך app.js?v=N) – נשלחת לשרת, כדי לזהות גרסה ישנה מהזיכרון של הדפדפן
  const APP_VERSION = (() => { try { return (document.currentScript.src.match(/[?&]v=(\d+)/) || [])[1] || ''; } catch (e) { return ''; } })();
  // ---------- שגיאת JS: לא משאירים מסך שחור/לבן, ושומרים לאבחון (23/11/2026) ----------
  // נשמר רק: מסך (בלי מזהים), הודעה, מקום בקוד, מכשיר/דפדפן, גרסה. השרת מסתיר מספרים ארוכים ומיילים.
  let clientErrN = 0;
  function reportClientError(msg, where) {
    try {
      if (++clientErrN > 5 || !state.session) return;
      const ua = navigator.userAgent;
      const dev = (/iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'אחר') +
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches ? ' · מסך הבית' : ' · דפדפן') +
        ' · ' + ((ua.match(/(CriOS|Chrome|FxiOS|Firefox|Version)\/[\d.]+/) || [''])[0]);
      fetch(CFG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'clientLog', session: state.session, v: APP_VERSION,
          screen: location.hash.replace(/\/[^/]{6,}/g, '/:id'), msg: String(msg || '').slice(0, 300), where: String(where || '').slice(0, 120), ua: dev }) }).catch(() => {});
    } catch (e) { /* */ }
  }
  /** רענון ביוזמת המשתמש (פס השגיאה / גרסה חדשה) בלי לאבד טופס פתוח (24/12/2026): "הוספת ליד" נשמר כטיוטה ונפתח שוב; טופס אחר – שואלים קודם */
  function refreshApp() {
    let ask = false;
    try {
      if (document.getElementById('al-name')) LS.set('lf_reopen', 'add-lead');
      else {
        ask = !!document.querySelector('.booking-overlay') || (location.hash.indexOf('#/lead/') === 0 && cardDirty()) ||
          Array.from(document.querySelectorAll('.sheet-backdrop input, .sheet-backdrop textarea, .sheet-backdrop select')).some((x) =>
            x.type === 'checkbox' || x.type === 'radio' ? x.checked !== x.defaultChecked
              : x.tagName === 'SELECT' ? x.selectedIndex > 0 && !x.options[x.selectedIndex].defaultSelected : x.value !== x.defaultValue);
      }
    } catch (e) { /* הרענון חייב לעבוד גם אחרי קריסה */ }
    if (ask && !confirm('יש טופס פתוח, ומה שמולא בו ולא נשמר יימחק. לרענן בכל זאת?')) return;
    location.reload();
  }
  /** הפס האדום: כשחלון פתוח – שורה בתוך החלון, מעל השדות (לא צף עליהם). כשהחלון נסגר – חוזר לתחתית המסך. */
  let errBar = null;
  function placeErrorBar() {
    if (!errBar) return;
    const box = Array.from(document.querySelectorAll('.sheet-backdrop .sheet, .booking-overlay')).pop();
    const to = box || document.body;
    if (errBar.parentNode === to) return;
    errBar.classList.toggle('in-form', !!box);
    if (box && box.classList.contains('booking-overlay')) box.insertBefore(errBar, box.children[1] || null);
    else if (box) box.prepend(errBar);
    else to.appendChild(errBar);
  }
  function showErrorBar() {
    if (errBar) return;
    const bar = errBar = document.createElement('button');
    bar.id = 'err-bar'; bar.type = 'button';
    bar.textContent = 'משהו השתבש - לחצי כאן לרענון';
    bar.onclick = refreshApp;
    placeErrorBar();
    new MutationObserver(placeErrorBar).observe(document.body, { childList: true });   // חלון נפתח / נסגר
  }
  window.addEventListener('error', (e) => {
    if (!e || !e.message) return;   // שגיאת טעינה של תמונה/סקריפט חיצוני – לא קריסה של האפליקציה
    // "Script error." בלי קובץ ושורה = סקריפט חיצוני (24/12/2026). שגיאה בקוד שלנו תמיד מגיעה עם קובץ ושורה, כי הוא נטען מאותו אתר.
    if (/^script error\.?$/i.test(String(e.message).trim()) && !e.filename && !e.lineno) return;
    reportClientError(e.message, (String(e.filename || '').split('/').pop() || '') + ':' + (e.lineno || '') + ':' + (e.colno || ''));
    showErrorBar();
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e && e.reason;
    if (!(r instanceof TypeError || r instanceof ReferenceError || r instanceof RangeError)) return;   // שגיאות רשת/שרת מטופלות במקום
    reportClientError(r.message, String(r.stack || '').split('\n')[1] || '');
    showErrorBar();
  });
  const PERF_LOCAL = { updateLead: 1, markAttempt: 1, undo: 1, redo: 1 };
  // פעולות שכותבות לשרת: בזמן שהן בדרך מופיע "שומר…", האפליקציה לא נטענת מחדש לגרסה חדשה, ו-🔄 מחכה להן.
  // (שמירות של לידים, ↶/↷ ומאמנים – מסומנות כבר במקום אחר)
  const WRITE_ACTIONS = { unidAssign: 1, unidDismiss: 1, lateClear: 1, gapClear: 1, debtClear: 1, anomClear: 1, invClear: 1, coachDelete: 1, lateCharge: 1, coachRenew: 1, finDecide: 1,
    finAddIncome: 1, finAddExpense: 1, finRemoveManual: 1, online: 1, assignZoom: 1, dismissZoom: 1,
    addLead: 1, deleteLead: 1, cancelZoom: 1, pendingBooking: 1, runMeetings: 1, onboard: 1, onboardRerun: 1 };
  // ---------- חיבור: קריאות (לא שמירות) – הגבלת זמן, ניסיון חוזר לבד, ושורה אפורה רק אחרי 3 כישלונות ----------
  // קריאה לא משנה כלום בשרת, לכן בטוח לנסות שוב. שמירות לא כאן (יש להן תור משלהן).
  const READ_ACTIONS = { me: 1, listLeads: 1, listGhosting: 1, month: 1, zoomAlerts: 1, home: 1, getLead: 1, undoCount: 1,
    notifications: 1, coaches: 1, coach: 1, finance: 1, onboardList: 1, perfLog: 1 };
  const READ_TIMEOUT_MS = 15000, READ_WAITS = [1500, 4000];
  let lastVisibleAt = 0;   // חזרה מהרקע (לא פתיחה ראשונה)
  const appStartAt = Date.now();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lastVisibleAt = Date.now(); });
  /** כישלונות רשת נרשמים במכשיר ונשלחים לשרת עם הבקשה הבאה שמצליחה (שורת netFail ב"ביצועים") */
  function netFailLog(x) {
    try { const l = JSON.parse(LS.get('lf_netfail') || '[]'); l.push(x); LS.set('lf_netfail', JSON.stringify(l.slice(-20))); } catch (e) { /* */ }
  }
  function isNetErr(e) { return e && e.code === 'NET'; }
  async function apiRead(action, params) {
    // חזרה מהרקע: הרשת באייפון צריכה רגע להתעורר – הבקשה הראשונה מחכה עד חצי שנייה מהחזרה
    const sinceVis = Date.now() - lastVisibleAt;
    if (sinceVis < 500) await new Promise((r) => setTimeout(r, 500 - sinceVis));
    for (let i = 0; ; i++) {
      const t0 = Date.now();
      try {
        const d = await apiRaw(action, params, READ_TIMEOUT_MS);
        if (i > 0) netFailLog({ t: Date.now(), a: action, kind: 'recovered', n: i + 1 });
        netOk();
        return d;
      } catch (e) {
        if (!isNetErr(e)) throw e;
        netFailLog({ t: t0, a: action, kind: e.kind || 'network', n: i + 1, vis: t0 - (lastVisibleAt || appStartAt), ret: lastVisibleAt ? 1 : 0,
          on: navigator.onLine ? 1 : 0, ms: Date.now() - t0 });
        if (i >= READ_WAITS.length) { netDown(); throw e; }
        await new Promise((r) => setTimeout(r, READ_WAITS[i]));
      }
    }
  }
  /** שורה אפורה קטנה: "לא מעודכן – אין חיבור". נעלמת לבד בקריאה הבאה שמצליחה. */
  function netDown() {
    let el = document.getElementById('net-stale');
    if (!el) {
      el = document.createElement('button'); el.id = 'net-stale'; el.type = 'button';
      el.textContent = 'אין חיבור · לחץ לנסות שוב';
      el.onclick = () => { el.textContent = 'מנסה…'; softRefresh(); setTimeout(() => { if (el.isConnected) el.textContent = 'אין חיבור · לחץ לנסות שוב'; }, 6000); };
      document.body.appendChild(el);
    }
  }
  function netOk() { const el = document.getElementById('net-stale'); if (el) el.remove(); }
  function api(action, params) {
    if (READ_ACTIONS[action]) return apiRead(action, params);
    const p = apiRaw(action, params);
    if (!WRITE_ACTIONS[action]) return p;
    syncStart();
    if (action !== 'runMeetings' && action !== 'onboard' && action !== 'onboardRerun') trackOp(p);   // 🔄 לא מחכה לפעולות הארוכות
    p.then(syncEnd, syncEnd);
    return p;
  }
  const WRITE_LABELS = { unidAssign: 'פגישה לא מזוהה - שיוך', unidDismiss: 'פגישה לא מזוהה - לא שייך לאף מאמן', lateClear: 'נקה - ביטול מאוחר', gapClear: 'נקה - 3 שבועות בלי פגישה', debtClear: 'נקה - חייבים', anomClear: 'נקה - חריג', invClear: 'נקה - התאמת חשבוניות', coachDelete: 'מחיקת מאמן',
    lateCharge: 'סימון לחיוב / ביטול סימון', coachEdit: 'עריכת מאמן', coachRenew: 'חידוש חבילה', finDecide: 'עסקי / פרטי', finAddIncome: 'הכנסה ידנית', finAddExpense: 'הוצאה ידנית',
    finRemoveManual: 'מחיקת תנועה ידנית', online: 'מתאמני אונליין', assignZoom: 'שיוך זום', dismissZoom: 'התעלמות מזום' };
  /** פעולה שכותבת לשרת (לא שמירת ליד): נכנסת לתור – נשלחת גם אם האפליקציה נסגרת, ומבוצעת בשרת פעם אחת (opId) */
  function sendWrite(action, params) {
    const opId = newOpId();
    const p = Object.assign({}, params, { opId });
    const who = params.coach || params.name || params.desc || '';
    obAdd({ opId, action, desc: (WRITE_LABELS[action] || action) + (params.undo ? ' (↶)' : '') + (who ? ' - ' + who : ''), at: Date.now(), params: p });
    return writeNetRetry(action, p).then((d) => {
      obRemove(opId);
      // הפעולה כבר בוצעה בעבר (רישום קבוע בשרת) – אין תוצאה מלאה להחיל; המסך נשאר כפי שהוא ומתרענן מהשרת
      if (d && d.duplicate && d.durable) { softRefresh(); return new Promise(() => {}); }
      return d;
    }, (e) => {
      if (e.code === 'BUSY') { busyQueued(); return new Promise(() => {}); }   // נשאר בתור; המסך נשאר כפי שהוא
      if (e.code !== 'AUTH') obRemove(opId); throw e;
    });
  }
  /**
   * שמירה דרך sendWrite: הבקשה לא הגיעה לשרת / התשובה לא חזרה (בעיית רשת, למשל רגע אחרי חזרה מהרקע) –
   * עוד 2 ניסיונות לבד (אותו opId – השרת מבצע פעם אחת). שגיאה מהשרת עצמו (עם code) – מוצגת מיד כמו שהיא.
   * כל כישלון רשת נרשם ב"ביצועים" (netFail) כדי שאפשר יהיה לראות מה קרה.
   */
  // רק פעולות שהשרת מבצע "פעם אחת" לפי opId (OP_ONCE_ ב-server/src/Main.gs) מקבלות ניסיון חוזר אוטומטי.
  // פעולה חדשה שלא ברשימה – בלי ניסיון חוזר (שגיאת רשת מוצגת מיד), עד שתתווסף גם לכאן וגם ל-OP_ONCE_ בשרת.
  const NET_RETRY_OK = { unidAssign: 1, unidDismiss: 1, lateClear: 1, gapClear: 1, debtClear: 1, anomClear: 1, invClear: 1, coachDelete: 1, lateCharge: 1, coachRenew: 1, finDecide: 1,
    finAddIncome: 1, finAddExpense: 1, finRemoveManual: 1, online: 1, assignZoom: 1, dismissZoom: 1, reminderSave: 1, reminderSet: 1,
    remCatSave: 1, remCatDelete: 1 };
  async function writeNetRetry(action, p) {
    if (!NET_RETRY_OK[action] || !p.opId) return apiBusyRetry(action, p);
    const waits = [1500, 4000];
    const sinceVis = Date.now() - lastVisibleAt;
    if (sinceVis < 500) await new Promise((r) => setTimeout(r, 500 - sinceVis));
    for (let i = 0; ; i++) {
      const t0 = Date.now();
      try {
        const d = await apiBusyRetry(action, p);
        if (i > 0) netFailLog({ t: Date.now(), a: action, kind: 'recovered', n: i + 1 });
        return d;
      } catch (e) {
        if (e.code) throw e;   // תשובה מהשרת (שגיאה אמיתית / עסוק / הרשאה)
        netFailLog({ t: t0, a: action, kind: 'write', n: i + 1, vis: t0 - (lastVisibleAt || appStartAt), ret: lastVisibleAt ? 1 : 0, on: navigator.onLine === false ? 0 : 1 });
        if (i >= waits.length) throw new Error(e.message === 'תשובה לא תקינה מהשרת' ? 'תשובה לא תקינה מהשרת (ניסיתי 3 פעמים)' : 'אין חיבור לשרת (ניסיתי 3 פעמים). בדקו אינטרנט ונסו שוב.');
        await new Promise((r) => setTimeout(r, waits[i]));
      }
    }
  }
  /** אחרי 3 תשובות "עסוק": השינוי נשאר בתור ועל המסך, ונשלח שוב לבד (בחזרה לאפליקציה / בפתיחה הבאה) – לא שגיאה */
  function busyQueued() { toast('⏳ השרת עסוק - השינוי שמור בתור ויישלח שוב לבד'); }
  /** השרת עסוק (נעילה) – ניסיון חוזר אוטומטי (אותו opId – מבוצע פעם אחת בלבד) */
  /** "עדיין רץ" (אותה פעולה כבר רצה בשרת) – לא הצלחה: מטופל כמו "עסוק" (נשאר בתור עד "בוצע" / "כבר בוצע") */
  function notRunning(d) { if (d && d.duplicate && d.running) throw Object.assign(new Error('הפעולה עדיין רצה בשרת'), { code: 'BUSY' }); return d; }
  async function apiBusyRetry(action, p) {
    const waits = [1500, 4000];
    for (let i = 0; ; i++) {
      try { return notRunning(await api(action, p)); } catch (e) {
        if (e.code !== 'BUSY' || i >= waits.length) throw e;
        await new Promise((r) => setTimeout(r, waits[i]));
      }
    }
  }
  async function apiRaw(action, params, timeoutMs) {
    if (!CFG.apiUrl) throw new Error('האתר עוד לא מחובר לשרת (חסר apiUrl ב-config.js)');
    const body = Object.assign({ action, session: state.session, v: APP_VERSION }, params || {});
    if (state.viewAs && action !== 'login') body.viewAs = state.viewAs;
    if (LS.get('lf_debug') === '1') body.debug = true;
    // כישלונות רשת קודמים – נשלחים עם הבקשה הזו (רק לרישום ב"ביצועים"); נמחקים מהמכשיר אחרי תשובה תקינה
    // רק בקשה אחת בכל רגע נושאת אותם (כדי שלא יירשמו פעמיים)
    let nf = null;
    if (action !== 'login' && !apiRaw.nfBusy) { try { nf = JSON.parse(LS.get('lf_netfail') || 'null'); } catch (e) { nf = null; } }
    if (nf && nf.length) { body.netFails = nf; apiRaw.nfBusy = true; } else nf = null;
    let res;
    const t0 = performance.now();
    const ctl = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    // קריאה (עם הגבלת זמן): code=NET → ניסיון חוזר לבד. שמירה: בדיוק כמו קודם (שגיאה בלי code = "אין חיבור", נשארת בתור)
    const netErr = (kind) => (timeoutMs ? Object.assign(new Error(kind === 'timeout' ? 'השרת לא ענה בזמן. נסו שוב.' : 'אין חיבור לשרת. בדקו אינטרנט ונסו שוב.'), { code: 'NET', kind })
      : new Error('אין חיבור לשרת. בדקו אינטרנט ונסו שוב.'));
    let out;
    try {
      try {
        res = await fetch(CFG.apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body),
          signal: ctl ? ctl.signal : undefined,
        });
      } catch (e) {
        throw netErr(ctl && ctl.signal.aborted ? 'timeout' : 'network');
      }
      try { out = await res.json(); } catch (e) {
        if (ctl && ctl.signal.aborted) throw netErr('timeout');
        // דף שגיאה של גוגל במקום תשובה – בקריאה זה נחשב תקלה זמנית (ניסיון חוזר)
        if (timeoutMs) throw Object.assign(new Error('תשובה לא תקינה מהשרת'), { code: 'NET', kind: 'bad-response ' + res.status });
        throw new Error('תשובה לא תקינה מהשרת');
      }
    } finally { if (timer) clearTimeout(timer); if (nf) apiRaw.nfBusy = false; }
    if (nf) {
      try {
        const sent = {}; nf.forEach((x) => { sent[x.t + '|' + x.a + '|' + x.n + '|' + x.kind] = 1; });
        const left = JSON.parse(LS.get('lf_netfail') || '[]').filter((x) => !sent[x.t + '|' + x.a + '|' + x.n + '|' + x.kind]);
        if (left.length) LS.set('lf_netfail', JSON.stringify(left)); else LS.del('lf_netfail');
      } catch (e) { /* */ }
    }
    logTiming(action, performance.now() - t0, out.ms, out.data && out.data.phases);
    if (PERF_LOCAL[action]) {
      try {
        const l = JSON.parse(LS.get('lf_perf') || '[]');
        l.push({ t: Date.now(), a: action, total: Math.round(performance.now() - t0), server: out.ms || 0 });
        LS.set('lf_perf', JSON.stringify(l.slice(-30)));
      } catch (e) { /* */ }
    }
    if (!out.ok) {
      if (out.code === 'AUTH') { logout(true); }
      const err = new Error(out.error || 'שגיאה');
      err.code = out.code;
      throw err;
    }
    return action === 'login' ? out : out.data;
  }

  // ---------- כניסה ----------
  function logout(silent) {
    state.session = null; state.role = ''; state.email = ''; state.leads = null;
    store.clearAll(); undoStack = null;
    state.viewAs = ''; state.realRole = '';
    ['lf_session', 'lf_role', 'lf_email', 'lf_viewas'].forEach(LS.del);
    try { window.google && google.accounts.id.disableAutoSelect(); } catch (e) { /* */ }
    if (!silent) location.hash = '';
    renderLogin();
  }

  function renderLogin(msg) {
    $app.innerHTML = `
      <div class="login">
        <img class="logo-mark" src="icons/icon.svg" alt="Liel Fitness" width="96" height="96">
        <h1>צוות ליאל פיטנס</h1>
        <div id="gbtn"></div>
        ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
        ${!CFG.clientId ? '<div class="notice">חסר clientId ב-config.js</div>' : ''}
      </div>`;
    if (!CFG.clientId) return;
    const init = () => {
      google.accounts.id.initialize({
        client_id: CFG.clientId,
        callback: onGoogleCredential,
        auto_select: true,
        ux_mode: 'popup',
        use_fedcm_for_prompt: true,
      });
      google.accounts.id.renderButton(document.getElementById('gbtn'), {
        theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', locale: 'he', width: 260,
      });
    };
    if (window.google && google.accounts && google.accounts.id) init();
    else window.addEventListener('load', () => (window.google ? init() : renderLogin('לא הצלחתי לטעון את הכניסה של גוגל')), { once: true });
  }

  async function onGoogleCredential(resp) {
    $app.innerHTML = '<div class="splash"><img class="logo-mark" src="icons/icon.svg" alt="Liel Fitness" width="96" height="96"><div class="splash-title">צוות ליאל פיטנס</div></div>';
    try {
      const out = await api('login', { idToken: resp.credential });
      state.session = out.session; state.role = out.role; state.email = out.email;
      LS.set('lf_session', out.session); LS.set('lf_role', out.role); LS.set('lf_email', out.email);
      // התשובה של הכניסה כבר אומרת מי המשתמש – אין צורך לחכות לקריאה נוספת
      if (!store.get('me')) store.set('me', { email: out.email, role: out.role, realRole: out.role, bookingUrl: '' });
      await boot();
    } catch (e) {
      renderLogin(e.message);
    }
  }

  // ---------- מסגרת וניווט ----------
  function navItems() {
    const items = [];
    if (isAdmin()) {
      items.push({ h: '#/home', ico: '🏠', t: 'בית' });
      items.push({ h: '#/leads', ico: '👥', t: 'לידים' });
      items.push({ h: '#/coaches', ico: '🏋️', t: 'מאמנים' });
      items.push({ h: '#/finance', ico: '📊', t: 'פיננסים' });
      items.push({ h: '#/more', ico: '☰', t: 'עוד' });
      return items;
    }
    if (isTrainer()) {
      // נדב (14/12/2026): מימין לשמאל – המאמנים שלי, השכר שלי, הבונוסים שלי ("הפגישות שלי" ירד – הכל ב"המאמנים שלי")
      items.push({ h: '#/tcoach', ico: '🏋️', t: 'המאמנים שלי' });
      items.push({ h: '#/tpay', ico: '💰', t: 'השכר שלי' });
      items.push({ h: '#/tbonus', ico: '🎬', t: 'הבונוסים שלי' });
      return items;
    }
    items.push({ h: '#/leads', ico: '👥', t: 'לידים' });
    items.push({ h: '#/untreated', ico: '⏰', t: 'לא טופלו', badge: untreatedCount() });
    items.push({ h: '#/ghosting', ico: '👻', t: 'גוסטינג' });
    items.push({ h: '#/month', ico: '💰', t: 'השכר שלי' });
    return items;
  }
  function untreatedCount() {
    return state.leads ? state.leads.filter((l) => l.untreated).length : 0;
  }

  // ---------- שמירת מצב בין לשוניות ----------
  // כל לשונית בתפריט זוכרת את המסך האחרון שלה (למשל ליד פתוח) ואת מיקום הגלילה.
  // לחיצה על לשונית אחרת → חוזרים בדיוק לשם. לחיצה על הלשונית שכבר נמצאים בה → לרשימה הראשית (ושם – לראש הדף).
  let curTab = '';                 // הלשונית שאליה שייך המסך הנוכחי (#/leads וכו')
  const tabLast = {};              // לשונית → המסך האחרון בה
  const scrollPos = {};            // מסך (hash) → מיקום גלילה אחרון
  let restoreY = null, restoreHash = '', restoreUntil = 0;   // גלילה שצריך להחזיר אחרי שהמסך מצויר
  function tabRoots() { const r = {}; navItems().forEach((n) => { r[n.h] = 1; }); return r; }
  /** לאיזו לשונית שייך מסך שנפתח ישירות (למשל מהתראה) – רק כשאין לשונית נוכחית */
  function tabOfPage(page) {
    const roots = tabRoots();
    if (roots['#/' + page]) return '#/' + page;
    const m = isAdmin() ? { lead: '#/leads', untreated: '#/leads', ghosting: '#/leads', coach: '#/coaches', month: '#/more', tpay: '#/more', onboard: '#/more', settings: '#/more', status: '#/more' }
      : isTrainer() ? {} : { lead: '#/leads' };
    return m[page] || '';
  }
  /** נקרא בכל מעבר מסך (route) – לפני הציור */
  // ---------- הודעות ↶ ביטול: מופיעות רק כמה שניות אחרי הפעולה, רק בזיכרון (לא נשמרות בשום מקום) ----------
  const UNDO_MS = 7000;
  const undoLiveUntil = new Map();   // 'סוג:מזהה' → עד מתי מציגים את ה-↶
  let undoTimer = 0, undoPage = '';
  /** מתחיל את 7 השניות של הודעת ↶ (קורא שוב → מתחיל מחדש) */
  function undoMark(ns, k) {
    undoLiveUntil.set(ns + ':' + k, Date.now() + UNDO_MS);
    clearTimeout(undoTimer);
    undoTimer = setTimeout(undoSweep, UNDO_MS + 50);
  }
  function undoLive(ns, k) { const t = undoLiveUntil.get(ns + ':' + k); return !!t && t > Date.now(); }
  function undoDrop(ns, k) { undoLiveUntil.delete(ns + ':' + k); }
  function undoSweep() {
    const now = Date.now();
    let next = 0, gone = false;
    undoLiveUntil.forEach((t, k) => { if (t <= now) { undoLiveUntil.delete(k); gone = true; } else if (!next || t < next) next = t; });
    if (next) undoTimer = setTimeout(undoSweep, next - now + 50);
    if (gone && !isEditing()) { redrawStage2(); redrawHome(); redrawTrainer(); }
  }
  function tabTrack() {
    // יוצאים מהמסך: הודעות ↶ שלו נעלמות (לא חוזרות כשחוזרים)
    const pg = location.hash.replace(/^#\/?/, '').split('/')[0] || '';
    if (pg !== undoPage) { undoLiveUntil.clear(); undoPage = pg; }
    // יוצאים מהמסך הקודם: שומרים איפה הוא היה גלול (המסך עוד לא הוחלף, אז זו הגלילה שלו)
    if (lastShellHash && lastShellHash !== location.hash) scrollPos[lastShellHash] = window.scrollY;
    const page = location.hash.replace(/^#\/?/, '').split('/')[0] || '';
    const roots = tabRoots();
    if (roots['#/' + page]) curTab = '#/' + page;
    else if (!curTab || !roots[curTab]) curTab = tabOfPage(page);
    if (curTab) tabLast[curTab] = location.hash;
    // חזרה לרשימה (גם ב"חזרה") – למיקום הגלילה שהיה בה
    if (roots['#/' + page] && restoreHash !== location.hash && scrollPos[location.hash] != null) {
      restoreY = scrollPos[location.hash]; restoreHash = location.hash; restoreUntil = Date.now() + 5000;
    }
  }
  // המשתמש התחיל לגלול בעצמו – מפסיקים להחזיר
  ['touchstart', 'wheel'].forEach((t) => window.addEventListener(t, () => { restoreY = null; }, { passive: true }));
  /** לחיצה על לשונית בתפריט (למטה / למעלה במחשב) */
  function onTabClick(ev) {
    const a = ev.target.closest('a[href^="#/"]');
    if (!a || ev.metaKey || ev.ctrlKey) return;
    const h = a.getAttribute('href');
    if (!tabRoots()[h]) return;
    ev.preventDefault();
    if (h === curTab) {
      // כבר בלשונית הזו: ממסך פנימי → לרשימה הראשית; כבר ברשימה → לראש הדף
      if (location.hash === h) { window.scrollTo(0, 0); scrollPos[h] = 0; return; }
      scrollPos[h] = scrollPos[h] || 0;
      location.hash = h;
      return;
    }
    const to = tabLast[h] || h;
    curTab = h;   // המסך הפנימי (למשל ליד) שייך ללשונית שנלחצה
    if (scrollPos[to] != null) { restoreY = scrollPos[to]; restoreHash = to; restoreUntil = Date.now() + 5000; }
    if (location.hash === to) route(); else location.hash = to;
  }

  function tryRestore() {
    if (restoreY == null || restoreHash !== location.hash) return;
    if (Date.now() > restoreUntil || isEditing()) { restoreY = null; return; }
    window.scrollTo(0, restoreY);
    if (Math.abs(window.scrollY - restoreY) < 2) restoreY = null;   // הגענו – סיימנו
  }

  let lastShellHash = '';
  function shell(title, content, opts) {
    opts = opts || {};
    let keepY = lastShellHash === location.hash ? window.scrollY : null;
    // חזרה למסך שמור: ממשיכים להחזיר את הגלילה עד שהמסך המלא מצויר (מסך "טוען" קצר מדי)
    if (restoreY != null && restoreHash === location.hash) {
      if (Date.now() < restoreUntil) keepY = restoreY; else restoreY = null;
    }
    lastShellHash = location.hash;
    const cur = curTab || ('#/' + (location.hash.replace(/^#\/?/, '').split('/')[0] || ''));
    const nav = navItems();
    const link = (n) => `<a href="${n.h}" class="${cur === n.h ? 'active' : ''}"><span class="ico">${n.ico}</span><span>${esc(n.t)}</span>${n.badge ? `<span class="badge">${n.badge}</span>` : ''}</a>`;
    // תפריט עליון (מחשב בלבד): כל הפריטים בשורה, ומה שלא נכנס עובר ל"עוד" (fitTopNav)
    const tlink = (n) => `<a href="${n.h}" class="tn-item ${cur === n.h ? 'active' : ''}"${n.act ? ` data-nav-act="${n.act}"` : ''}><span class="ico">${n.ico}</span><span>${esc(n.t)}</span>${n.badge ? `<span class="badge">${n.badge}</span>` : ''}</a>`;
    $app.innerHTML = `
      <header class="topbar">
        ${opts.back ? `<button class="icon-btn" data-act="back" aria-label="חזרה">→</button>` : ''}
        <h1>${esc(title)}</h1>
        <span class="sync-ind" data-sync hidden aria-live="polite"></span>
        <nav class="topnav">${desktopNavItems().map(tlink).join('')}</nav>
        <div class="nav-more" hidden><button type="button" class="nav-more-btn" aria-haspopup="true">☰ עוד ▾</button><div class="nav-more-menu" hidden></div></div>
        <span class="spacer"></span>
        <a class="icon-btn bell" data-bell href="#/notifs" title="התראות" aria-label="התראות" style="text-decoration:none" ${isTrainer() ? 'hidden' : ''}>🔔<span class="badge" ${state.unread ? '' : 'hidden'}>${state.unread}</span></a>
        <a class="icon-btn" data-alerts href="#/zooms" title="זומים לשיוך" style="text-decoration:none" ${state.alertsCount ? '' : 'hidden'}>📅<span class="badge">${state.alertsCount}</span></a>
        ${state.realRole === 'admin' && !state.viewAs ? `<span class="imp-wrap"><button class="icon-btn" data-act="imp" aria-haspopup="true" title="התחזות - לראות את האפליקציה כמו מישהו מהצוות" style="font-size:14px">👁 התחזות ▾</button><div class="imp-menu" hidden>${TEAM.map((t) => `<button type="button" data-act="viewas-on" data-viewas="${t.role}">${esc(t.name)}</button>`).join('')}</div></span>` : ''}
        <button class="icon-btn undo-btn" data-act="undo" aria-label="בטל פעולה אחרונה" title="בטל (פעולה אחרונה)" ${state.undoCount ? '' : 'disabled'} ${isTrainer() ? 'hidden' : ''}>↶</button>
        <button class="icon-btn undo-btn" data-act="redo" aria-label="בצע שוב" title="בצע שוב (מחזיר פעולה שבוטלה)" ${state.redoCount ? '' : 'disabled'} ${isTrainer() ? 'hidden' : ''}>↷</button>
        <button class="icon-btn" data-act="refresh" aria-label="רענון" title="רענון">🔄</button>
        <button class="icon-btn" data-act="logout" aria-label="יציאה" title="יציאה (${esc(state.email)})" style="font-size:14px">יציאה</button>
      </header>
      ${state.viewAs ? `<div class="viewas-bar"><span>👁 ${state.viewAs === 'trainer' ? 'מתחזה לנדב - כך הוא רואה' : 'מתחזה לשי - כך היא רואה'} את האפליקציה. שמירות נכתבות באמת לגיליון.</span><button class="btn small secondary" data-act="viewas-off">חזרה לתצוגה שלי</button></div>` : ''}
      <main>${content}</main>
      <nav class="bottomnav">${nav.map(link).join('')}</nav>`;
    $app.querySelector('[data-act="refresh"]').onclick = hardRefresh;
    $app.querySelector('[data-act="logout"]').onclick = () => { if (confirm('לצאת מהאפליקציה?')) logout(); };
    $app.querySelector('[data-act="undo"]').onclick = undoLast;
    $app.querySelector('[data-act="redo"]').onclick = redoLast;
    $app.querySelectorAll('[data-act="viewas-on"]').forEach((b) => { b.onclick = () => setViewAs(b.dataset.viewas || 'leads'); });
    const imp = $app.querySelector('[data-act="imp"]');
    if (imp) {
      const menu = imp.nextElementSibling;
      imp.onclick = (ev) => {
        ev.stopPropagation(); menu.hidden = !menu.hidden;
        if (!menu.hidden) setTimeout(() => document.addEventListener('click', function off() { menu.hidden = true; document.removeEventListener('click', off); }), 0);
      };
    }
    const vOff = $app.querySelector('[data-act="viewas-off"]');
    if (vOff) vOff.onclick = () => setViewAs('');
    const back = $app.querySelector('[data-act="back"]');
    if (back) back.onclick = () => (history.length > 1 ? history.back() : (location.hash = homeHash()));
    if (keepY != null) window.scrollTo(0, keepY);
    // חלק מהמסכים מציירים את התוכן רק אחרי המסגרת (למשל רשימת הלידים) – מנסים שוב כמה פעמים קצרות
    if (restoreY != null && restoreHash === location.hash) [0, 60, 200, 500, 1200].forEach((ms) => setTimeout(tryRestore, ms));
    $app.querySelector('.bottomnav').onclick = onTabClick;
    const tn = $app.querySelector('.topnav'); if (tn) tn.addEventListener('click', onTabClick);
    fitTopNav();
    renderSync();
  }

  // ---------- סמן קטן "שומר…" (לא חוסם) ----------
  let syncN = 0, syncDoneT = null, syncJustDone = false;
  function syncStart() { syncN++; syncJustDone = false; clearTimeout(syncDoneT); renderSync(); }
  function syncEnd() {
    syncN = Math.max(0, syncN - 1);
    if (!syncN) { syncJustDone = true; clearTimeout(syncDoneT); syncDoneT = setTimeout(() => { syncJustDone = false; renderSync(); }, 1300); }
    renderSync();
  }
  function renderSync() {
    const el = $app.querySelector('[data-sync]');
    if (!el) return;
    if (syncN) { el.hidden = false; el.className = 'sync-ind busy'; el.innerHTML = '<span class="sync-spin"></span>שומר…'; }
    else if (syncJustDone) { el.hidden = false; el.className = 'sync-ind done'; el.textContent = '✓ נשמר'; }
    else el.hidden = true;
  }
  // גרסה מקומית לכל ליד: תשובה מהשרת לא דורסת שינוי מקומי חדש יותר
  const localVer = {};
  function bumpLocal(id) { localVer[realId(id)] = (localVer[realId(id)] || 0) + 1; return localVer[realId(id)]; }

  /** פריטי התפריט העליון במחשב. שי – בדיוק מה שמותר לה היום. */
  function desktopNavItems() {
    if (!isAdmin()) return navItems();
    return [
      { h: '#/home', ico: '🏠', t: 'בית' },
      { h: '#/leads', ico: '👥', t: 'לידים' },
      { h: '#/coaches', ico: '🏋️', t: 'מאמנים' },
      { h: '#/finance', ico: '📊', t: 'פיננסים' },
      { h: '#/onboard', act: 'onboard', ico: '＋', t: 'קליטת מאמן' },
      { h: '#/month', ico: '💰', t: 'שכר שי' },
      { h: '#/tpay', ico: '🧑‍🏫', t: 'שכר נדב' },
      { h: '#/zooms', ico: '📅', t: 'זומים לשיוך', badge: state.alertsCount },
      { h: '#/notifs', ico: '🔔', t: 'התראות', badge: state.unread },
      { h: '#/settings', ico: '⚙️', t: 'הגדרות' },
    ];
  }
  /** מכניס כמה שאפשר לשורה; מה שלא נכנס עובר ל"עוד" – מהסוף להתחלה. מתעדכן כשמשנים את גודל החלון. */
  function fitTopNav() {
    const nav = $app.querySelector('.topnav');
    const more = $app.querySelector('.nav-more');
    if (!nav || !more || getComputedStyle(nav).display === 'none') return;
    const menu = more.querySelector('.nav-more-menu');
    const items = [...nav.querySelectorAll('.tn-item')];
    items.forEach((a) => { a.hidden = false; });
    more.hidden = true; menu.hidden = true; menu.innerHTML = '';
    const over = () => nav.scrollWidth > nav.clientWidth + 1;
    if (!over()) return;
    more.hidden = false;
    const moved = [];
    for (let i = items.length - 1; i >= 0 && over(); i--) { items[i].hidden = true; moved.unshift(items[i]); }
    moved.forEach((a) => { const c = a.cloneNode(true); c.hidden = false; c.classList.remove('tn-item'); c.classList.add('more-item'); menu.appendChild(c); });
  }
  let navResizeT = null;
  window.addEventListener('resize', () => { clearTimeout(navResizeT); navResizeT = setTimeout(fitTopNav, 80); });
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-more-btn');
    const menu = $app.querySelector('.nav-more-menu');
    if (btn && menu) { menu.hidden = !menu.hidden; return; }
    const act = e.target.closest('[data-nav-act]');
    if (menu && !e.target.closest('.nav-more-menu')) menu.hidden = true;
    if (act && act.dataset.navAct === 'onboard') { e.preventDefault(); if (menu) menu.hidden = true; openOnboard(); }
    else if (act && menu) menu.hidden = true;
  });

  /** מספרים בכותרת ובתפריט – מתעדכנים במקום, בלי לצייר את המסך מחדש */
  function updateBadges() {
    const a = $app.querySelector('[data-alerts]');
    if (a) { a.hidden = !state.alertsCount; a.querySelector('.badge').textContent = state.alertsCount; }
    const bb = $app.querySelector('[data-bell] .badge');
    if (bb) { bb.hidden = !state.unread; bb.textContent = state.unread > 99 ? '99+' : state.unread; }
    const n = untreatedCount();
    $app.querySelectorAll('nav a[href="#/untreated"], .nav-more-menu a[href="#/untreated"], .chip[data-f="untreated"]').forEach((el) => {
      let b = el.querySelector('.badge');
      if (!n) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('span'); b.className = 'badge'; el.appendChild(b); }
      b.textContent = n;
    });
  }

  // הצוות להתחזות (21/12/2026): כפתור אחד "התחזות" ורשימה. מי שמצטרף לצוות – שורה כאן (והתפקיד שלו בשרת).
  const TEAM = [{ name: 'שי', role: 'leads' }, { name: 'נדב', role: 'trainer' }];
  async function setViewAs(v) {
    state.viewAs = v;
    if (v) LS.set('lf_viewas', v); else LS.del('lf_viewas');
    state.leads = null; state.month = null; state.alertsCount = 0; leadsFetchedAt = 0; undoStack = null;
    $app.innerHTML = '<div class="splash"><img class="logo-mark" src="icons/icon.svg" alt="Liel Fitness" width="96" height="96"><div class="splash-title">צוות ליאל פיטנס</div></div>';
    location.hash = '';
    await boot();
  }

  function loading(title) { shell(title, '<div class="spinner"></div>'); }
  function errorView(title, e) {
    shell(title, `<div class="notice">${esc(e.message || e)}</div><button class="btn secondary" onclick="location.reload()">נסו שוב</button>`);
  }

  function applyLeadsData(d) {
    state.leads = d.leads;
    state.meta = { statuses: d.statuses, zoomResults: d.zoomResults, hasUpdatedCol: d.hasUpdatedCol, sources: d.sources, waitingFilter: !!d.waitingFilter, closedFilter: !!d.closedFilter };
  }
  function persistLeads() {
    if (!state.leads || !state.meta) return;
    store.set('leads', Object.assign({ leads: state.leads.filter((l) => !l._pending) }, state.meta));
    updateBadges();
  }

  let leadsFetch = null, leadsFetchedAt = 0;
  /** מביא רשימה עדכנית מהשרת (לא יותר מפעם ב-10 שניות, אלא אם force). מחזיר true אם משהו השתנה. */
  function refreshLeads(force) {
    if (leadsFetch) return leadsFetch;
    if (!force && state.leads && Date.now() - leadsFetchedAt < 10000) return Promise.resolve(false);
    const fresh = !!state.forceFresh; state.forceFresh = false;
    leadsFetch = api('listLeads', fresh ? { fresh: true } : {}).then((d) => {
      leadsFetchedAt = Date.now();
      // לידים עם שמירה שעוד בדרך – נשארים בגרסה המקומית
      const local = {};
      (state.leads || []).forEach((l) => { if (isPending(l.id)) local[l.id] = l; });
      const pk = (x) => String(x || '').replace(/\D/g, '').slice(-9);
      const temps = (state.leads || []).filter((t) => t._pending && !d.leads.some((x) => pk(x.phone) === pk(t.phone) && x.entry === t.entry));
      d.leads = temps.concat(d.leads.map((l) => local[l.id] || l));
      const before = JSON.stringify(state.leads);
      applyLeadsData(d);
      persistLeads();
      return before !== JSON.stringify(state.leads);
    }).finally(() => { leadsFetch = null; });
    return leadsFetch;
  }

  /** מחזיר את הלידים מיד (מהזיכרון) אם יש; אחרת מחכה לשרת. */
  async function ensureLeads(force) {
    if (!state.leads) { const c = store.get('leads'); if (c) applyLeadsData(c); }
    if (state.leads && !force) return state.leads;
    await refreshLeads(true);
    return state.leads;
  }

  /** רענון ברקע: אם הגיעו נתונים חדשים ועדיין באותו מסך – onChange(). */
  function revalidateLeads(onChange) {
    const seq = navSeq;
    refreshLeads(false).then((changed) => { if (changed && seq === navSeq) onChange(); })
      .catch((e) => { if (seq === navSeq && e.code !== 'AUTH' && !isNetErr(e)) toast('לא הצלחתי לרענן: ' + e.message, true); });   // אין חיבור: השורה האפורה בלבד
  }

  /** מסכים שלא מבוססים על רשימת הלידים: מציג מהזיכרון מיד ומרענן ברקע. */
  async function swr(name, action, params, title, render) {
    const seq = navSeq;
    const cached = store.get(name);
    if (cached) render(cached); else loading(title);
    try {
      const p = Object.assign({}, params || {});
      if (state.forceFresh) { p.fresh = true; state.forceFresh = false; }
      const fresh = await api(action, p);
      store.set(name, fresh);
      if (seq !== navSeq) return;
      if (!cached || JSON.stringify(cached) !== JSON.stringify(fresh)) {
        if (cached && isEditing()) return;   // לא מציירים מחדש באמצע הקלדה
        render(fresh);
      }
    } catch (e) {
      if (seq !== navSeq || e.code === 'AUTH') return;
      if (!cached) errorView(title, e); else if (!isNetErr(e)) toast('לא הצלחתי לרענן: ' + e.message, true);
    }
  }

  function isEditing() {
    const a = document.activeElement;
    return !!document.querySelector('.sheet-backdrop') ||
      !!(a && a !== document.body && $app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }

  async function refreshAlerts() {
    if (isTrainer()) return;
    try {
      const d = await api('zoomAlerts');
      const n = d.alerts.length;
      if (n !== state.alertsCount) { state.alertsCount = n; updateBadges(); }
    } catch (e) { /* לא קריטי */ }
  }

  // ---------- מסך: לידים ----------
  const FILTERS = [
    { k: 'active', t: 'פעילים', f: () => true },   // כל הלידים, בכל סטטוס
  ];
  // כפתור הסינון "נסגר" נספר לפי תוצאת הזום (P), לא לפי הסטטוס (N)
  function matchesFilter(l, f) {
    if (!f || f === 'active' || f === 'all') return true;
    if (f === 'waiting') return String(l.zoomResult || '').trim() === 'ממתין';
    if (f === 'untreated') return !!l.untreated;
    if (f === 'closed') return String(l.zoomResult || '').trim() === 'נסגר';   // "נסגר" = תוצאת זום (P), לא סטטוס
    if (!f.startsWith('s:')) return true;
    const st = f.slice(2);
    if (st === 'נסגר') return String(l.zoomResult || '').trim() === 'נסגר';
    return sk(l) === st;
  }

  function sortNewest(a, b) {
    if (a.entry !== b.entry) return (b.entry || '') < (a.entry || '') ? -1 : 1;
    return b.row - a.row;
  }

  function matchSearch(l, q) {
    if (!q) return true;
    q = q.toLowerCase();
    const digits = q.replace(/\D/g, '');
    return [l.name, l.email, l.ad, l.source].some((x) => String(x || '').toLowerCase().includes(q)) ||
      (digits.length >= 3 && String(l.phone || '').replace(/\D/g, '').includes(digits));
  }

  function leadCardsHtml(list, opts) {
    opts = opts || {};
    if (!list.length) return `<div class="empty">${esc(opts.empty || 'אין לידים להצגה')}</div>`;
    const cards = list.map((l) => {
      const idle = daysAgo(l.lastActivity);
      const extra = opts.idle
        ? `<span>⏰ ${idle == null ? 'אין תאריך פעילות' : `ללא עדכון ${idle} ימים`}</span>`
        : `<span>${esc(fmtIso(l.entry) || l.entryRaw)}</span>`;
      return `
        <a class="card lead-card ${l.untreated ? 'untreated' : ''}" href="#/lead/${esc(l.id)}">
          <div class="top"><div class="name">${esc(l.name || '(ללא שם)')}</div>${statusPill(l.status, sk(l))}</div>
          <div class="meta">
            ${extra}
            ${l.phone ? `<span class="ltr">${esc(l.phone)}</span>` : ''}
            <span>📞 ${l.calls}/3</span><span>💬 ${l.was}/3</span>
            ${l.zoomDate ? `<span>🎥 ${esc(fmtIso(l.zoomDate))}</span>` : ''}
          </div>
        </a>`;
    }).join('');
    const rows = list.map((l) => `
      <tr class="${l.untreated ? 'untreated' : ''}" data-id="${esc(l.id)}">
        <td>${esc(fmtIso(l.entry) || l.entryRaw)}</td>
        <td><b>${esc(l.name)}</b></td>
        <td><span class="ltr">${esc(l.phone)}</span></td>
        <td>${statusPill(l.status, sk(l))}</td>
        <td>${l.calls}/3</td><td>${l.was}/3</td>
        <td>${esc(fmtIso(l.zoomDate))}</td>
        <td>${esc(l.ad || l.source)}</td>
        <td>${opts.idle ? (daysAgo(l.lastActivity) == null ? '—' : daysAgo(l.lastActivity) + ' ימים') : esc(fmtTs(l.updatedAt))}</td>
      </tr>`).join('');
    return `
      <div class="list leads">${cards}</div>
      <div class="table-wrap"><table>
        <thead><tr><th>נכנס</th><th>שם</th><th>טלפון</th><th>סטטוס</th><th>שיחות</th><th>WA</th><th>זום</th><th>מודעה</th><th>${opts.idle ? 'ללא עדכון' : 'עודכן'}</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
  }

  function bindTableRows() {
    $app.querySelectorAll('tbody tr[data-id]').forEach((tr) => {
      tr.onclick = () => { location.hash = '#/lead/' + tr.dataset.id; };
    });
  }

  async function viewLeads() {
    if (!state.leads && !store.get('leads')) loading('לידים');
    try { await ensureLeads(); } catch (e) { return errorView('לידים', e); }
    renderLeadsView();
    revalidateLeads(updateLeadsView);
  }

  // שורות שנערכו במסך הזה נשארות גלויות גם אם כבר לא מתאימות לסינון (עד שמחליפים סינון/חיפוש)
  let stickyIds = new Set();
  // "החודש" (ליאל בלבד): רק לידים שנכנסו מה-1 בחודש הנוכחי ועד היום – חל על הקבוצות, המונים והרשימה
  // (ליאל בלבד) חודש כניסה: '' = כל החודשים, 'YYYY-MM' = חודש מסוים (נוכחי או קודם). "ממומן" = רק לידים מהפרסום הממומן בפייסבוק.
  // שניהם חלים על כפתורי הסינון, המונים והרשימה.
  // 21/12/2026: הבחירות לא נשמרות. כל כניסה למסך הלידים (לא חזרה מכרטיס ליד) – כל החודשים, כל המקורות, "פעילים".
  // מקור: '' = הכל, 'paid' = ממומן, 'organic' = אורגני (כל מה שלא ממומן). אחד בלבד.
  let leadsMonth = '';
  let leadsSrc = '';
  ['lf_leads_month', 'lf_month_only', 'lf_paid_only'].forEach((k) => LS.del(k));
  function resetLeadsScope() {
    leadsMonth = ''; leadsSrc = '';
    if (!state.filterLinked) state.filter = 'active';
    state.filterLinked = false;
  }
  const MONTH_HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  function monthLabelHe(ym) { const [y, m] = ym.split('-'); return MONTH_HE[Number(m) - 1] + ' ' + y; }
  /** החודשים שיש בהם לידים (החדש ראשון) + החודש הנוכחי תמיד */
  function leadMonths() {
    const set = {}; set[isoToday().slice(0, 7)] = 1;
    (state.leads || []).forEach((l) => { if (l.entry && /^\d{4}-\d{2}/.test(l.entry)) set[l.entry.slice(0, 7)] = 1; });
    return Object.keys(set).sort().reverse();
  }
  function leadsScoped() { return isAdmin() && (!!leadsMonth || !!leadsSrc); }
  function baseLeads() {
    if (!isAdmin() || (!leadsMonth && !leadsSrc)) return state.leads;
    const today = isoToday();
    return state.leads.filter((l) => (!leadsSrc || (leadsSrc === 'paid' ? !!l.paid : !l.paid)) &&
      (!leadsMonth || (l.entry && l.entry.slice(0, 7) === leadsMonth && l.entry <= today)));
  }
  function bindScopeRow() {
    const rerender = () => { stickyIds = new Set(); const y = window.scrollY; renderLeadsView(); window.scrollTo(0, y); };
    const mp = $app.querySelector('[data-act="leads-month"]');
    if (mp) mp.onchange = () => { leadsMonth = mp.value; mp.blur(); rerender(); };
    $app.querySelectorAll('[data-src]').forEach((b) => {
      b.onclick = () => { leadsSrc = leadsSrc === b.dataset.src ? '' : b.dataset.src; rerender(); };
    });
  }
  function scopeRowHtml() {
    if (!isAdmin()) return '';
    const cur = isoToday().slice(0, 7);
    const opts = [`<option value="">📅 כל החודשים</option>`].concat(leadMonths().map((ym) =>
      `<option value="${ym}" ${ym === leadsMonth ? 'selected' : ''}>📅 ${esc(monthLabelHe(ym))}${ym === cur ? ' (החודש)' : ''}</option>`));
    const n = leadsScoped() ? baseLeads().length : 0;
    return `<div class="month-toggle-row">
      <label class="chip month-pick ${leadsMonth ? 'on' : ''}"><select data-act="leads-month" aria-label="חודש כניסה">${opts.join('')}</select></label>
      <button class="chip month-toggle ${leadsSrc === 'paid' ? 'on' : ''}" data-src="paid" aria-pressed="${leadsSrc === 'paid'}">💰 ממומן${leadsSrc === 'paid' ? ' ✕' : ''}</button>
      <button class="chip month-toggle ${leadsSrc === 'organic' ? 'on' : ''}" data-src="organic" aria-pressed="${leadsSrc === 'organic'}">🌱 אורגני${leadsSrc === 'organic' ? ' ✕' : ''}</button>
      ${leadsScoped() ? `<span class="muted small">${n} לידים</span>` : ''}
    </div>`;
  }
  // ---------- אחוזי המרה (21/12/2026) ----------
  // שי: לידים רלוונטיים (כל הסטטוסים חוץ מ"לא רלוונטי") → זום שהתקיים (תוצאת זום נסגר / לא נסגר / ממתין – כמו בשכר שלה).
  // ליאל: זום שהתקיים עם תוצאה (נסגר / לא נסגר) → נסגר. שני המספרים לפי הלידים שבתצוגה (חודש כניסה + ממומן/אורגני).
  function convStats(list) {
    const zr = (l) => String(l.zoomResult || '').trim();
    const leads = (list || []).filter((l) => !l._pending);
    const relevant = leads.filter((l) => sk(l) !== 'לא רלוונטי');
    const held = relevant.filter((l) => ['נסגר', 'לא נסגר', 'ממתין'].includes(zr(l)));
    const met = leads.filter((l) => ['נסגר', 'לא נסגר'].includes(zr(l)));
    const closed = met.filter((l) => zr(l) === 'נסגר');
    return { rel: relevant.length, held: held.length, met: met.length, closed: closed.length };
  }
  function pct(a, b) { return b ? Math.round((a / b) * 100) + '%' : '—'; }
  function convHtml() {
    if (!state.leads) return '';
    if (isAdmin()) {
      const c = convStats(baseLeads());
      return `<div class="conv-row">
        <div class="conv"><span class="conv-k">שי · לידים ← פגישות</span><b class="conv-v">${pct(c.held, c.rel)}</b><span class="muted small">${c.held} מתוך ${c.rel} רלוונטיים</span></div>
        <div class="conv"><span class="conv-k">ליאל · פגישות ← סגירות</span><b class="conv-v">${pct(c.closed, c.met)}</b><span class="muted small">${c.closed} מתוך ${c.met} פגישות</span></div>
      </div>`;
    }
    // שי: החודש הנוכחי בלבד (לידים שנכנסו החודש)
    const ym = isoToday().slice(0, 7), today = isoToday();
    const c = convStats(state.leads.filter((l) => l.entry && l.entry.slice(0, 7) === ym && l.entry <= today));
    return `<div class="conv-row">
      <div class="conv"><span class="conv-k">ההמרה שלי החודש · לידים ← פגישות</span><b class="conv-v">${pct(c.held, c.rel)}</b><span class="muted small">${c.held} מתוך ${c.rel} רלוונטיים</span></div>
    </div>`;
  }

  function leadsListNow() {
    const list = baseLeads().filter((l) => stickyIds.has(l.id) || (matchesFilter(l, state.filter) && matchSearch(l, state.search)));
    // 21/12/2026: גם "לא טופלו" – מהחדש לישן (לפי תאריך כניסה)
    return list.sort(sortNewest);
  }
  function chipsHtml() {
    const statuses = state.meta.statuses;
    const all = baseLeads();
    const counts = {};
    statuses.forEach((st) => { counts[st] = all.filter((l) => matchesFilter(l, 's:' + st)).length; });
    const waitingN = all.filter((l) => matchesFilter(l, 'waiting')).length;
    const chips = FILTERS.map((f) => ({ k: f.k, t: f.t, n: all.filter(f.f).length }))
      .concat(state.meta.waitingFilter ? [{ k: 'waiting', t: 'ממתינים', n: waitingN }] : [])
      .concat(isAdmin() ? [{ k: 'untreated', t: '⏰ לא טופלו', n: all.filter((l) => l.untreated).length, top: untreatedCount() }] : [])
      .concat(state.meta.closedFilter ? [{ k: 'closed', t: 'נסגר', n: all.filter((l) => matchesFilter(l, 'closed')).length }] : [])
      // בתצוגת חודש / ממומן – כל הסטטוסים מוצגים (גם 0, באפור), כדי שכל אפשרויות הסינון יהיו שם
      .concat(statuses.filter((st) => counts[st] || leadsScoped() || state.filter === 's:' + st).map((st) => ({ k: 's:' + st, t: st, n: counts[st] })));
    return chips.map((c) => `<button class="chip ${state.filter === c.k ? 'on' : ''}${c.top != null ? ' chip-alert' : ''}${!c.n ? ' zero' : ''}" data-f="${esc(c.k)}">${esc(c.t)}<span class="n">${c.n}</span>${c.top ? `<span class="badge">${c.top}</span>` : ''}</button>`).join('');
  }
  function rowFromHtml(l) {
    const t = document.createElement('div'); t.innerHTML = gridRowHtml(l).trim(); return t.firstChild;
  }
  /** מסנכרן את השורות במסך מול הרשימה: מעדכן/מוסיף/מסיר רק מה שהשתנה. שורה שמקלידים בה לא זזה ולא נמחקת. */
  function drawResults() {
    const res = document.getElementById('results');
    if (!res) return;
    const list = leadsListNow();
    const grid = res.querySelector('.grid');
    if (!grid || !list.length) { res.innerHTML = gridHtml(list); return; }
    const map = {};
    grid.querySelectorAll('.g-row[data-id]').forEach((el) => { map[el.dataset.id] = el; });
    let prev = grid.querySelector('.g-head');
    list.forEach((l) => {
      let el = map[l.id];
      if (el) { delete map[l.id]; patchRow(l.id, l); } else el = rowFromHtml(l);
      if (prev.nextSibling !== el) prev.after(el);
      prev = el;
    });
    Object.values(map).forEach((el) => { if (!el.contains(document.activeElement)) el.remove(); });
  }
  function updateLeadsView() {
    if (location.hash !== '#/leads' || !document.getElementById('results') || !state.leads) return;
    const c = document.getElementById('chips');
    if (c) c.innerHTML = chipsHtml();
    const sr = document.getElementById('scope-row');
    if (sr && !sr.contains(document.activeElement)) { sr.innerHTML = scopeRowHtml(); bindScopeRow(); }
    const cv = document.getElementById('conv'); if (cv) cv.innerHTML = convHtml();
    drawResults();
  }

  function renderLeadsView() {
    if (state.filter === 'all') state.filter = 'active';
    if (state.filter === 'waiting' && !state.meta.waitingFilter) state.filter = 'active';
    if (state.filter === 'closed' && !state.meta.closedFilter) state.filter = 'active';
    if (state.filter === 'untreated' && !isAdmin()) state.filter = 'active';
    stickyIds = new Set();

    shell('לידים', `
      <div id="conv">${convHtml()}</div>
      <div class="row search-row">
        <input class="search grow" type="search" placeholder="חיפוש לפי שם, טלפון או מייל" value="${esc(state.search)}" id="q" autocomplete="off">
        <button class="btn add-lead" data-act="add-lead">＋ ליד</button>
      </div>
      <div class="chips" id="chips">${chipsHtml()}</div>
      <div id="scope-row">${scopeRowHtml()}</div>
      <div id="results"></div>`);

    bindGrid(document.getElementById('results'));
    drawResults();
    $app.querySelector('[data-act="add-lead"]').onclick = openAddLead;
    if (LS.get('lf_reopen') === 'add-lead') { LS.del('lf_reopen'); openAddLead(); }   // אחרי רענון באמצע מילוי
    const q = document.getElementById('q');
    q.oninput = () => { state.search = q.value.trim(); stickyIds = new Set(); drawResults(); };
    bindScopeRow();
    document.getElementById('chips').onclick = (ev) => {
      const b = ev.target.closest('.chip[data-f]');
      if (!b) return;
      state.filter = b.dataset.f; LS.set('lf_filter', state.filter);
      $app.querySelectorAll('.chip[data-f]').forEach((x) => x.classList.toggle('on', x === b));
      stickyIds = new Set();
      drawResults();
    };
  }

  // ---------- רשימה עם עריכה ישירה (כמו שיטס) ----------
  function shortDate(s) {
    return String(s || '').replace(/(\d{1,2}[\/.]\d{1,2})[\/.]\d{2,4}/, '$1').trim();
  }
  function callText(l, n) {
    if (n === 1) return shortDate([l.call1Date, l.call1Time].filter(Boolean).join(' '));
    return shortDate(n === 2 ? l.call2 : l.call3);
  }
  function waText(l, n) { return shortDate(l['wa' + n]); }

  function attemptsHtml(l) {
    const cell = (kind, n, txt) => `
      <button type="button" class="att ${txt ? 'done' : ''} a-${kind}${n}" data-${kind}="${n}" title="${kind === 'call' ? 'ניסיון שיחה' : 'WA'} ${n}${txt ? ': ' + esc(txt) : ''}">
        <span class="att-k">${kind === 'call' ? '📞' : '💬'}${n}</span><span class="att-v">${txt ? esc(txt) : '+'}</span>
      </button>`;
    return [1, 2, 3].map((n) => cell('call', n, callText(l, n))).join('') +
      [1, 2, 3].map((n) => cell('wa', n, waText(l, n))).join('');
  }

  function statusSelect(l) {
    const key = sk(l);
    const list = state.meta.statuses.includes(key) || !key ? state.meta.statuses : [l.status].concat(state.meta.statuses);
    const cur = state.meta.statuses.includes(key) ? key : l.status;
    return `<select class="st-sel" style="${statusStyle(key)}" data-status aria-label="סטטוס">
      ${key ? '' : '<option value="" selected>— בחרי —</option>'}
      ${list.map((x) => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('')}
    </select>`;
  }

  function gridRowHtml(l) {
    return `
      <div class="g-row ${l.untreated ? 'untreated' : ''} ${l._pending ? 'pending' : ''}" data-id="${esc(l.id)}">
        <div class="g-entry">${esc(fmtIso(l.entry) || l.entryRaw)}</div>
        <div class="g-name"><a href="#/lead/${esc(l.id)}">${esc(l.name || '(ללא שם)')}</a></div>
        <div class="g-phone"><a class="ltr" href="${esc(telHref(l.phone))}">${esc(l.phone)}</a></div>
        <div class="g-status">${statusSelect(l)}</div>
        <div class="g-att">${attemptsHtml(l)}</div>
        <div class="g-notes g-shai"><label>הערות של שי</label><textarea rows="1" data-field="shaiNotes" placeholder="תזכורת קצרה…">${esc(l.shaiNotes)}</textarea></div>
        <div class="g-notes g-sum"><label>עיקרי שיחה</label><textarea rows="1" data-field="summary" placeholder="מה עלה בשיחה…">${esc(l.summary)}</textarea></div>
        <div class="g-zoom">${l.zoomDate ? '🎥 ' + esc(fmtIso(l.zoomDate)) : ''}</div>
        <div class="g-saved" aria-live="polite"></div>
      </div>`;
  }

  function gridHtml(list) {
    if (!list.length) return '<div class="empty">אין לידים להצגה</div>';
    return `
      <div class="grid">
        <div class="g-row g-head">
          <div class="g-entry">נכנס</div><div class="g-name">שם</div><div class="g-phone">טלפון</div><div class="g-status">סטטוס</div>
          <div class="g-att"><span>ניסיון 1</span><span>ניסיון 2</span><span>ניסיון 3</span><span>WA 1</span><span>WA 2</span><span>WA 3</span></div>
          <div class="g-notes g-shai">הערות של שי</div><div class="g-notes g-sum">עיקרי שיחה</div><div class="g-zoom">זום</div><div class="g-saved"></div>
        </div>
        ${list.map(gridRowHtml).join('')}
      </div>`;
  }

  // ---------- עדכון מיידי (אופטימי): המסך משתנה מיד, השמירה לגיליון ברקע ----------
  const pendingByLead = {};   // id → מספר שמירות שעוד בדרך
  const queueByLead = {};     // id → שרשרת שמירות (לפי הסדר, אחת אחרי השנייה)
  const seqByLead = {};
  const aliasOf = {};         // tmp-… → המזהה האמיתי, אחרי שליד שנוסף ידנית נשמר בגיליון
  function realId(id) { return aliasOf[id] || id; }
  function findLead(id) { id = realId(id); return (state.leads || []).find((l) => l.id === id) || null; }
  function isPending(id) {
    return !!pendingByLead[id] || Object.keys(aliasOf).some((t) => aliasOf[t] === id && pendingByLead[t]);
  }

  function p2(n) { return String(n).padStart(2, '0'); }
  function todayText() { const d = new Date(); return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; }
  function whenParts(when) {   // "2026-10-21T14:30"
    const m = String(when).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return m ? { date: `${m[3]}/${m[2]}/${m[1]}`, short: `${m[3]}/${m[2]} ${m[4]}:${m[5]}`, time: `${m[4]}:${m[5]}` } : null;
  }
  function recount(l) {
    l.calls = [l.call1Date, l.call2, l.call3].filter((x) => String(x || '').trim()).length;
    l.was = [l.wa1, l.wa2, l.wa3].filter((x) => String(x || '').trim()).length;
    l.updatedAt = Date.now(); l.lastActivity = Date.now();
    l.untreated = false;
    return l;
  }

  /** מה משתנה בליד מיד על המסך, לפי הפעולה (כמו שהשרת יכתוב לגיליון). */
  function applyLocal(lead, action, params) {
    const l = Object.assign({}, lead);
    if (action === 'updateLead') {
      Object.keys(params.fields).forEach((k) => { l[k] = params.fields[k]; });
      if (params.fields.status != null) l.statusKey = params.fields.status;
    } else if (params.kind === 'wa') {
      const n = params.attempt || ([1, 2, 3].find((i) => !String(l['wa' + i] || '').trim()));
      if (n) l['wa' + n] = params.clear ? '' : todayText();
    } else if (params.kind === 'call') {
      const n = params.attempt, w = params.clear ? null : whenParts(params.when);
      if (n === 1) {
        l.call1Date = w ? w.date : ''; l.call1Time = w ? w.time : '';
        if (w && String(params.result || '').trim()) l.callResult = String(params.result).trim();
      } else {
        l['call' + n] = w ? w.short : '';
      }
    }
    return recount(l);
  }

  function setLead(lead) {
    const i = state.leads ? state.leads.findIndex((x) => x.id === lead.id) : -1;
    if (i >= 0 && !('zoomEvent' in lead) && state.leads[i].zoomEvent && state.leads[i].zoomDate === lead.zoomDate) {
      lead = Object.assign({}, lead, { zoomEvent: state.leads[i].zoomEvent });
    }
    if (i >= 0) state.leads[i] = lead;
    persistLeads();
  }

  // ---------- תור שמירות שנשמר במכשיר (עד שהשרת מאשר) ----------
  // כל שינוי (שמירה / ↶ / ↷) נרשם כאן עם מזהה ייחודי לפני שהוא נשלח, ונמחק רק כשהשרת ענה.
  // אם האפליקציה נסגרה באמצע: ביציאה – נשלח מיד (keepalive), ובפתיחה הבאה – נשלח שוב לפי הסדר.
  // השרת מזהה שינוי שכבר הגיע (לפי המזהה) ולא מחיל אותו פעמיים.
  function newOpId() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9); }
  function obAll() { return store.get('outbox') || []; }
  function obAdd(item) { const l = obAll(); l.push(item); store.set('outbox', l.slice(-200)); }
  function obRemove(opId) { const l = obAll(); const n = l.filter((x) => x.opId !== opId); if (n.length !== l.length) store.set('outbox', n); }
  // פעולה שחיכתה בתור יותר מ-25 יום לא נשלחת לבד: השרת זוכר פעולות שבוצעו 30 יום, ואחרי זה הוא לא יכול לזהות שליחה חוזרת
  // תזכורות (כולל ↶/↷ שלהן): 30 יום – לפי ההחלטה של ליאל (06/11/2026)
  const OB_STALE_MS = 25 * 864e5, OB_STALE_REM_MS = 30 * 864e5;
  function obTime(x) { const t = x.at || parseInt(String(x.opId || '').split('-')[0], 36); return t > 1.7e12 ? t : Date.now(); }
  function obIsRem(x) { return /^(reminder|remCat)/.test(x.action || '') || !!x.rem; }
  function obIsStale(x) { return Date.now() - obTime(x) > (obIsRem(x) ? OB_STALE_REM_MS : OB_STALE_MS); }
  /** המזהה של התזכורת שהפעולה בתור נוגעת בה (אם זו פעולה על תזכורת) */
  function obRemId(x) { return x.rem ? x.rem.id : (/^(reminder|remCat)/.test(x.action || '') && x.params ? (x.params.id || x.params.newId) : ''); }
  function obRemScope(x) { return x.rem ? x.rem.scope : (/^remCat/.test(x.action || '') || (x.params && x.params.list === 'home') ? 'home' : 'fin'); }
  /** אישור / ביטול של שינוי מקומי – תזכורת או קטגוריה */
  function obConfirm(x) { const id = obRemId(x); if (!id) return; if (/^remCat/.test(x.action || '')) catConfirm(id); else remConfirm(obRemScope(x), id); }
  /** יש בתור פעולה על תזכורת / ↶ / ↷ שנוצרה לפני הפעולה הזו ועוד לא נשלחה – הסדר חשוב, לכן שולחים הכול יחד לפי הסדר */
  function obEarlierRem(opId) {
    const l = obAll(); const i = l.findIndex((x) => x.opId === opId);
    return l.slice(0, i < 0 ? l.length : i).some((x) => obIsRem(x) || x.action === 'undo' || x.action === 'redo');
  }
  const offlineNow = () => navigator.onLine === false;
  let offToastAt = 0;
  /** בלי חיבור: השינוי כבר על המסך ונשמר במכשיר – הודעה שקטה (פעם ב-20 שניות לכל היותר), בלי חלון */
  function savedOffline() { if (Date.now() - offToastAt > 20000) { offToastAt = Date.now(); toast('📱 נשמר במכשיר - יסונכרן לבד כשיהיה חיבור'); } }
  function kickSync() { setTimeout(() => { if (!offlineNow()) replayOutbox(); }, 400); }
  function obFresh() { return obAll().filter((x) => !obIsStale(x)); }
  let staleShownAt = 0;
  function showStaleOutbox() {
    const stale = obAll().filter(obIsStale);
    if (!stale.length || Date.now() - staleShownAt < 10 * 60000) return;
    staleShownAt = Date.now();
    const sh = openSheet(`<div class="row"><b class="grow">⏳ שינויים ישנים שלא נשלחו</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="small">השינויים האלה חיכו במכשיר זמן רב (יותר מ-25 יום, בתזכורות יותר מ-30 יום) ולא נשלחו לשרת. אחרי זמן כזה השרת כבר לא יכול לדעת אם הם בוצעו - לכן הם לא נשלחים לבד. החלט לכל אחד:</div>
      <div class="ob-stale">${stale.map((x) => `<div class="row" data-ob="${esc(x.opId)}" style="align-items:center;gap:8px;margin:8px 0">
        <div class="grow small"><b>${esc(x.desc || x.action)}</b><div class="muted">${esc(new Date(obTime(x)).toLocaleDateString('he-IL'))}</div></div>
        <button class="btn small" data-ob-send>שלח</button><button class="btn small secondary" data-ob-del>מחק</button></div>`).join('')}</div>`);
    sh.el.addEventListener('click', async (ev) => {
      const row = ev.target.closest('[data-ob]'); if (!row) return;
      const it = obAll().find((x) => x.opId === row.dataset.ob); if (!it) { row.remove(); return; }
      if (ev.target.closest('[data-ob-del]')) {
        obRemove(it.opId); row.remove(); toast('נמחק מהתור');
        // תזכורת: השינוי שנמחק מהתור יורד גם מהמסך (חוזר למה שיש בשרת)
        const rid = obRemId(it);
        if (rid && !obAll().some((x) => obRemId(x) === rid)) {
          if (/^remCat/.test(it.action)) { delete catOv()[rid]; catSaveOv(); } else { const sc = obRemScope(it); delete remOv()[sc][rid]; remSaveOv(); }
          redrawStage2(); redrawHome(); softRefresh();
        }
      }
      else if (ev.target.closest('[data-ob-send]')) {
        row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          const d = await api('batch', { ops: [{ action: it.action, params: it.params }] });
          const r = (d.results || [])[0] || {};
          obRemove(it.opId); row.remove();
          if (!r.ok || (r.data && r.data.done === false)) toast('לא נשמר - ' + (r.ok ? (r.data && r.data.message) : r.error), true);
          else { toast('✓ נשלח'); leadsFetchedAt = 0; softRefresh(); refetchUndoCounts(); }
        } catch (e) { row.querySelectorAll('button').forEach((b) => { b.disabled = false; }); toast('לא נשלח - ' + e.message, true); }
      }
      if (!sh.el.querySelector('[data-ob]')) sh.close();
    });
  }
  const OP_LABELS = { status: 'סטטוס', summary: 'עיקרי שיחה', shaiNotes: 'הערות של שי', notes: 'פירוט תוצאת זום', zoomDate: 'תאריך זום', zoomResult: 'תוצאת זום', callResult: 'תוצאת שיחה' };
  function opDesc(action, params, lead) {
    const who = lead && lead.name ? ' - ' + lead.name : '';
    if (action === 'updateLead') return Object.keys(params.fields || {}).map((k) => OP_LABELS[k] || k).join(', ') + who;
    if (action === 'markAttempt') return (params.kind === 'wa' ? 'WA ' : 'ניסיון שיחה ') + (params.attempt || '') + (params.clear ? ' (ביטול)' : '') + who;
    if (action === 'undo') return '↶ ביטול פעולה' + who;
    if (action === 'redo') return '↷ ביצוע שוב' + who;
    return action;
  }
  let flushingOnExit = false;
  /** יוצאים מהאפליקציה: שולחים מיד את כל מה שבתור, בבקשה אחת לפי הסדר (בלי לחכות לתשובה) */
  function flushOutboxOnExit() {
    const items = obFresh();
    if (!items.length || !state.session || !CFG.apiUrl || flushingOnExit) return;
    flushingOnExit = true; setTimeout(() => { flushingOnExit = false; }, 3000);
    const body = { action: 'batch', session: state.session, v: APP_VERSION, ops: items.map((x) => ({ action: x.action, params: x.params })) };
    if (state.viewAs) body.viewAs = state.viewAs;
    try { fetch(CFG.apiUrl, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }).catch(() => {}); } catch (e) { /* */ }
  }
  /** בפתיחה: שולח את מה שנשאר בתור מהפעם הקודמת, לפי הסדר; מה שהשרת דחה – מוצג בהודעה */
  let replayP = null;
  function replayOutbox() {
    showStaleOutbox();
    const items = obFresh().slice(0, 40);   // השרת מטפל בעד 40 בבקשה – השאר בסבב הבא (מיד אחרי)
    if (!items.length || replayP) return replayP || Promise.resolve();
    syncStart();
    let batchOk = false;
    replayP = api('batch', { ops: items.map((x) => ({ action: x.action, params: x.params })) }).then((d) => {
      batchOk = true;
      const failed = [];
      let busy = 0;
      (d.results || []).forEach((r, i) => {
        const it = items[i];
        if ((!r.ok && r.code === 'BUSY') || (r.ok && r.data && r.data.duplicate && r.data.running)) { busy++; return; }   // עסוק / עדיין רץ – נשאר בתור, יישלח שוב בפעם הבאה
        obRemove(it.opId);
        // תזכורת שחיכתה בתור – עכשיו השרת אישר
        obConfirm(it);
        if (r.ok) calErrNotice(r.data);
        if (!r.ok || (r.data && r.data.done === false)) failed.push({ desc: it.desc, why: r.ok ? (r.data && r.data.message) : r.error });
      });
      if (failed.length) {
        openSheet(`<div class="row"><b class="grow">⚠️ שינויים שלא נשמרו</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
          <div class="small">האפליקציה נסגרה לפני שהשינויים האלה אושרו. שלחתי אותם שוב - והגיליון לא קיבל אותם:</div>
          <ul class="small">${failed.map((f) => `<li><b>${esc(f.desc)}</b> - ${esc(f.why || 'נדחה')}</li>`).join('')}</ul>
          <div class="muted small">בדקו את הלידים האלה ושמרו שוב אם צריך.</div>
          <button class="btn" data-x>הבנתי</button>`);
      } else if (busy) busyQueued();
      else toast('✓ סונכרנו ' + items.length + ' שינויים שחיכו במכשיר');
      leadsFetchedAt = 0; softRefresh(); refetchUndoCounts();
    }).catch(() => { /* אין חיבור – נשאר בתור, ננסה שוב בחזרה לאפליקציה */ })
      .finally(() => {
        syncEnd(); replayP = null;
        // נוספו לתור פעולות בזמן הסנכרון – סבב נוסף מיד (בלי לחכות ל-45 שניות)
        const sent = {}; items.forEach((x) => { sent[x.opId] = 1; });
        if (batchOk && !offlineNow() && obFresh().some((x) => !sent[x.opId])) setTimeout(replayOutbox, 1500);
      });
    return replayP;
  }
  // סנכרון ברקע: כשהחיבור חוזר, וכל 45 שניות כשהאפליקציה פתוחה ויש משהו בתור
  window.addEventListener('online', () => { if (state.session) setTimeout(replayOutbox, 800); });
  setInterval(() => {
    if (document.visibilityState === 'visible' && state.session && !syncN && !offlineNow() && obFresh().length) replayOutbox();
  }, 45000);
  window.addEventListener('pagehide', flushOutboxOnExit);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushOutboxOnExit(); });

  /**
   * שמירה אופטימית: מעדכן מיד, שולח ברקע (לפי הסדר לכל ליד), ובכישלון – מחזיר למצב הקודם ומודיע.
   * hooks.onChange(lead) – לצייר מחדש; hooks.okMsg – הודעת הצלחה.
   */
  function optimistic(lead, action, params, hooks) {
    hooks = hooks || {};
    lead = findLead(lead.id) || lead;   // תמיד על הגרסה העדכנית שבזיכרון
    if (action === 'markAttempt' && params.kind === 'wa' && !params.attempt && !params.clear) {
      const n = [1, 2, 3].find((i) => !String(lead['wa' + i] || '').trim());
      if (n) params = Object.assign({}, params, { attempt: n });   // מספר מפורש – שליחה חוזרת לא תסמן WA נוסף
    }
    const before = lead;
    const tLocal = performance.now();
    const local = applyLocal(lead, action, params);
    setLead(local);
    hooks.onChange && hooks.onChange(local, 'local');
    const lt = Math.round(performance.now() - tLocal);   // כמה זמן לקח לעדכן את המסך (מדידה)
    const tQueued = performance.now();
    const id = lead.id;
    const ver = bumpLocal(id);
    syncStart();
    const opId = newOpId();
    if (!String(id).startsWith('tmp-')) obAdd({ opId, action, desc: opDesc(action, params, lead), at: Date.now(), params: Object.assign({}, params, { row: lead.row, id: lead.id, opId }) });
    const seq = (seqByLead[id] = (seqByLead[id] || 0) + 1);
    pendingByLead[id] = (pendingByLead[id] || 0) + 1;
    const undoEntry = { leadId: id, before: before };
    pushUndoLocal(undoEntry); clearRedoLocal();
    state.undoCount++; state.redoCount = 0; updateUndoBtn();
    const run = () => {
      const cur = findLead(id) || lead;
      if (String(cur.id).startsWith('tmp-')) return Promise.reject(new Error('הליד עוד לא נשמר בגיליון'));
      return apiBusyRetry(action, Object.assign({}, params, { row: cur.row, id: cur.id, opId, _lt: lt, _qw: Math.round(performance.now() - tQueued) }));
    };
    const p = (queueByLead[id] || Promise.resolve()).catch(() => {}).then(run);
    queueByLead[id] = p;
    p.then((d) => {
      obRemove(opId);
      markDerivedStale();
      if (d.undoCount != null) { state.undoCount = d.undoCount; state.redoCount = d.redoCount || 0; updateUndoBtn(); }
      if (seq === seqByLead[realId(id)] && ver === localVer[realId(id)] && d.lead) { setLead(d.lead); hooks.onChange && hooks.onChange(d.lead, 'server'); }
      hooks.onOk && hooks.onOk(d);
      if (d.ghost) toast(d.ghost.copied ? 'הועתק ללשונית הגוסטינג ✓' : d.ghost.reason, !d.ghost.copied && !/כבר קיים/.test(d.ghost.reason));
      if (d.reward && d.reward.warning) toast('⚠️ ' + d.reward.warning, true);
    }).catch((e) => {
      if (e.code === 'AUTH') return;   // נשאר בתור – יישלח אחרי כניסה מחדש
      if (e.code === 'BUSY') { busyQueued(); return; }   // נשאר בתור ועל המסך
      obRemove(opId);
      state.undoCount = Math.max(0, state.undoCount - 1); updateUndoBtn();
      dropUndoLocal(undoEntry);
      if (seq === seqByLead[realId(id)]) { const b = findLead(id) ? withId(before, findLead(id)) : before; setLead(b); hooks.onChange && hooks.onChange(b, 'revert'); }
      hooks.onFail && hooks.onFail(e);
      toast('השמירה נכשלה - נסה שוב · ' + e.message, true);
    }).finally(() => {
      pendingByLead[id]--;
      if (!pendingByLead[id]) { delete pendingByLead[id]; }
      syncEnd();
    });
    return p;
  }

  // ---------- בטל (↶) ----------
  // מחסנית מקומית: מצב הליד לפני כל פעולה – כדי שהביטול יופיע במסך מיד
  let undoStack = null;
  function getUndoStack() { if (!undoStack) undoStack = store.get('undo') || []; return undoStack; }
  function saveUndoStack() { store.set('undo', getUndoStack().slice(-15)); }
  function pushUndoLocal(entry) { const st = getUndoStack(); st.push(entry); while (st.length > 15) st.shift(); saveUndoStack(); }
  function dropUndoLocal(entry) { const st = getUndoStack(); const i = st.indexOf(entry); if (i >= 0) { st.splice(i, 1); saveUndoStack(); } }
  // ↷: מה שבוטל – כדי שה"בצע שוב" יופיע במסך מיד
  let redoStack = null;
  function getRedoStack() { if (!redoStack) redoStack = store.get('redo') || []; return redoStack; }
  function saveRedoStack() { store.set('redo', getRedoStack().slice(-15)); }
  function pushRedoLocal(entry) { const st = getRedoStack(); st.push(entry); while (st.length > 15) st.shift(); saveRedoStack(); }
  function dropRedoLocal(entry) { const st = getRedoStack(); const i = st.indexOf(entry); if (i >= 0) { st.splice(i, 1); saveRedoStack(); } }
  function clearRedoLocal() { redoStack = []; saveRedoStack(); }
  /** גרסה שמורה של ליד, עם המזהה והשורה של הליד כפי שהוא עכשיו */
  function withId(saved, cur) { return Object.assign({}, saved, { id: cur.id, row: cur.row, _pending: cur._pending }); }

  /** מציג ליד שהשתנה – רק במקום שבו הוא מופיע במסך */
  function showLead(lead, force) {
    if (rowEl(lead.id)) patchRow(lead.id, lead, force);
    else if (onLeadCard(lead.id)) { if (force || !cardBusy()) { if (force) cardDirty = () => false; renderLead(lead); } }
    else if (location.hash === '#/untreated' && !isEditing()) renderUntreated();
  }

  function updateUndoBtn() {
    const b = $app.querySelector('[data-act="undo"]');
    if (b) b.disabled = !state.undoCount;
    const r = $app.querySelector('[data-act="redo"]');
    if (r) r.disabled = !state.redoCount;
  }
  function syncUndoCounts(d) {
    if (d && d.undoCount != null) state.undoCount = d.undoCount;
    if (d && d.redoCount != null) state.redoCount = d.redoCount;
    updateUndoBtn();
  }
  function refetchUndoCounts() { api('undoCount').then(syncUndoCounts).catch(() => {}); }

  /** רענון ברקע של המסך הנוכחי – מעדכן רק מה שהשתנה */
  function onLeadsChanged() {
    updateBadges();
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    if (parts[0] === 'leads') updateLeadsView();
    else if (parts[0] === 'lead' && parts[1]) { const l = findLead(decodeURIComponent(parts[1])); if (l && !cardBusy()) renderLead(l); }
    else if (parts[0] === 'untreated' && !isEditing()) renderUntreated();
    else if (parts[0] === 'month' && state.month && !isEditing()) { const ml = monthLocal(state.leads, state.month); if (ml) renderMonth(isAdmin() ? 'שכר שי' : 'השכר שלי', ml); }
  }
  // פעולות "נקה" שעוד בדרך לשרת – 🔄 מחכה להן, כדי שהרשימה שתגיע כבר תכיר אותן
  const opsInFlight = new Set();
  function trackOp(p) {
    opsInFlight.add(p);
    p.catch(() => {}).finally(() => opsInFlight.delete(p));
    return p;
  }
  let hardRefreshing = null;
  /**
   * 🔄 – כמו כניסה מחדש: מחכים שהשמירות והניקויים שבדרך יגיעו לשרת, מוחקים את המטמון בשרת,
   * וטוענים הכל מחדש (לידים, מסכים מחושבים, התראות, זומים לשיוך). התור של השמירות לא נמחק.
   */
  function hardRefresh() {
    if (hardRefreshing) return hardRefreshing;
    toast('מרענן…');
    const waitFor = [...opsInFlight, undoChain].concat(Object.values(queueByLead), replayP ? [replayP] : []);
    hardRefreshing = Promise.allSettled(waitFor)
      .then(() => (obAll().length ? replayOutbox() : null))
      .then(() => api('flushCaches').catch(() => {}))
      .then(() => { leadsFetchedAt = 0; return Promise.all([prefetchAll(false), refreshNotifs(), refreshAlerts()]); })
      .then(() => {
        refetchUndoCounts();
        updateBadges();
        // שורות "נוקה: … ↶ ביטול" יורדות מהמסך (הן רק בזיכרון המכשיר). הניקוי עצמו כבר שמור בשרת,
        // והרשימות שנטענו עכשיו מהשרת כבר בלי הפריטים שנוקו.
        [lateUndo, gapUndo, debtUndo, anomUndo, invUndo].forEach((m) => Object.keys(m).forEach((k) => delete m[k]));
        if (!isEditing()) route();   // המסך הנוכחי מצויר מחדש מהנתונים הטריים
        toast('✓ עודכן');
      })
      .catch((e) => toast('הרענון לא הושלם: ' + e.message, true))
      .finally(() => { hardRefreshing = null; });
    return hardRefreshing;
  }
  function softRefresh() {
    if (isTrainer()) { if (!isEditing()) route(); return; }
    const page = location.hash.replace(/^#\/?/, '').split('/')[0];
    if (!['leads', 'lead', 'untreated'].includes(page) && !isEditing()) route();   // מסכים אחרים: מוצגים מהזיכרון ומתעדכנים
    leadsFetchedAt = 0;
    refreshLeads(true).then((ch) => { if (ch) onLeadsChanged(); }).catch(() => {});
  }
  let undoChain = Promise.resolve();
  /**
   * ↶ ו-↷: המסך משתנה מיד (מהמחסנית המקומית), הגיליון ברקע – לפי הסדר, אחרי שכל השמירות שבדרך הסתיימו.
   * אם הגיליון לא מאשר – המסך חוזר למה שהיה.
   */
  function undoRedo(isUndo) {
    if (!(isUndo ? state.undoCount : state.redoCount)) return;
    const tLocal = performance.now();
    const entry = (isUndo ? getUndoStack() : getRedoStack()).pop() || null;
    isUndo ? saveUndoStack() : saveRedoStack();
    let current = null, reinserted = false, removed = null, removedAt = -1, back = null, coachBack = null;
    if (entry && entry.kind === 'delete' && state.leads && !findLead(entry.leadId)) {
      // ↶ מחיקה → הליד חוזר
      state.leads.splice(Math.max(0, entry.at || 0), 0, entry.before); persistLeads(); reinserted = true;
      back = { kind: 'redelete', leadId: entry.leadId, before: entry.before, at: entry.at };
      updateLeadsView();
    } else if (entry && entry.kind === 'redelete' && state.leads) {
      // ↷ מחיקה → הליד יורד שוב
      removedAt = state.leads.findIndex((l) => l.id === entry.leadId);
      if (removedAt >= 0) {
        removed = state.leads[removedAt]; state.leads.splice(removedAt, 1); persistLeads();
        back = { kind: 'delete', leadId: removed.id, before: removed, at: removedAt };
        if (onLeadCard(removed.id)) location.hash = '#/leads'; else updateLeadsView();
      }
    } else if (entry && (entry.kind === 'rem' || /^coach/.test(entry.kind || ''))) {
      // הוספת מאמן / הורדת פגישה: מיד במסך המאמנים, בשרת ברקע
      coachBack = stage2Local(entry);
      back = coachBack.back;
      redrawStage2(); redrawHome();
    } else if (entry && state.leads) {
      current = findLead(entry.leadId);
      if (current) {
        try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) { /* */ }
        const b = withId(entry.before, current);
        setLead(b); showLead(b, true);
        back = { leadId: current.id, before: current };
      }
    }
    // הליד "בשמירה" עד שהשרת מאשר – רענון ברקע לא יחזיר אותו לערך הישן
    const pid = current ? current.id : null;
    const ver = pid ? bumpLocal(pid) : 0;
    if (pid) pendingByLead[pid] = (pendingByLead[pid] || 0) + 1;
    syncStart();
    if (back) (isUndo ? pushRedoLocal : pushUndoLocal)(back);
    if (isUndo) { state.undoCount = Math.max(0, state.undoCount - 1); state.redoCount++; }
    else { state.redoCount = Math.max(0, state.redoCount - 1); state.undoCount++; }
    updateUndoBtn();
    const opId = newOpId();
    const remEntry = entry && entry.kind === 'rem' ? { id: entry.id, scope: entry.scope || 'fin' } : null;
    obAdd(Object.assign({ opId, action: isUndo ? 'undo' : 'redo', desc: opDesc(isUndo ? 'undo' : 'redo', {}, current) + (remEntry ? ' - תזכורת' : ''), at: Date.now(), params: { opId } }, remEntry ? { rem: remEntry } : {}));
    if (!entry) toast(isUndo ? 'מבטל…' : 'מבצע שוב…');
    const revert = () => {
      if (coachBack) { stage2Local(coachBack.back); if (entry && entry.kind === 'rem') remConfirm(entry.scope || 'fin', entry.id); redrawStage2(); redrawHome(); }
      if (current && ver === localVer[realId(current.id)]) { setLead(current); showLead(current, true); }
      if (reinserted) { state.leads = state.leads.filter((l) => l.id !== entry.leadId); persistLeads(); updateLeadsView(); }
      if (removed) { state.leads.splice(Math.max(0, removedAt), 0, removed); persistLeads(); updateLeadsView(); }
      if (back) (isUndo ? dropRedoLocal : dropUndoLocal)(back);
      if (entry) (isUndo ? pushUndoLocal : pushRedoLocal)(entry);
    };
    // מדידה: כמה זמן לקח למסך להשתנות (−1 = לא היה מה להחיל במסך מיד – מחכים לשרת)
    const lt = entry && (current || reinserted || removed || coachBack) ? Math.round(performance.now() - tLocal) : -1;
    const tQueued = performance.now();
    undoChain = undoChain.then(async () => {
      await Promise.allSettled(Object.values(queueByLead).concat(replayP ? [replayP] : []));
      try {
        // ↶/↷ של תזכורת בלי חיבור (או אחרי פעולות על תזכורות שעוד בתור): נשאר בתור ונשלח יחד איתן לפי הסדר
        if (remEntry && (offlineNow() || obEarlierRem(opId))) { if (offlineNow()) savedOffline(); kickSync(); return; }
        const d = await apiBusyRetry(isUndo ? 'undo' : 'redo', { opId, _lt: lt, _qw: Math.round(performance.now() - tQueued) });
        obRemove(opId);
        calErrNotice(d);
        syncUndoCounts(d);
        if (entry && entry.kind === 'rem') remConfirm(entry.scope || 'fin', entry.id);
        if (d.done) {
          // תשובה מהשרת מוחלת רק אם לא נעשה מאז שינוי מקומי חדש יותר באותו ליד
          if (d.lead && (!pid || ver === localVer[realId(pid)])) { setLead(d.lead); showLead(d.lead); }
          else if (d.lead && !pid) { setLead(d.lead); showLead(d.lead); }
          if (d.warning) toast('⚠️ ' + d.warning, true);
          else if (!entry) toast(d.message);
          if (d.coach) refreshStage2('coaches');
          markDerivedStale();
        } else {
          revert();
          toast((isUndo ? 'הביטול' : 'הביצוע מחדש') + ' נכשל - ' + d.message, true);
          softRefresh();
        }
      } catch (e) {
        if (e.code === 'BUSY') { busyQueued(); return; }   // נשאר בתור ועל המסך
        if (!e.code && remEntry) { savedOffline(); return; }   // תזכורת בלי חיבור: נשאר בתור ועל המסך, יסונכרן לבד
        obRemove(opId);
        revert();
        if (e.code !== 'AUTH') toast('השמירה נכשלה - נסה שוב · ' + e.message, true);
        refetchUndoCounts();
      } finally {
        if (pid) { pendingByLead[pid]--; if (!pendingByLead[pid]) delete pendingByLead[pid]; }
        syncEnd();
      }
    });
  }
  function undoLast() { undoRedo(true); }
  function redoLast() { undoRedo(false); }

  function rowEl(id) { return $app.querySelector(`.g-row[data-id="${CSS.escape(id)}"]`); }

  function markRow(id, kind, msg) {
    const el = rowEl(id);
    if (!el) return;
    const s = el.querySelector('.g-saved');
    s.className = 'g-saved ' + kind;
    s.textContent = msg;
    clearTimeout(s._t);
    if (kind === 'ok') s._t = setTimeout(() => { s.textContent = ''; s.className = 'g-saved'; }, 2500);
  }

  /** מעדכן שורה במקום, בלי לפגוע בשדה שהמשתמשת מקלידה בו כרגע. */
  function patchRow(oldId, lead, force) {
    const el = rowEl(oldId);
    if (!el || !lead) return;
    el.dataset.id = lead.id;
    el.classList.toggle('untreated', !!lead.untreated);
    el.classList.toggle('pending', !!lead._pending);
    const nm = el.querySelector('.g-name a');
    nm.textContent = lead.name || '(ללא שם)'; nm.setAttribute('href', '#/lead/' + lead.id);
    const ph = el.querySelector('.g-phone a');
    ph.textContent = lead.phone || ''; ph.setAttribute('href', telHref(lead.phone));
    el.querySelector('.g-entry').textContent = fmtIso(lead.entry) || lead.entryRaw || '';
    el.querySelector('.g-att').innerHTML = attemptsHtml(lead);
    const sel = el.querySelector('select[data-status]');
    if (force || !sel || document.activeElement !== sel) el.querySelector('.g-status').innerHTML = statusSelect(lead);
    el.querySelector('.g-zoom').textContent = lead.zoomDate ? '🎥 ' + fmtIso(lead.zoomDate) : '';
    el.querySelectorAll('textarea[data-field]').forEach((t) => {
      if (force || document.activeElement !== t) t.value = lead[t.dataset.field] || '';
    });
  }

  function rowSave(lead, action, params, okMsg) {
    stickyIds.add(lead.id);
    return optimistic(lead, action, params, {
      onChange: (l, why) => { patchRow(l.id, l); if (why === 'local') markRow(l.id, 'busy', 'שומר…'); },
      onOk: () => { markRow(lead.id, 'ok', okMsg || 'נשמר ✓'); afterClosed(lead, params); },
      onFail: () => markRow(lead.id, 'err', 'לא נשמר ✕'),
    });
  }

  // ---------- "לא רלוונטי": סיבה חובה (01/01/2027). השרת בודק שוב ורושם מי, מתי ולמה ----------
  const IRR = 'לא רלוונטי', IRR_OTHER = 'אחר';
  const IRR_REASONS = ['לא מאמן/ת ולא בהסמכה', 'מספר שגוי או לא קיים', 'ליד כפול', 'ביקש/ה להסיר', IRR_OTHER];
  function askIrr(lead, onOk, onCancel) {
    let reason = '', done = false;
    const sh = openSheet(`
      <div class="row"><b class="grow">למה ${esc(lead.name || 'הליד')} לא רלוונטי?</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="irr-opts">${IRR_REASONS.map((r) => `<button type="button" class="chip" data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div>
      <div class="field" id="irr-note-wrap" hidden><label for="irr-note">הסבר (חובה)</label><input id="irr-note" autocomplete="off" maxlength="300"></div>
      <div class="notice small" id="irr-warn" hidden></div>
      <div class="row" style="margin-top:10px"><button class="btn grow" data-ok>לסמן לא רלוונטי</button><button class="btn ghost" data-x>ביטול</button></div>`);
    const q = (x) => sh.el.querySelector(x);
    sh.el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => {
      reason = b.dataset.r;
      sh.el.querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === b));
      q('#irr-note-wrap').hidden = reason !== IRR_OTHER; q('#irr-warn').hidden = true;
      if (reason === IRR_OTHER) q('#irr-note').focus();
    }; });
    sh.el.addEventListener('click', (e) => { if (!done && !sh.el.isConnected && onCancel) { done = true; onCancel(); } });
    q('[data-ok]').onclick = () => {
      const note = reason === IRR_OTHER ? q('#irr-note').value.trim() : '';
      const bad = (m) => { const w = q('#irr-warn'); w.hidden = false; w.textContent = m; };
      if (!reason) return bad('צריך לבחור סיבה');
      if (reason === IRR_OTHER && note.length < 2) return bad('חובה לכתוב הסבר');
      done = true; sh.close(); onOk({ reason, reasonNote: note });
    };
  }

  function bindGrid(root) {
    const leadOf = (el) => {
      const row = el.closest('.g-row[data-id]');
      return row && findLead(row.dataset.id);
    };

    root.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-call],[data-wa]');
      if (!b) return;
      const lead = leadOf(b);
      if (!lead) return;
      if (b.dataset.call) return openCallDialog(lead, Number(b.dataset.call));
      const n = Number(b.dataset.wa);
      const cur = waText(lead, n);
      if (cur) {
        if (!confirm(`לבטל את WA ${n} (${cur})?`)) return;
        rowSave(lead, 'markAttempt', { kind: 'wa', attempt: n, clear: true }, 'בוטל ✓').catch(() => {});
      } else {
        rowSave(lead, 'markAttempt', { kind: 'wa', attempt: n }).catch(() => {});
      }
    });

    root.addEventListener('change', (ev) => {
      const sel = ev.target.closest('select[data-status]');
      if (!sel) return;
      const lead = leadOf(sel);
      if (!lead || !sel.value || sel.value === lead.status || sel.value === sk(lead)) return;
      if (sel.value === 'Ghosting' && !confirm(`לסמן את ${lead.name} כ-Ghosting? הליד יועתק גם ללשונית הגוסטינג.`)) {
        sel.value = lead.status;
        return;
      }
      const save = (why) => rowSave(lead, 'updateLead', Object.assign({ fields: { status: sel.value } }, why)).catch(() => { sel.value = lead.status; });
      if (sel.value === IRR) return askIrr(lead, (why) => { sel.value = IRR; save(why); }, () => { sel.value = sk(lead) || lead.status; });
      save();
    });

    // הערות של שי / עיקרי שיחה: שורה אחת שמתרחבת בלחיצה, נשמר כשיוצאים מהשדה
    const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
    root.addEventListener('focusin', (ev) => {
      const t = ev.target.closest('textarea[data-field]');
      if (t) { t.classList.add('open'); grow(t); }
    });
    root.addEventListener('input', (ev) => {
      const t = ev.target.closest('textarea[data-field]');
      if (t) grow(t);
    });
    root.addEventListener('focusout', (ev) => {
      const t = ev.target.closest('textarea[data-field]');
      if (!t) return;
      t.classList.remove('open'); t.style.height = '';
      const lead = leadOf(t);
      if (!lead) return;
      const k = t.dataset.field, v = t.value.trim();
      if (v === String(lead[k] || '').trim()) return;
      rowSave(lead, 'updateLead', { fields: { [k]: v } }).catch(() => {});
    });
  }

  // ---------- חלון כללי מלמטה ----------
  function openSheet(html) {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-x]')) close(); });
    return { el: wrap, close };
  }

  // ---------- הוספת ליד ידני ----------
  function isoToday() { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; }

  // ניקוי הדבקה (24/12/2026): באייפון נדבק לפעמים גם טקסט מסביב (למשל "מקור הוספה"). מחלצים רק את המייל / המספר.
  // אם אין מה לנקות, או שלא נמצא מייל / מספר - הטקסט נשאר בדיוק כמו שהוא.
  function cleanEmail(t) {
    const s = String(t || '').trim();
    if (!/[^\w.!#$%&'*+\/=?^`{|}~@-]/.test(s)) return s;
    const m = s.match(/[\w.!#$%&'*+\/=?^`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i);
    return m ? m[0] : s;
  }
  function cleanPhone(t) {
    const raw = String(t || '').trim();
    if (!/[^\d\s+().-]/.test(raw) && !/[\r\n]/.test(raw)) return raw;
    const s = raw.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u2010-\u2015]/g, '-').replace(/\u00a0/g, ' ');
    const m = s.match(/(?:^|[^\d+])((?:\+?972[ ().-]*0?|0)(?:[ ().-]*\d){8,9})(?!\d|[ ().-]+[1-9])/) || s.match(/(?:^|[^\d+])(\+?\d(?:[ ().-]*\d){8,14})(?![ ().-]*\d)/);
    return m ? m[1].trim() : raw;
  }
  /** מנקה בהדבקה (מהטקסט המקורי, לפני שהשדה מוחק ירידות שורה) וגם אם הטקסט נכנס בדרך אחרת (הצעה מהמקלדת). */
  function cleanOnPaste(input, clean) {
    input.addEventListener('paste', (e) => {
      const t = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      const v = clean(t);
      if (!v || v === t.trim()) return;   // אין מה לנקות - הדבקה רגילה
      e.preventDefault();
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.addEventListener('input', (e) => {
      if (e.isComposing) return;
      const v = clean(input.value);
      if (v !== input.value.trim()) input.value = v;
    });
  }

  function openAddLead() {
    const sources = (state.meta && state.meta.sources) || [];
    // טיוטה (24/12/2026): מה שמולא נשמר במכשיר תוך כדי הקלדה, עד "הוספה" או ✕ (לכל היותר יממה). נמחק גם ביציאה מהחשבון.
    const FIELDS = ['name', 'phone', 'email', 'source'], dKey = store.key('addDraft');
    let draft = store.get('addDraft');
    if (!draft || Date.now() - draft.at > 864e5) draft = null;
    const sh = openSheet(`
      <div class="row"><b class="grow">הוספת ליד</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label class="no-sel" for="al-name">שם *</label><input id="al-name" autocomplete="off"></div>
      <div class="field"><label class="no-sel" for="al-phone">טלפון *</label><input id="al-phone" type="tel" inputmode="tel" class="ltr-input" autocomplete="off"></div>
      <div class="field"><label class="no-sel" for="al-email">מייל</label><input id="al-email" type="email" inputmode="email" class="ltr-input" autocomplete="off"></div>
      <div class="field"><label class="no-sel" for="al-source">מקור</label><input id="al-source" list="al-sources" placeholder="בחרו מהרשימה או כתבו" autocomplete="off">
        <datalist id="al-sources">${sources.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="notice small" id="al-warn" hidden></div>
      <button class="btn no-sel" data-save>הוספה</button>`);
    const $ = (id) => sh.el.querySelector(id);
    cleanOnPaste($('#al-phone'), cleanPhone);
    cleanOnPaste($('#al-email'), cleanEmail);
    if (draft) FIELDS.forEach((k) => { $('#al-' + k).value = draft[k] || ''; });
    sh.el.addEventListener('input', () => {
      const d = { at: Date.now() };
      FIELDS.forEach((k) => { d[k] = $('#al-' + k).value; });
      if (FIELDS.some((k) => d[k].trim())) store.set('addDraft', d); else LS.del(dKey);
    });
    $('[data-x]').addEventListener('click', () => LS.del(dKey));
    setTimeout(() => $('#al-name').focus(), 50);
    let confirmedDup = false;
    $('[data-save]').onclick = () => {
      const name = $('#al-name').value.trim(), phone = cleanPhone($('#al-phone').value);
      const email = cleanEmail($('#al-email').value), source = $('#al-source').value.trim();
      const warn = $('#al-warn');
      if (!name) { warn.hidden = false; warn.textContent = 'חסר שם'; return; }
      if (phone.replace(/\D/g, '').length < 9) { warn.hidden = false; warn.textContent = 'מספר טלפון לא תקין'; return; }
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { warn.hidden = false; warn.textContent = 'כתובת מייל לא תקינה'; return; }
      // בדיקת כפילות מיידית מול הרשימה שבזיכרון
      const pk = (x) => String(x || '').replace(/\D/g, '').slice(-9);
      const dups = (state.leads || []).filter((l) => pk(l.phone) && pk(l.phone) === pk(phone));
      if (dups.length && !confirmedDup) {
        warn.hidden = false;
        warn.innerHTML = `⚠️ הטלפון כבר קיים אצל: ${dups.map((d) => `<b>${esc(d.name)}</b> (${esc(fmtIso(d.entry) || d.entryRaw)}, ${esc(d.status || 'ללא סטטוס')})`).join(', ')}.<br>ללחוץ שוב על "הוספה" כדי להוסיף בכל זאת.`;
        confirmedDup = true;
        return;
      }
      LS.del(dKey);
      sh.close();
      addLeadOptimistic({ name, phone, email, source }, confirmedDup);
    };
  }

  function addLeadOptimistic(f, force) {
    const tmpId = 'tmp-' + Date.now();
    const who = (CFG.senderNames || {})[state.realRole] || '';
    const temp = {
      id: tmpId, row: 0, _pending: true, entry: isoToday(), entryRaw: todayText(), name: f.name, phone: f.phone, email: f.email,
      ad: 'ידני – ' + who, source: f.source, status: 'ליד חדש', statusKey: 'ליד חדש', calls: 0, was: 0,
      updatedAt: Date.now(), lastActivity: Date.now(), untreated: false,
    };
    state.leads = [temp].concat(state.leads || []);
    persistLeads();
    stickyIds.add(tmpId);
    updateLeadsView();
    markRow(tmpId, 'busy', 'שומר…');
    toast('נוסף ✓ (נשמר לגיליון ברקע)');
    const dropTemp = () => {
      state.leads = state.leads.filter((l) => l.id !== tmpId); persistLeads();
      updateLeadsView();
      if (onLeadCard(tmpId)) location.hash = '#/leads';
    };
    // פעולות על הליד בזמן שהוא נשמר מחכות בתור לסיום ההוספה, ואז נשלחות עם השורה האמיתית
    const addP = api('addLead', Object.assign({}, f, { force: !!force })).then((d) => {
      if (d.duplicate) {
        // השרת מצא כפילות שלא הייתה ברשימה שבזיכרון
        dropTemp();
        if (confirm(`הטלפון כבר קיים אצל: ${d.duplicate.map((x) => x.name).join(', ')}. להוסיף בכל זאת?`)) addLeadOptimistic(f, true);
        return;
      }
      if (!d.lead) return;
      const i = state.leads.findIndex((l) => l.id === tmpId);
      const cur = i >= 0 ? state.leads[i] : null;
      // אם כבר נערך בזמן השמירה – שומרים את מה שבמסך, עם המזהה והשורה האמיתיים
      const real = cur && isPending(tmpId)
        ? Object.assign({}, cur, { id: d.lead.id, row: d.lead.row, entry: d.lead.entry, entryRaw: d.lead.entryRaw })
        : Object.assign({}, d.lead);
      delete real._pending;
      aliasOf[tmpId] = real.id;
      if (queueByLead[tmpId]) queueByLead[real.id] = queueByLead[tmpId];
      if (seqByLead[tmpId]) seqByLead[real.id] = Math.max(seqByLead[real.id] || 0, seqByLead[tmpId]);
      const dup = state.leads.findIndex((l) => l.id === real.id);
      if (dup >= 0 && dup !== i) state.leads.splice(dup, 1);
      const j = state.leads.findIndex((l) => l.id === tmpId);
      if (j >= 0) state.leads[j] = real; else state.leads.unshift(real);
      persistLeads();
      if (stickyIds.has(tmpId)) stickyIds.add(real.id);
      if (rowEl(tmpId)) { patchRow(tmpId, real); markRow(real.id, 'ok', 'נשמר ✓'); }
      if (onLeadCard(tmpId)) {
        history.replaceState(null, '', '#/lead/' + real.id); lastShellHash = location.hash;
        if (!cardBusy()) renderLead(real);
      }
      markDerivedStale();
    }).catch((e) => {
      dropTemp();
      if (e.code !== 'AUTH') toast('הליד לא נוסף לגיליון: ' + e.message, true);
      throw e;
    });
    queueByLead[tmpId] = addP;
    addP.catch(() => {});
  }

  // ---------- קביעת זום: פרטי הליד להעתקה, ואז היומן ----------
  function copyText(t, btn) {
    const done = () => { if (btn) { const o = btn.textContent; btn.textContent = 'הועתק ✓'; setTimeout(() => { btn.textContent = o; }, 1500); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => fallback());
    else fallback();
    function fallback() {
      const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { /* */ } ta.remove();
    }
  }

  // מחיקת ליד (ליאל): מהמסך מיד, בגיליון ברקע (עם העתקה ל"לידים שנמחקו"); ↶ מחזיר
  function deleteLead(lead) {
    const ze = lead.zoomEvent && lead.zoomEvent.start > Date.now() ? lead.zoomEvent : null;
    let msg = `למחוק את ${lead.name}?\nזה ימחק את השורה מהגיליון (עותק נשמר בלשונית "לידים שנמחקו", ו-↶ מחזיר).`;
    if (ze) msg = `⚠️ ל${lead.name} יש זום ביומן ב-${fmtTs(ze.start)} - הפגישה לא תבוטל אוטומטית.\n\n` + msg;
    if (!confirm(msg)) return;
    const idx = state.leads.findIndex((l) => l.id === lead.id);
    state.leads = state.leads.filter((l) => l.id !== lead.id); persistLeads();
    const entry = { kind: 'delete', leadId: lead.id, before: lead, at: idx };
    pushUndoLocal(entry); clearRedoLocal();
    state.undoCount++; state.redoCount = 0;
    location.hash = '#/leads';
    toast('נמחק ✓ (↶ מחזיר)');
    api('deleteLead', { row: lead.row, id: lead.id, name: lead.name, phone: lead.phone, force: true }).then((d) => {
      syncUndoCounts(d);
      markDerivedStale();
    }).catch((e) => {
      dropUndoLocal(entry); state.undoCount = Math.max(0, state.undoCount - 1); updateUndoBtn();
      state.leads.splice(Math.max(0, idx), 0, lead); persistLeads();
      updateLeadsView();
      if (e.code !== 'AUTH') toast('הליד לא נמחק: ' + e.message, true);
    });
  }

  // ---------- אישור זום בווטסאפ ----------
  const HEB_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  /** "מאמנת לדוגמה | Dana Example" → "Dana". אפשר לתקן בחלון לפני השליחה. */
  function firstName(full) {
    const parts = String(full || '').split(/[|｜•·–—\-\/]+/).map((x) => x.trim()).filter(Boolean);
    const generic = /(מאמנ|מאמן|כושר|פילאטיס|סטודיו|fitness|coach|trainer|תזונה|אונליין)/i;
    const pick = parts.find((x) => !generic.test(x)) || parts[0] || '';
    const word = pick.replace(/[^\p{L}\p{M}\s'"׳״-]/gu, ' ').trim().split(/\s+/)[0] || '';
    return word;
  }
  /** שעת הפגישה (ms) → יום בשבוע, DD.MM, HH:mm – בשעון ישראל */
  function zoomParts(ms) {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    const p = {}; f.formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
    const dayIdx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    return { day: HEB_DAYS[dayIdx], date: `${p.day}.${p.month}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
  }
  function zoomConfirmText(name, ms) {
    const z = zoomParts(ms);
    return String(CFG.zoomConfirmTemplate || '').replace('{name}', name).replace('{day}', z.day).replace('{date}', z.date).replace('{time}', z.time);
  }
  function zoomConfirmButton(lead) {
    const ok = !!waNumber(lead.phone);
    return `<button class="btn green" data-act="wa-confirm" ${ok ? '' : 'disabled title="לליד אין מספר טלפון"'}>💬 שליחת אישור בווטסאפ</button>${ok ? '' : '<div class="muted small">לליד אין מספר טלפון בגיליון - אי אפשר לשלוח בווטסאפ</div>'}`;
  }
  function openZoomConfirm(lead) {
    const ze = lead.zoomEvent;
    const n = waNumber(lead.phone);
    if (!ze || !n) return;
    const sh = openSheet(`
      <div class="row"><b class="grow">אישור זום בווטסאפ - ${esc(lead.name)}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="wc-name">שם הליד בהודעה</label><input id="wc-name" value="${esc(firstName(lead.name))}"></div>
      <div class="wa-preview" id="wc-prev"></div>
      <a class="btn green" id="wc-send" target="_blank" rel="noopener">💬 פתיחה בווטסאפ</a>`);
    const inp = sh.el.querySelector('#wc-name'), prev = sh.el.querySelector('#wc-prev'), send = sh.el.querySelector('#wc-send');
    const draw = () => {
      const text = zoomConfirmText(inp.value.trim(), ze.start);
      prev.textContent = text;
      send.href = `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
    };
    inp.oninput = draw; draw();
    send.addEventListener('click', () => setTimeout(sh.close, 300));
  }

  // ביטול פגישה מהאפליקציה: מיידי במסך, המחיקה ביומן (וההודעה למוזמנים) ברקע
  function cancelZoom(lead) {
    const ze = lead.zoomEvent;
    if (!ze || !confirm(`לבטל את הזום של ${lead.name} ב-${fmtTs(ze.start)}?\nהפגישה תימחק מהיומן ויישלח ביטול למוזמנים.`)) return;
    const before = lead;
    const final = FINAL.includes(sk(lead));
    const local = Object.assign({}, lead, { zoomDate: '', zoomEvent: null, updatedAt: Date.now() },
      final ? {} : { status: 'פגישה בוטלה', statusKey: 'פגישה בוטלה' });
    setLead(local); showLead(local);
    toast('הפגישה בוטלה ✓ (נמחקת מהיומן ברקע)');
    api('cancelZoom', { row: lead.row, id: lead.id, eventId: ze.id }).then((d) => {
      if (d.lead) { setLead(d.lead); showLead(d.lead); }
      markDerivedStale();
    }).catch((e) => {
      setLead(before); showLead(before);
      if (e.code !== 'AUTH') toast('הביטול לא בוצע, הפגישה נשארה: ' + e.message, true);
    });
  }

  function openBookingHelper(lead, opts) {
    opts = opts || {};
    const items = [['שם', lead.name], ['מייל', lead.email], ['טלפון', lead.phone]].filter((x) => String(x[1] || '').trim());
    const embed = state.bookingEmbedUrl;
    const wrap = document.createElement('div');
    wrap.className = 'booking-overlay';
    wrap.innerHTML = `
      <div class="booking-top">
        <div class="row"><b class="grow">${opts.reschedule ? 'שינוי מועד' : 'קביעת זום'} - ${esc(lead.name)}</b><button class="btn small" data-close>סגור ✕</button></div>
        ${opts.reschedule ? '<div class="small booking-hint">🔁 בחרי מועד חדש. <b>הפגישה הישנה תימחק רק אחרי שהחדשה תיקבע</b> - אם לא תקבעי, שום דבר לא משתנה.</div>' : ''}
        <div class="small booking-hint">מלאי בדף את <b>פרטי הליד</b> (לא את שלך):</div>
        ${!String(lead.email || '').trim() || String(lead.email).trim() === '-' ? '<div class="notice small no-email">📧 לליד אין מייל - שאלי אותו ומלאי אותו בדף</div>' : ''}
        <div class="booking-copy">${items.map(([k, v], i) => `<button class="chip" data-copy="${i}" title="העתקה">${k}: <span class="ltr-text">${esc(v)}</span> ⧉</button>`).join('')}</div>
      </div>
      <div class="notice small booking-slow" hidden>הדף של גוגל לא נטען? <a href="${esc(state.bookingUrl)}" target="_blank" rel="noopener" data-ext>פתחי אותו בדפדפן</a> או סגרי ונסי שוב.</div>
      ${embed ? `<iframe class="booking-frame" src="${esc(embed)}" title="פגישת אפיון"></iframe>` : '<div class="empty">חסרה כתובת להטמעה</div>'}
      <div class="booking-foot small"><a href="${esc(state.bookingUrl)}" target="_blank" rel="noopener" data-ext>הדף לא נטען? פתחי בדפדפן</a></div>`;
    document.body.appendChild(wrap);
    document.body.classList.add('no-scroll');
    // "קביעה ממתינה": אם בעשר הדקות הקרובות תיקבע פגישה בלי פרטים של ליד – היא תשויך לליד הזה
    if (lead.row) api('pendingBooking', { row: lead.row, id: lead.id, reschedule: !!opts.reschedule }).catch(() => {});
    wrap.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copyText(String(items[Number(b.dataset.copy)][1]), b); });
    const close = () => {
      wrap.remove(); document.body.classList.remove('no-scroll');
      watchBooking(lead);
    };
    wrap.querySelector('[data-close]').onclick = close;
    wrap.querySelectorAll('[data-ext]').forEach((a) => a.addEventListener('click', () => { pendingBooking = { lead, at: Date.now() }; }));
    // דף ההזמנה של גוגל לא נטען תוך 8 שניות (קורה באייפון בתוך אפליקציה) – הודעה ברורה במקום מסך ריק (23/11/2026)
    const frame = wrap.querySelector('.booking-frame');
    let loaded = false;
    if (frame) frame.addEventListener('load', () => { loaded = true; });
    setTimeout(() => { if (!loaded && wrap.isConnected) { const n = wrap.querySelector('.booking-slow'); if (n) n.hidden = false; } }, 8000);
  }

  // ---------- אחרי קביעת זום: בדיקה אוטומטית אם הליד עודכן ----------
  let pendingBooking = null;   // נפתח דף ההזמנה מחוץ לאפליקציה – נבדוק כשחוזרים
  let bookingWatch = null;
  function watchBooking(lead) {
    if (bookingWatch) clearTimeout(bookingWatch.t);
    const before = (state.leads || []).find((l) => l.id === lead.id) || lead;
    const tries = [2000, 6000, 12000, 20000, 35000];   // ההזמנה מתעדכנת בגיליון תוך ~10 שניות
    let i = 0;
    toast('בודקת אם הזום נקבע…');
    const tick = () => {
      api('getLead', { row: before.row, id: before.id }).then((d) => {
        const l = d.lead;
        if (l && (l.zoomDate !== before.zoomDate || l.status !== before.status)) {
          setLead(l); showLead(l); markDerivedStale();
          if (l.zoomEvent && l.zoomEvent.start > Date.now()) {
            const sh = openSheet(`
              <div class="row"><b class="grow">✅ זום נקבע - ${esc(l.name)}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
              <div>${esc(fmtTs(l.zoomEvent.start))}</div>
              ${zoomConfirmButton(l)}`);
            const b = sh.el.querySelector('[data-act="wa-confirm"]');
            if (b) b.onclick = () => { sh.close(); openZoomConfirm(l); };
          } else {
            toast(l.zoomDate ? `✅ זום נקבע ל-${fmtIso(l.zoomDate)}` : 'הליד עודכן');
          }
          bookingWatch = null;
          return;
        }
        if (++i < tries.length) bookingWatch = { t: setTimeout(tick, tries[i] - tries[i - 1]) };
        else { bookingWatch = null; toast('הזום עוד לא הופיע. אם קבעת - הוא יתעדכן בעוד רגע (או ב"זומים לשיוך").'); }
      }).catch(() => { bookingWatch = null; });
    };
    bookingWatch = { t: setTimeout(tick, tries[0]) };
  }

  // ---------- טעינה ברקע של כל המסכים ----------
  let derivedTimer = null;
  /** אחרי שינוי: הנתונים של "בית"/"החודש שלי" מתרעננים ברקע (לא מיד, כדי לא להעמיס) */
  function markDerivedStale() {
    clearTimeout(derivedTimer);
    derivedTimer = setTimeout(() => prefetchAll(true), 4000);
  }

  function monthKeyNow(delta) {
    const n = new Date(); const d = new Date(n.getFullYear(), n.getMonth() + (delta || 0), 1);
    return d.getFullYear() + '-' + p2(d.getMonth() + 1);
  }

  function prefetchOne(name, action, params) {
    return api(action, params || {}).then((d) => { store.set(name, d); }).catch(() => {});
  }

  /** טוען ברקע את הנתונים של כל המסכים, כדי שכל מעבר בין לשוניות יוצג מיד מהזיכרון. */
  function prefetchAll(onlyDerived) {
    if (isTrainer()) return prefetchOne('trainer', 'trainer');
    const jobs = [];
    if (!onlyDerived) {
      jobs.push(refreshLeads(false).catch(() => {}));
      jobs.push(prefetchOne('ghosting', 'listGhosting'));
      jobs.push(prefetchOne('zooms', 'zoomAlerts'));
    }
    if (isAdmin()) jobs.push(prefetchOne('home', 'home'));
    if (isAdmin() && !state.viewAs) { jobs.push(prefetchOne('coaches', 'coaches')); jobs.push(prefetchOne('finance', 'finance')); jobs.push(prefetchOne('trainer', 'trainer')); }
    jobs.push(prefetchOne('month:' + monthKeyNow(0), 'month', { month: monthKeyNow(0) }));
    if (!onlyDerived) jobs.push(prefetchOne('month:' + monthKeyNow(-1), 'month', { month: monthKeyNow(-1) }));
    return Promise.all(jobs);
  }

  // חלון קטן לניסיון שיחה (משמש גם ברשימה)
  function openCallDialog(lead, n) {
    const d = new Date(), p = (x) => String(x).padStart(2, '0');
    const now = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    const cur = callText(lead, n);
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    wrap.innerHTML = `
      <div class="sheet" role="dialog" aria-modal="true" aria-label="ניסיון שיחה ${n}">
        <div class="row"><b class="grow">ניסיון שיחה ${n} · ${esc(lead.name)}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
        ${cur ? `<div class="notice small">כבר רשום: "${esc(cur)}" - שמירה תחליף אותו.</div>` : ''}
        <div class="field"><label for="dlg-when">תאריך ושעה</label><input id="dlg-when" type="datetime-local" value="${now}"></div>
        ${n === 1 ? `<div class="field"><label for="dlg-res">תוצאת שיחה</label><input id="dlg-res" value="${esc(lead.callResult)}" placeholder="למשל: לא זמינה / נקבעה פגישה"></div>` : ''}
        <div class="row">
          <button class="btn grow" data-save>שמירה</button>
          ${cur ? '<button class="btn danger" data-clear>ביטול הניסיון</button>' : ''}
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-x]')) close(); });
    wrap.querySelector('[data-save]').onclick = async (e) => {
      const when = wrap.querySelector('#dlg-when').value;
      if (!when) return toast('צריך לבחור תאריך ושעה', true);
      const res = wrap.querySelector('#dlg-res');
      e.currentTarget.disabled = true;
      close();
      rowSave(lead, 'markAttempt', { kind: 'call', attempt: n, when, result: res ? res.value : undefined, overwrite: !!cur }).catch(() => {});
    };
    const clr = wrap.querySelector('[data-clear]');
    if (clr) clr.onclick = () => {
      if (!confirm(`לבטל את ניסיון ${n}?`)) return;
      close();
      rowSave(lead, 'markAttempt', { kind: 'call', attempt: n, clear: true }, 'בוטל ✓').catch(() => {});
    };
  }

  // ---------- מסך: לא טופלו ----------
  async function viewUntreated() {
    if (!state.leads && !store.get('leads')) loading('לא טופלו');
    try { await ensureLeads(); } catch (e) { return errorView('לא טופלו', e); }
    renderUntreated();
    revalidateLeads(renderUntreated);
  }

  let untreatedQ = '';
  function renderUntreated() {
    const all = state.leads.filter((l) => l.untreated).sort(sortNewest);   // מהחדש לישן (21/12/2026)
    const listHtml = () => {
      const list = all.filter((l) => matchSearch(l, untreatedQ));
      return leadCardsHtml(list, { idle: true, empty: untreatedQ ? 'לא נמצא ליד כזה ברשימה' : 'אין לידים שמחכים - כל הכבוד! 🎉' });
    };
    shell(isAdmin() ? 'לידים שלא טופלו' : 'לא טופלו', `
      <input class="search list-search" type="search" placeholder="חיפוש לפי שם, טלפון או מייל" value="${esc(untreatedQ)}" id="uq" autocomplete="off">
      <div class="notice info">לידים פעילים בלי שום עדכון יומיים ומעלה. הוותיקים ראשונים.</div>
      ${!state.meta.hasUpdatedCol ? '<div class="notice">עמודת "עודכן לאחרונה" עוד לא קיימת בגיליון, אז החישוב לפי תאריכי כניסה/שיחות בלבד.</div>' : ''}
      <div id="u-list">${listHtml()}</div>`);
    bindTableRows();
    const q = document.getElementById('uq');
    q.oninput = () => { untreatedQ = q.value.trim(); document.getElementById('u-list').innerHTML = listHtml(); bindTableRows(); };
  }

  // ---------- מסך: כרטיס ליד ----------
  async function viewLead(id) {
    if (!state.leads && !store.get('leads')) loading('כרטיס ליד');
    try { await ensureLeads(); } catch (e) { return errorView('כרטיס ליד', e); }
    if (aliasOf[id]) { history.replaceState(null, '', '#/lead/' + aliasOf[id]); id = aliasOf[id]; }
    let lead = findLead(id);
    if (!lead) {
      loading('כרטיס ליד');
      try { await ensureLeads(true); } catch (e) { return errorView('כרטיס ליד', e); }
      lead = state.leads.find((l) => l.id === id);
    }
    if (!lead) return shell('כרטיס ליד', '<div class="empty">הליד לא נמצא. אולי הפרטים שלו שונו בגיליון.</div>', { back: true });
    renderLead(lead);
    revalidateLeads(() => {
      const fresh = findLead(id);
      if (fresh && !cardBusy()) renderLead(fresh);
    });
  }

  let cardDirty = () => false;
  function cardBusy() {
    const panel = document.getElementById('callPanel');
    return cardDirty() || (panel && !panel.hidden) || isEditing();
  }
  function onLeadCard(id) { return location.hash === '#/lead/' + id; }

  function infoRow(label, val, ltr) {
    if (!val) return '';
    return `<dt>${esc(label)}</dt><dd>${ltr ? `<span class="ltr">${esc(val)}</span>` : esc(val)}</dd>`;
  }

  let lastCardKey = '';
  function renderLead(lead) {
    // אותו ליד בדיוק כבר מוצג – לא מציירים מחדש (בלי קפיצה ובלי לאבד מה שפתוח)
    const key = location.hash + '|' + JSON.stringify(lead);
    if (key === lastCardKey && lastShellHash === location.hash && $app.querySelector('#form')) return;
    lastCardKey = key;
    const m = state.meta;
    const tel = telHref(lead.phone), wa = waHref(lead);
    const opt = (list, cur) => ['<option value=""></option>'].concat((cur && !list.includes(cur) ? [cur] : []).concat(list)
      .map((x) => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`)).join('');
    const statusList = m.statuses.includes(sk(lead)) || !sk(lead) ? m.statuses : [lead.status].concat(m.statuses);

    shell(lead.name || 'כרטיס ליד', `
      <div class="lead-layout">
        <div>
          <div class="card">
            <div class="lead-head">
              <div class="grow">
                <h2>${esc(lead.name || '(ללא שם)')}</h2>
                <div class="muted small" style="margin-top:4px">נכנס ${esc(fmtIso(lead.entry) || lead.entryRaw)}${lead.updatedAt ? ' · עודכן ' + esc(fmtTs(lead.updatedAt)) : ''}</div>
              </div>
              ${statusPill(lead.status, sk(lead))}
            </div>
            <div class="quick">
              <a class="btn" ${tel ? `href="${esc(tel)}"` : 'disabled'}>📞 חיוג</a>
              <a class="btn green" ${wa ? `href="${esc(wa)}" target="_blank" rel="noopener"` : 'disabled'}>💬 ווטסאפ</a>
              <button class="btn secondary" data-act="call">✔︎ ניסיון שיחה <span class="counter">${lead.calls}/3</span></button>
              <button class="btn secondary" data-act="wa" ${lead.was >= 3 ? 'disabled' : ''}>✔︎ נשלח WA <span class="counter">${lead.was}/3</span></button>
            </div>
            <div id="callPanel" class="call-panel" hidden>
              <div class="field">
                <label>מספר ניסיון</label>
                <div class="seg">${[1, 2, 3].map((n) => `<button type="button" class="chip" data-n="${n}">ניסיון ${n}</button>`).join('')}</div>
              </div>
              <div class="field"><label for="c-when">תאריך ושעה</label><input id="c-when" type="datetime-local"></div>
              <div class="field" id="c-result-wrap"><label for="c-result">תוצאת שיחה (נכתב ל"ניסיון 1 שיחה")</label><input id="c-result" placeholder="למשל: לא זמינה / נקבעה פגישה"></div>
              <div class="notice small" id="c-warn" hidden></div>
              <div class="row">
                <button class="btn grow" data-act="call-save">שמירת ניסיון</button>
                <button class="btn ghost" data-act="call-cancel">ביטול</button>
              </div>
            </div>
            ${lead.zoomEvent && lead.zoomEvent.start > Date.now()
              ? `<div class="zoom-box"><div class="small">🎥 זום ב-${esc(fmtTs(lead.zoomEvent.start))}</div>
                   ${zoomConfirmButton(lead)}
                   <div class="row"><button class="btn secondary grow" data-act="resched">🔁 שינוי מועד</button><button class="btn danger grow" data-act="cancel-zoom">✕ ביטול פגישה</button></div></div>`
              : (state.bookingUrl ? `<button class="btn secondary" style="width:100%;margin-top:10px" data-act="book">🎥 קביעת זום (פגישת אפיון)</button>` : '')}
          </div>

          <div class="section-title">עדכון</div>
          <div class="card form" id="form">
            <div class="field">
              <label>סטטוס</label>
              <div class="status-grid">${statusList.map((s) => `<button type="button" class="chip ${s === sk(lead) ? 'on' : ''}" data-status="${esc(s)}" style="${s === sk(lead) ? statusStyle(s) : ''}">${esc(s)}</button>`).join('')}</div>
            </div>
            <div class="field"><label for="f-callResult">תוצאת שיחה</label><input id="f-callResult" value="${esc(lead.callResult)}" placeholder="למשל: לא ענה / ביקש לחזור מחר"></div>
            <div class="field"><label for="f-shaiNotes">הערות של שי</label><textarea id="f-shaiNotes" class="short" placeholder="למשל: להתקשר ביום ראשון / ביקשה הודעה בווטסאפ">${esc(lead.shaiNotes)}</textarea></div>
            <div class="field"><label for="f-summary">עיקרי שיחה</label><textarea id="f-summary" placeholder="מה עלה בשיחה עם הליד">${esc(lead.summary)}</textarea></div>
            <div class="row">
              <div class="field grow"><label for="f-zoomDate">תאריך זום</label><input id="f-zoomDate" type="date" value="${esc(lead.zoomDate)}"></div>
              <div class="field grow"><label for="f-zoomResult">תוצאת זום</label><select id="f-zoomResult">${opt(m.zoomResults, lead.zoomResult)}</select></div>
            </div>
            <div class="field"><label for="f-notes">פירוט תוצאת זום / סכום</label><input id="f-notes" value="${esc(lead.notes)}" placeholder="למשל: כלכלי / 9500"></div>
            ${lead.zoomDateRaw && !lead.zoomDate ? `<div class="notice small">בגיליון כתוב בתאריך הזום: "${esc(lead.zoomDateRaw)}" - לא הצלחתי לפענח.</div>` : ''}
          </div>
          <div class="savebar">
            <button class="btn" data-act="save" disabled>שמירה</button>
          </div>
        </div>

        <div>
          ${state.realRole === 'admin' && !state.viewAs && !lead._pending ? '<button class="btn danger small" data-act="delete-lead" style="margin-top:14px">🗑 מחיקת ליד</button>' : ''}
          <div class="section-title">פרטים</div>
          <div class="card">
            <dl class="info">
              ${infoRow('טלפון', lead.phone, true)}
              ${infoRow('מייל', lead.email, true)}
              ${infoRow('מודעה', lead.ad)}
              ${infoRow('מקור הגעה', lead.source)}
              ${infoRow('גיל', lead.age)}
              ${infoRow('הסמכה', lead.cert)}
              ${infoRow('הקושי הגדול', lead.difficulty)}
              ${infoRow('מה ניסית', lead.improve)}
              ${infoRow('למה עכשיו', lead.change)}
              ${infoRow('אינסטגרם', lead.insta)}
            </dl>
          </div>
          <div class="section-title">היסטוריית פניות</div>
          <div class="card">
            <dl class="info">
              ${infoRow('ניסיון 1', [lead.call1Date, lead.call1Time].filter(Boolean).join(' · '))}
              ${infoRow('ניסיון 2', lead.call2)}
              ${infoRow('ניסיון 3', lead.call3)}
              ${infoRow('WA #1', lead.wa1)}
              ${infoRow('WA #2', lead.wa2)}
              ${infoRow('WA #3', lead.wa3)}
              ${infoRow('תגמול מגיע?', lead.reward)}
            </dl>
            ${!lead.calls && !lead.was ? '<div class="muted small">עוד אין פניות</div>' : ''}
          </div>
        </div>
      </div>`, { back: true });

    const bookBtn = $app.querySelector('[data-act="book"]');
    if (bookBtn) bookBtn.onclick = () => openBookingHelper(lead);
    const reBtn = $app.querySelector('[data-act="resched"]');
    if (reBtn) reBtn.onclick = () => openBookingHelper(lead, { reschedule: true });
    const cxBtn = $app.querySelector('[data-act="cancel-zoom"]');
    if (cxBtn) cxBtn.onclick = () => cancelZoom(lead);
    const wcBtn = $app.querySelector('[data-act="wa-confirm"]');
    if (wcBtn) wcBtn.onclick = () => openZoomConfirm(lead);
    const delBtn = $app.querySelector('[data-act="delete-lead"]');
    if (delBtn) delBtn.onclick = () => deleteLead(lead);

    // --- טופס ---
    let status = lead.status;
    const saveBtn = $app.querySelector('[data-act="save"]');
    const ids = ['callResult', 'shaiNotes', 'summary', 'notes', 'zoomDate', 'zoomResult'];
    const collect = () => {
      const f = {};
      if (status !== lead.status) f.status = status;
      ids.forEach((k) => {
        const v = document.getElementById('f-' + k).value.trim();
        if (v !== String(lead[k] || '').trim()) f[k] = v;
      });
      return f;
    };
    const dirty = () => { saveBtn.disabled = !Object.keys(collect()).length; };
    cardDirty = () => Object.keys(collect()).length > 0;
    // אחרי שמירה ברקע: מציירים מחדש רק אם עדיין בכרטיס הזה ולא באמצע עריכה
    const redraw = (l) => { if (onLeadCard(l.id) && !cardBusy()) renderLead(l); };
    ids.forEach((k) => { document.getElementById('f-' + k).addEventListener('input', dirty); });
    $app.querySelectorAll('[data-status]').forEach((b) => {
      b.onclick = () => {
        status = b.dataset.status === status ? lead.status : b.dataset.status;
        $app.querySelectorAll('[data-status]').forEach((x) => {
          x.classList.toggle('on', x.dataset.status === status);
          x.setAttribute('style', x.dataset.status === status ? statusStyle(status) : '');
        });
        dirty();
      };
    });

    saveBtn.onclick = async () => {
      const fields = collect();
      if (!Object.keys(fields).length) return;
      if (fields.status === 'Ghosting' && !confirm('לסמן Ghosting? הליד יועתק גם ללשונית הגוסטינג.')) return;
      const save = (why) => {
        cardDirty = () => false;
        optimistic(lead, 'updateLead', Object.assign({ fields }, why), {
          onChange: (l, w) => { if (w === 'local') renderLead(l); else redraw(l); },
          onOk: () => { afterClosed(lead, { fields }); },
        });
      };
      if (fields.status === IRR && sk(lead) !== IRR) return askIrr(lead, save);
      save();
    };

    const guardDirty = () => !Object.keys(collect()).length || confirm('יש שינויים שלא נשמרו בטופס. להמשיך בלי לשמור אותם?');

    // --- ניסיון שיחה: בחירת מספר ניסיון + תאריך ושעה ---
    const panel = document.getElementById('callPanel');
    const slots = { 1: [lead.call1Date, lead.call1Time].filter(Boolean).join(' '), 2: lead.call2, 3: lead.call3 };
    let attempt = 1;
    const pickAttempt = (n) => {
      attempt = n;
      panel.querySelectorAll('[data-n]').forEach((x) => x.classList.toggle('on', Number(x.dataset.n) === n));
      document.getElementById('c-result-wrap').hidden = n !== 1;
      const warn = document.getElementById('c-warn');
      warn.hidden = !slots[n];
      warn.textContent = slots[n] ? `בניסיון ${n} כבר כתוב "${slots[n]}" - שמירה תחליף אותו.` : '';
    };
    panel.querySelectorAll('[data-n]').forEach((b) => { b.onclick = () => pickAttempt(Number(b.dataset.n)); });
    $app.querySelector('[data-act="call"]').onclick = () => {
      if (!panel.hidden) { panel.hidden = true; return; }
      const d = new Date(), p = (x) => String(x).padStart(2, '0');
      document.getElementById('c-when').value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
      document.getElementById('c-result').value = lead.callResult || '';
      const next = [1, 2, 3].find((n) => !slots[n]) || 3;
      pickAttempt(next);
      panel.hidden = false;
    };
    $app.querySelector('[data-act="call-cancel"]').onclick = () => { panel.hidden = true; };
    $app.querySelector('[data-act="call-save"]').onclick = async (ev) => {
      const b = ev.currentTarget;
      const when = document.getElementById('c-when').value;
      if (!when) return toast('צריך לבחור תאריך ושעה', true);
      if (!guardDirty()) return;
      panel.hidden = true; cardDirty = () => false;
      const n = attempt;
      optimistic(lead, 'markAttempt', {
        kind: 'call', attempt: n, when,
        result: n === 1 ? document.getElementById('c-result').value : undefined,
        overwrite: !!slots[n],
      }, {
        onChange: (l, why) => { if (why === 'local') renderLead(l); else redraw(l); },
        onOk: () => toast(`נשמר ניסיון ${n} ✓`),
      });
      void b;
    };

    // --- WA: העמודה הפנויה הבאה בתאריך היום ---
    const waBtn = $app.querySelector('[data-act="wa"]');
    waBtn.onclick = async () => {
      if (!guardDirty()) return;
      cardDirty = () => false;
      optimistic(lead, 'markAttempt', { kind: 'wa' }, {
        onChange: (l, why) => { if (why === 'local') renderLead(l); else redraw(l); },
        onOk: () => toast('סומן WA ✓'),
      });
    };
  }

  function replaceLead(oldId, lead) {
    if (!state.leads) return;
    const i = state.leads.findIndex((l) => l.id === oldId);
    if (lead && i >= 0) state.leads[i] = lead;
    else state.leads = null;
    if (lead && oldId !== lead.id) history.replaceState(null, '', '#/lead/' + lead.id);
  }

  // ---------- מסך: גוסטינג ----------
  function viewGhosting() {
    return swr('ghosting', 'listGhosting', {}, 'גוסטינג', renderGhosting);
  }

  let ghostQ = '';
  /** חיפוש בגוסטינג: שם / טלפון / מייל (לפי הכותרות בלשונית) */
  function ghostMatch(d, r, q) {
    if (!q) return true;
    const col = (name) => d.headers.findIndex((h) => String(h).includes(name));
    const ql = q.toLowerCase(), digits = q.replace(/\D/g, '');
    const iN = col('שם'), iP = col('טלפון'), iE = col('מייל');
    const txt = [iN, iE].filter((i) => i >= 0).map((i) => String(r[i] || '').toLowerCase());
    if (txt.some((x) => x.includes(ql))) return true;
    return digits.length >= 3 && iP >= 0 && String(r[iP] || '').replace(/\D/g, '').includes(digits);
  }
  function renderGhosting(d) {
    shell('גוסטינג', `
      <input class="search list-search" type="search" placeholder="חיפוש לפי שם, טלפון או מייל" value="${esc(ghostQ)}" id="gq" autocomplete="off">
      <div id="g-list">${ghostListHtml(d)}</div>`);
    const q = document.getElementById('gq');
    q.oninput = () => { ghostQ = q.value.trim(); document.getElementById('g-list').innerHTML = ghostListHtml(d); };
  }
  function ghostListHtml(d) {
    const states = d.states || [];
    const all = d.rows.map((r, i) => ({ r, st: states[i] || '' })).reverse().filter((x) => ghostMatch(d, x.r, ghostQ));
    const active = all.filter((x) => !x.st), left = all.filter((x) => x.st);
    const table = (list, withState) => `<div class="ghost-table${withState ? ' ghost-left' : ''}"><table>
        <thead><tr>${withState ? '<th>מצב</th>' : ''}${d.headers.map((h) => `<th>${esc(h || '—')}</th>`).join('')}</tr></thead>
        <tbody>${list.map(({ r, st }) => `<tr>${withState ? `<td>${esc(st)}</td>` : ''}${r.map((c, i) => `<td>${/טלפון/.test(d.headers[i]) ? `<a class="ltr" href="${esc(telHref(c))}">${esc(c)}</a>` : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>`;
    return `
      <div class="muted small">${active.length} לידים ב-Ghosting${ghostQ ? ' שמתאימים לחיפוש' : ' · החדשים למעלה'}</div>
      ${active.length ? table(active, false) : `<div class="empty">${ghostQ ? 'לא נמצא ליד כזה' : 'אין כרגע לידים ב-Ghosting'}</div>`}
      ${left.length ? `<h3 class="ghost-sec">יצאו מ-Ghosting (${left.length})</h3>
      <div class="muted small">נשארים בלשונית לתיעוד - לא נמחקים</div>${table(left, true)}` : ''}`;
  }

  // ---------- מסך: החודש שלי ----------
  function monthLabel(key) {
    const [y, m] = key.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
  }
  function shiftMonth(key, delta) {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  async function viewMonth() {
    const title = isAdmin() ? 'שכר שי' : 'השכר שלי';
    if (!state.month) { const n = new Date(); state.month = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0'); }
    // מיד: חישוב מקומי מהלידים שבזיכרון (כולל שינויים שעוד נשמרים). השרת מאשר ברקע, ואם יש פער – השרת קובע.
    if (!state.leads) { const c = store.get('leads'); if (c) applyLeadsData(c); }
    const seq = navSeq, month = state.month, key = 'month:' + month;
    const local = state.leads ? monthLocal(state.leads, month) : null;
    if (local) renderMonth(title, local); else if (store.get(key)) renderMonth(title, store.get(key)); else loading(title);
    try {
      const fresh = await api('month', { month });
      store.set(key, fresh);
      if (fresh.pay) store.set('pay', fresh.pay);
      if (seq !== navSeq || isEditing()) return;
      // אם בינתיים השתנה ליד מקומית (עוד לא בשרת) – החישוב המקומי עדיפ; אחרת – השרת
      if (state.leads && state.leads.some((l) => isPending(l.id))) renderMonth(title, monthLocal(state.leads, month) || fresh);
      else renderMonth(title, fresh);
    } catch (e) { if (seq === navSeq && e.code !== 'AUTH' && !local) errorView(title, e); }
  }

  // ---------- שכר שי: אותו חישוב כמו בשרת (Salary.gs → actionMonth_) ----------
  // הסכומים והמדרגות מגיעים מהשרת אחרי התחברות (01/01/2027) ונשמרים עם נתוני החשבון. עד שהגיעו – אין חישוב מקומי, מחכים לשרת.
  const SAL_COUNTED = ['נסגר', 'לא נסגר', 'ממתין'], SAL_NOSHOW = 'לא הגיע';
  const salPay = () => store.get('pay');
  const salTierNo = (p, n) => p.tiers.filter((t) => n >= t[0]).length;
  const salTier = (p, n) => p.tiers[Math.max(0, salTierNo(p, n) - 1)][1];
  const salTiersText = (p) => p.tiers.map((t, i) => { const nx = p.tiers[i + 1]; return (nx ? `פגישות ${t[0]} עד ${nx[0] - 1}` : `מ-${t[0]} ומעלה`) + `: ${t[1]} ₪`; }).join(' · ');
  function salFromS(s) {
    const t = String(s || '').trim();
    if (!t) return { kind: 'empty', amount: null };
    if (/^לא/.test(t)) return { kind: 'no', amount: 0 };
    const m = t.match(/(\d+)/); return { kind: 'yes', amount: m ? Number(m[1]) : null };
  }
  // ---------- בונוס המרה (01/01/2027): אותו חישוב כמו בשרת (Conv.gs). חודש שננעל – תמיד מהשרת ----------
  const CONV_LOCK_HOUR = 12;   // 1 לחודש שאחריו, כמו בשרת
  const convLockAt = (month) => { const p = month.split('-').map(Number); return new Date(p[0], p[1], 1, CONV_LOCK_HOUR, 0, 0); };
  function convLocal(leads, month, pay, cached) {
    const p = pay.conv;
    if (!p || month < p.from || month > monthKeyNow(0)) return null;
    if ((cached.conv && cached.conv.locked) || Date.now() >= convLockAt(month).getTime()) return cached.conv || null;
    const list = leads.filter((l) => !l._pending && sk(l) !== IRR);
    const relevant = list.filter((l) => l.entry && String(l.entry).slice(0, 7) === month).length;
    const held = list.filter((l) => l.zoomDate && String(l.zoomDate).slice(0, 7) === month && SAL_COUNTED.includes(String(l.zoomResult || '').trim())).length;
    const tier = p.tiers.filter((t) => relevant > 0 && held * 100 >= t[0] * relevant).length, next = p.tiers[tier];
    return { month, held, relevant, pct: relevant ? held / relevant * 100 : null, tier, amount: tier ? p.tiers[tier - 1][1] : 0,
      next: next ? { pct: next[0], amount: next[1], zooms: relevant ? Math.ceil(next[0] * relevant / 100 - 1e-9) - held : null } : null, locked: false };
  }
  /** עם ספרה אחרי הנקודה, תמיד כלפי מטה: 39.96% לא יוצג כ-40% */
  const convPct = (c) => (c.pct == null ? '—' : (Math.floor(c.held * 1000 / c.relevant) / 10) + '%');
  function convCardHtml(d) {
    const c = d.conv, p = d.pay && d.pay.conv;
    if (!c) return '';
    const late = c.locked ? 0 : (d.pending || []).filter((x) => x.date && x.date <= isoToday()).length;
    const at = convLockAt(c.month), lockTxt = `${at.getDate()} ב${at.toLocaleDateString('he-IL', { month: 'long' })} ב-${CONV_LOCK_HOUR}:00`;
    const rng = p ? p.tiers.map((t, i) => (p.tiers[i + 1] ? `${t[0]}% עד ${(p.tiers[i + 1][0] - 0.1).toFixed(1)}%` : `${t[0]}% ומעלה`) + `: ${ils(t[1])}`).join(' · ') : '';
    return `<div class="section-title">בונוס המרה ${c.locked ? '' : '<span class="pill warn">משוער</span>'}</div>
      <div class="card" id="conv-bonus">
        <div class="row" style="align-items:center"><div class="grow"><b class="conv-v">${convPct(c)}</b> <span class="muted small">${c.held} זומים שהתקיימו בחודש ÷ ${c.relevant} לידים רלוונטיים שנכנסו בו</span></div><b>${ils(c.amount)}</b></div>
        <div class="small" style="margin-top:6px">${c.tier ? `מדרגה ${c.tier}` : 'עוד לא במדרגת בונוס'}${c.locked ? ` · 🔒 ננעל ב-${esc(c.lockedAt || '')}` : ` · ננעל ב-${lockTxt}`}</div>
        ${!c.locked && c.next ? `<div class="small" style="margin-top:6px"><b>${c.next.zooms == null ? `המדרגה הבאה: ${c.next.pct}%` : c.next.zooms === 1 ? 'חסר עוד זום אחד' : `חסרים עוד ${c.next.zooms} זומים`}</b>${c.next.zooms == null ? '' : ` ל-${c.next.pct}%`} (${ils(c.next.amount)})${c.next.zooms == null ? '' : '<span class="muted"> - לפי מספר הלידים עכשיו. כל ליד רלוונטי חדש משנה את האחוז.</span>'}</div>` : ''}
        ${late ? `<div class="notice small" style="margin-top:8px">${late === 1 ? 'זום אחד שכבר עבר עוד בלי תוצאה' : `${late} זומים שכבר עברו עוד בלי תוצאה`}. אפשר למלא עד ${lockTxt}, ואחרי זה לא נספר בבונוס.</div>` : ''}
        ${rng ? `<div class="muted small" style="margin-top:8px">${rng}</div>` : ''}
      </div>`;
  }
  /** ליאל בלבד: הלא רלוונטיים שנכנסו בחודש, עם מי / מתי / למה, והחזרה לרלוונטי */
  function irrListLocal(leads, month, cached) {
    const info = {}; (cached.irrelevant || []).forEach((x) => { info[x.id] = x; });
    return leads.filter((l) => !l._pending && l.entry && String(l.entry).slice(0, 7) === month && sk(l) === IRR)
      .map((l) => Object.assign({ at: '', who: '', reason: '', note: '', prev: '', src: '', fresh: !info[l.id] }, info[l.id], { id: l.id, name: l.name, entry: l.entry }))
      .sort((a, b) => (a.entry < b.entry ? 1 : -1));
  }
  function irrListHtml(d) {
    const list = d.irrelevant;
    if (!canBonus() || !list || !list.length) return '';
    return `<details class="fold" id="irr-list" ${irrOpen ? 'open' : ''}><summary class="section-title">לא רלוונטיים שנכנסו בחודש (${list.length})</summary>
      <div class="mlist">${list.map((x) => `<div class="card mrow"><div class="grow">
        <a href="#/lead/${esc(x.id)}"><b>${esc(x.name || 'בלי שם')}</b></a> <span class="muted small">נכנס ${esc(fmtIso(x.entry))}</span>
        <div class="small">${x.reason ? esc(x.reason) + (x.note ? ': ' + esc(x.note) : '') : x.fresh ? '<span class="muted">מתעדכן…</span>' : '<span class="pill warn">בלי סיבה</span>'}</div>
        ${x.who || x.at ? `<div class="muted small">${[x.who && 'סימון: ' + esc(x.who), esc(x.at), x.src && !/^באפליקציה$/.test(x.src) ? esc(x.src) : ''].filter(Boolean).join(' · ')}</div>` : ''}
      </div><button class="btn small ghost" data-irr-back="${esc(x.id)}">החזר לרלוונטי</button></div>`).join('')}</div></details>`;
  }
  let irrOpen = false;
  function bindIrrList(d) {
    const det = document.getElementById('irr-list'); if (det) det.addEventListener('toggle', () => { irrOpen = det.open; });
    $app.querySelectorAll('[data-irr-back]').forEach((b) => { b.onclick = () => {
      const x = d.irrelevant.find((y) => y.id === b.dataset.irrBack), lead = findLead(b.dataset.irrBack);
      if (!x || !lead) return toast('הליד לא נמצא, כדאי לרענן', true);
      const opts = ((state.meta && state.meta.statuses) || []).filter((s) => s !== IRR && s !== 'Ghosting');
      const def = opts.includes(x.prev) ? x.prev : 'לא מעוניין';
      const sh = confirmSheet('החזרה לרלוונטי', `<div><b>${esc(x.name)}</b> ייספר שוב כליד רלוונטי.${d.conv && d.conv.locked ? ' הבונוס של החודש כבר ננעל ולא ישתנה.' : ''}</div>
        <div class="field"><label for="irr-st">הסטטוס החדש</label><select id="irr-st">${opts.map((s) => `<option ${s === def ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>`, 'להחזיר', () =>
        optimistic(lead, 'updateLead', { fields: { status: sh.el.querySelector('#irr-st').value } }, { onChange: () => { if (/^#\/month/.test(location.hash)) { const m = monthLocal(state.leads, state.month); if (m) renderMonth('שכר שי', m); } } }).catch(() => {}));
    }; });
  }

  function monthLocal(leads, month) {
    const pay = salPay();
    if (!pay || !pay.tiers) return null;
    const n = new Date();
    const prev = new Date(n.getFullYear(), n.getMonth() - 1, 1);
    const locked = month < prev.getFullYear() + '-' + String(prev.getMonth() + 1).padStart(2, '0');
    const zr = (l) => String(l.zoomResult || '').trim();
    const inMonth = leads.filter((l) => !l._pending && l.zoomDate && String(l.zoomDate).slice(0, 7) === month);
    let counted, noShow, pending;
    if (locked) {   // חודש נעול: לפי מה שרשום ב-S
      counted = inMonth.filter((l) => salFromS(l.reward).kind === 'yes')
        .sort((a, b) => (a.zoomDate !== b.zoomDate ? (a.zoomDate < b.zoomDate ? -1 : 1) : (salFromS(a.reward).amount || 0) - (salFromS(b.reward).amount || 0) || a.row - b.row))
        .map((l, i) => { const amt = salFromS(l.reward).amount || 0; return { lead: l, n: i + 1, tier: Math.max(1, pay.tiers.filter((t) => amt >= t[1]).length), amount: amt }; });
      noShow = inMonth.filter((l) => salFromS(l.reward).kind === 'no');
      pending = inMonth.filter((l) => salFromS(l.reward).kind === 'empty' && !(sk(l) === 'פגישה בוטלה' && !zr(l)));   // תצוגה בלבד
    } else {
      counted = inMonth.filter((l) => SAL_COUNTED.includes(zr(l)))
        .sort((a, b) => {
          if (a.zoomDate !== b.zoomDate) return a.zoomDate < b.zoomDate ? -1 : 1;
          const sa = salFromS(a.reward).amount || 999, sb = salFromS(b.reward).amount || 999;
          return sa !== sb ? sa - sb : a.row - b.row;
        })
        .map((l, i) => ({ lead: l, n: i + 1, tier: salTierNo(pay, i + 1), amount: salTier(pay, i + 1) }));
      noShow = inMonth.filter((l) => zr(l) === SAL_NOSHOW);
      pending = inMonth.filter((l) => !SAL_COUNTED.includes(zr(l)) && zr(l) !== SAL_NOSHOW && sk(l) !== 'פגישה בוטלה');   // בוטלה = לא ממתינה לתוצאה
    }
    const entered = leads.filter((l) => !l._pending && l.entry && String(l.entry).slice(0, 7) === month);
    const list = counted.map((m) => {
      const s = salFromS(m.lead.reward);
      return { n: m.n, row: m.lead.row, id: m.lead.id, name: m.lead.name, date: m.lead.zoomDate, tier: m.tier, amount: m.amount,
        sheetReward: m.lead.reward, mismatch: false && (s.amount == null || s.amount !== m.amount), zoomResult: m.lead.zoomResult };
    });
    const brief = (l) => ({ id: l.id, name: l.name, date: l.zoomDate, zoomResult: l.zoomResult, sheetReward: l.reward });
    const bonus = list.reduce((s, m) => s + m.amount, 0), count = list.length;
    const next = pay.tiers.find((t) => t[0] > Math.max(count, 1));
    const cached = store.get('month:' + month) || {};
    // השלמות (מהשרת – נשמרות עם החודש): רק בסה"כ, לא במדרגות
    const conv = convLocal(leads, month, pay, cached);
    const adjustments = cached.adjustments || [], adjustTotal = adjustments.reduce((s, a) => s + (Number(a.amount) || 0), 0);
    return {
      month, locked, lockedDiffs: cached.lockedDiffs || [], leadsCount: entered.length, pay, basePerLead: pay.lead, baseTotal: entered.length * pay.lead,
      meetings: list, noShow: noShow.map(brief), pending: pending.map(brief).sort((a, b) => (a.date < b.date ? -1 : 1)),
      bonusTotal: bonus, adjustments, adjustTotal, total: entered.length * pay.lead + bonus + adjustTotal + (conv ? conv.amount : 0),
      conv, irrelevant: irrListLocal(leads, month, cached),
      currentTier: salTierNo(pay, count),
      toNextTier: next ? next[0] - count : 0, nextTierAmount: next ? next[1] : null, local: true,
    };
  }

  function renderMonth(title, d) {
    const n = d.meetings.length;
    const to = n + d.toNextTier, from = d.pay && d.currentTier > 1 ? d.pay.tiers[d.currentTier - 1][0] - 1 : 0;
    const pct = d.toNextTier ? Math.round(((n - from) / (to - from)) * 100) : 100;

    shell(title, `
      <div class="month-nav">
        <button class="btn ghost small" data-m="-1" aria-label="חודש קודם">→</button>
        <h2>${esc(monthLabel(d.month))}</h2>
        <button class="btn ghost small" data-m="1" aria-label="חודש הבא">←</button>
      </div>
      <div class="tiles">
        <div class="card tile big"><div class="num">${ils(d.total)}</div><div class="lbl">סה"כ החודש${d.conv && !d.conv.locked && d.conv.amount ? ' (כולל בונוס המרה משוער)' : ''}</div></div>
        <div class="card tile"><div class="num">${d.leadsCount}</div><div class="lbl">לידים נכנסו × ${ils(d.basePerLead)} = ${ils(d.baseTotal)}</div></div>
        <div class="card tile"><div class="num">${d.meetings.length}</div><div class="lbl">פגישות שנספרות${d.pending.length ? ` · עוד ${d.pending.length} ממתינות לתוצאה` : ''}</div></div>
        <div class="card tile"><div class="num">${ils(d.bonusTotal)}</div><div class="lbl">בונוס פגישות</div></div>
        <div class="card tile"><div class="num">${d.currentTier || '—'}</div><div class="lbl">מדרגה נוכחית</div></div>
      </div>
      ${d.locked ? `<div class="notice" style="margin-top:10px">🔒 חודש נעול (כבר שולם). הסכומים כאן לפי מה שרשום בגיליון (עמודה S), ושינויים בתאריך/תוצאת זום לא משנים אותם.</div>
        ${d.lockedDiffs.length ? `<div class="notice">⚠️ שונו אחרי הנעילה - לפי הכלל היה יוצא אחרת (S לא שונה):<br>${d.lockedDiffs.map((x) => `${esc(x.name)} · ${esc(fmtIso(x.date))}: בגיליון "${esc(x.sheet || 'ריק')}", לפי הכלל "${esc(x.rule || 'ריק')}"`).join('<br>')}</div>` : ''}` : `
      <div class="card" style="margin-top:10px">
        ${d.toNextTier
          ? `<b>עוד ${d.toNextTier} ${d.toNextTier === 1 ? 'פגישה' : 'פגישות'}</b> למדרגה הבאה (${ils(d.nextTierAmount)} לפגישה)`
          : `<b>את במדרגה העליונה 🚀</b>${d.pay ? ` (${d.pay.tiers[d.pay.tiers.length - 1][1]} ₪ לפגישה)` : ''}`}
        <div class="progress"><div style="width:${pct}%"></div></div>
        <div class="muted small" style="margin-top:8px">${d.pay ? salTiersText(d.pay) + '<br>' : ''}פגישה נספרת כשיש תאריך זום ותוצאת זום (נסגר / לא נסגר / ממתין), בחודש של תאריך הזום</div>
      </div>`}

      ${convCardHtml(d)}
      ${irrListHtml(d)}
      <div class="section-title">פירוט פגישות</div>
      ${d.meetings.length ? `<div class="mlist">${d.meetings.map((m) => `
        <a class="card mrow" href="#/lead/${esc(m.id)}" style="text-decoration:none;color:inherit">
          <div class="n">${m.n}</div>
          <div class="grow">
            <div><b>${esc(m.name)}</b></div>
            <div class="muted small">${esc(fmtIso(m.date))} · מדרגה ${m.tier} · ${esc(m.zoomResult)}</div>
            ${m.mismatch ? `<div class="small" style="color:var(--warn)">בגיליון (S): ${m.sheetReward ? `"${esc(m.sheetReward)}"` : 'ריק'}</div>` : ''}
          </div>
          <div class="amt">${ils(m.amount)}</div>
        </a>`).join('')}</div>` : '<div class="empty">עוד אין זומים בחודש הזה</div>'}
      ${(d.adjustments || []).length ? `<div class="section-title">השלמות</div>
        <div class="mlist">${d.adjustments.map((a) => `<div class="card mrow"><div class="grow"><b>${esc(a.note || 'השלמה')}</b><div class="muted small">לא נספרת כפגישה ולא משנה מדרגות</div></div><div class="amt">${a.amount > 0 ? '+' : ''}${ils(a.amount)}</div>${a.id && canBonus() ? `<button class="icon-btn" data-bdel="${esc(a.id)}" aria-label="ביטול בונוס" title="ביטול הבונוס">✕</button>` : ''}</div>`).join('')}</div>` : ''}
      ${canBonus() && bonusMonthOk(d.month) ? '<button class="btn secondary" data-act="add-bonus" style="width:100%;margin-top:10px">➕ הוספת בונוס ידני</button>' : ''}
      ${d.pending.length ? `<div class="section-title">ממתינות לתוצאת זום - עוד לא נספרות (${d.pending.length})</div>
        <div class="mlist">${d.pending.map((x) => `<a class="card mrow" href="#/lead/${esc(x.id)}" style="text-decoration:none;color:inherit"><div class="grow"><b>${esc(x.name)}</b></div><span class="pill warn">${esc(fmtIso(x.date))}</span></a>`).join('')}</div>` : ''}
      ${d.noShow.length ? `<div class="section-title">לא הגיעו - בלי בונוס (${d.noShow.length})</div>
        <div class="card small">${d.noShow.map((x) => `${esc(x.name)} · ${esc(fmtIso(x.date))}`).join('<br>')}</div>` : ''}`);

    $app.querySelectorAll('[data-m]').forEach((b) => {
      b.onclick = () => { state.month = shiftMonth(state.month, Number(b.dataset.m)); viewMonth(); };
    });
    bindBonus('shai', d.month, monthLabel(d.month), () => viewMonth());
    bindIrrList(d);
  }

  // ---------- בונוס ידני (14/12/2026): רק ליאל (לא ב"כמו שי" / "כמו נדב"), לשי ולנדב, רק לחודש הנוכחי או הקודם ----------
  function canBonus() { return state.realRole === 'admin' && isAdmin() && !state.viewAs; }
  function bonusMonthOk(key) { return key === monthKeyNow(0) || key === monthKeyNow(-1); }
  function bindBonus(who, month, label, reload) {
    const name = who === 'nadav' ? 'נדב' : 'שי';
    const add = $app.querySelector('[data-act="add-bonus"]');
    if (add) add.onclick = () => {
      const sh = openSheet(`
        <div class="row"><b class="grow">בונוס ידני ל${name} - ${esc(label)}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
        <div class="field"><label for="bn-amt">כמה הבונוס? (₪)</label><input id="bn-amt" type="number" inputmode="numeric" min="1" step="1" style="width:120px"></div>
        <div class="field"><label for="bn-note">סיבת הבונוס</label><input id="bn-note" autocomplete="off" maxlength="200"></div>
        <div class="notice small" id="bn-warn" hidden></div>
        <div class="row" style="margin-top:10px"><button class="btn grow" data-ok>המשך</button><button class="btn ghost" data-x>ביטול</button></div>`);
      const q = (x) => sh.el.querySelector(x);
      setTimeout(() => q('#bn-amt').focus(), 50);
      q('[data-ok]').onclick = () => {
        const amount = Math.round(Number(q('#bn-amt').value)), note = q('#bn-note').value.trim();
        const bad = (m) => { const w = q('#bn-warn'); w.hidden = false; w.textContent = m; };
        if (!(amount >= 1)) return bad('כמה הבונוס?');
        if (!note) return bad('מה סיבת הבונוס?');
        sh.close();
        confirmSheet('אישור בונוס', `<div>בונוס <b>${ils(amount)}</b> ל${name} - ${esc(label)}</div><div class="muted small">${esc(note)}</div>`, 'להוסיף', () =>
          api('salaryBonus', { who, month, amount, note }).then(() => { toast('✓ הבונוס נוסף'); reload(); }).catch((e) => toast('לא נשמר: ' + e.message, true)));
      };
    };
    $app.querySelectorAll('[data-bdel]').forEach((b) => {
      b.onclick = () => confirmSheet('ביטול בונוס', `<div>לבטל את הבונוס הזה ל${name}? הוא יורד מהסה״כ של החודש.</div>`, 'לבטל', () =>
        api('salaryBonus', { who, undo: b.dataset.bdel }).then(() => { toast('✓ הבונוס בוטל'); reload(); }).catch((e) => toast('לא בוטל: ' + e.message, true)));
    });
  }

  // ---------- מסך: זומים לשיוך ----------
  function viewZooms() {
    ensureLeads().catch(() => {});
    return swr('zooms', 'zoomAlerts', {}, 'זומים לשיוך', renderZooms);
  }

  function renderZooms(d) {
    state.alertsCount = d.alerts.length;
    const leadsNow = state.leads || [];
    const alerts = d.alerts.slice().sort((a, b) => a.start - b.start);
    shell('זומים לשיוך', alerts.length ? `
      <div class="notice info">אירועי "פגישת אפיון" שלא שויכו אוטומטית לליד. בחרו ליד כדי למלא את תאריך הזום.</div>
      <div class="mlist">${alerts.map((a) => `
        <div class="card" data-key="${esc(a.key)}">
          <div class="row"><b class="grow">${esc(a.name || a.title)}</b><span class="pill">${esc(fmtTs(a.start))}</span></div>
          <div class="muted small" style="margin-top:4px">${esc(a.reason)}</div>
          ${(a.emails || []).length || (a.phones || []).length ? `<div class="small ltr" style="margin-top:4px">${esc([].concat(a.emails || [], a.phones || []).join(' · '))}</div>` : ''}
          <input class="search" style="margin-top:10px" placeholder="חפשו ליד לשיוך…" data-pick>
          <div class="picker"></div>
          <div class="row" style="margin-top:8px">
            ${a.leadId ? `<button class="btn small" data-assign="${esc(a.leadId)}">שייך ל${esc((leadsNow.find((l) => l.id === a.leadId) || {}).name || 'ליד שנמצא')} (עדכון תאריך)</button>` : ''}
            <button class="btn ghost small" data-dismiss>התעלם</button>
          </div>
        </div>`).join('')}</div>` : '<div class="empty">אין זומים שמחכים לשיוך ✓</div>');

    $app.querySelectorAll('[data-key]').forEach((card) => {
      const key = card.dataset.key;
      // הסרה מיידית מהמסך; אם השרת נכשל – חוזר עם הודעה
      const removeLocal = () => {
        const before = store.get('zooms') || d;
        const after = { alerts: before.alerts.filter((x) => x.key !== key) };
        store.set('zooms', after); state.alertsCount = after.alerts.length;
        renderZooms(after);
        return before;
      };
      const assign = (leadId) => {
        const l = (state.leads || []).find((x) => x.id === leadId);
        if (!l || !confirm(`לשייך את הזום ל${l.name}?`)) return;
        const before = removeLocal();
        toast('שויך ✓');
        sendWrite('assignZoom', { key, row: l.row, id: l.id }).then((r) => {
          leadsFetchedAt = 0; refreshLeads(true).catch(() => {}); markDerivedStale();
          if (r && r.warning) toast('⚠️ ' + r.warning, true);
        }).catch((e) => { store.set('zooms', before); if (location.hash === '#/zooms') renderZooms(before); toast('השיוך לא נשמר: ' + e.message, true); });
      };
      const inp = card.querySelector('[data-pick]');
      const picker = card.querySelector('.picker');
      inp.oninput = () => {
        const q = inp.value.trim();
        const hits = q.length < 2 ? [] : state.leads.filter((l) => matchSearch(l, q)).sort(sortNewest).slice(0, 8);
        picker.innerHTML = hits.map((l) => `<button data-lid="${esc(l.id)}">${esc(l.name)} · <span class="ltr">${esc(l.phone)}</span> · ${esc(fmtIso(l.entry))}</button>`).join('');
        picker.querySelectorAll('[data-lid]').forEach((b) => { b.onclick = () => assign(b.dataset.lid); });
      };
      const ab = card.querySelector('[data-assign]');
      if (ab) ab.onclick = () => assign(ab.dataset.assign);
      card.querySelector('[data-dismiss]').onclick = () => {
        if (!confirm('להתעלם מהזום הזה? הוא לא ישויך לאף ליד.')) return;
        const before = removeLocal();
        toast('הוסר');
        sendWrite('dismissZoom', { key }).catch((e) => { store.set('zooms', before); if (location.hash === '#/zooms') renderZooms(before); toast('לא הוסר: ' + e.message, true); });
      };
    });
  }

  // ---------- מסך: בית (ליאל) ----------
  function viewHome() {
    return swr('home', 'home', {}, 'תמונת מצב', renderHome);
  }

  function renderHome(d) {
    state.alertsCount = d.zoomAlerts;
    const L = d.leads, F = d.fin;
    const issues = (d.health && d.health.issues) || [];
    shell('תמונת מצב', `
      ${issues.map((x) => `<div class="health-warn">⚠️ ${esc(x)}</div>`).join('')}
      ${remSectionHtml(d, 'home')}

      <div class="section-title">ממתינים - לחזור אליהם אחרי פגישה (${(L.waiting || []).length})</div>
      ${(L.waiting || []).length ? `<div class="mlist">${L.waiting.map((w) => `
        <div class="card mrow waiting-row">
          <div class="grow">
            <a href="#/lead/${esc(w.id)}" class="waiting-name"><b>${esc(w.name)}</b></a>
            <div class="muted small">${w.date ? 'זום ' + esc(fmtIso(w.date)) : 'בלי תאריך זום'}${w.notes ? ' · ' + esc(w.notes) : ''}</div>
          </div>
          ${telHref(w.phone) ? `<a class="icon-btn round" href="${esc(telHref(w.phone))}" aria-label="חיוג">📞</a>` : ''}
          ${waNumber(w.phone) ? `<a class="icon-btn round" href="https://wa.me/${esc(waNumber(w.phone))}" target="_blank" rel="noopener" aria-label="ווטסאפ">💬</a>` : ''}
        </div>`).join('')}</div>` : '<div class="card muted">אין ממתינים כרגע</div>'}

      <div class="section-title">זומים ב-7 הימים הקרובים (${L.zoomsWeek.length})</div>
      ${L.zoomsWeek.length ? `<div class="mlist">${L.zoomsWeek.map((z) => `
        <a class="card mrow" href="#/lead/${esc(z.id)}" style="text-decoration:none;color:inherit">
          <div class="grow"><b>${esc(z.name)}</b></div><span class="pill">${esc(fmtIso(z.date))}</span>
        </a>`).join('')}</div>` : '<div class="card muted">אין זומים השבוע</div>'}

      <div class="section-title">עסק</div>
      ${d.finError ? `<div class="notice">${esc(d.finError)}</div>` : `
      <div class="tiles">
        <div class="card tile"><div class="num" style="font-size:18px">${esc(F.lastFinUpdate || '—')}</div><div class="lbl">עדכון פיננסים אחרון</div></div>
        <div class="card tile"><div class="num" style="font-size:18px">${esc(F.lastMeetingsRun || 'עוד לא רץ מאז העדכון')}</div><div class="lbl">עדכון פגישות אחרון</div></div>
        ${F.month ? `
        <div class="card tile"><div class="num">${ils(Math.round(F.month.income))}</div><div class="lbl">הכנסות החודש (כולל מע״מ)</div>
          <div class="muted small">${ils(Math.round(F.month.incomeNet))} אחרי מע״מ · עד העדכון האחרון</div></div>
        <div class="card tile"><div class="num">${ils(Math.round(F.month.expenses))}</div><div class="lbl">הוצאות החודש (כולל מע״מ)</div>
          <div class="muted small">${ils(Math.round(F.month.expensesNet))} אחרי מע״מ · עד העדכון האחרון</div></div>` : ''}
      </div>`}
    `);
    bindReminders();
    // לחיצה ארוכה על הכותרת → מסך בדיקות נסתר
    const h1 = $app.querySelector('.topbar h1');
    let lp = null;
    const cancelLp = () => clearTimeout(lp);
    h1.addEventListener('pointerdown', () => { lp = setTimeout(() => { location.hash = '#/status'; }, 700); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => h1.addEventListener(ev, cancelLp));
    h1.addEventListener('contextmenu', (e) => e.preventDefault());
    const low = $app.querySelector('[data-low]');
    if (low) low.addEventListener('click', () => { coachFilter = 'low'; });
    $app.querySelectorAll('[data-filter]').forEach((a) => {
      a.addEventListener('click', () => { state.filter = a.dataset.filter; state.filterLinked = true; LS.set('lf_filter', state.filter); });
    });
  }

  // ---------- שלב 2: מאמנים ופגישות (ליאל בלבד) ----------
  // הכל נטען מראש (מאמנים + כל היסטוריית הפגישות) – הכרטיסים נפתחים מהזיכרון
  let coachFilter = 'active';
  const leftCls = (c) => (c.left == null ? '' : c.left <= 0 ? 'done' : c.left <= 2 ? 'low' : '');
  const COACH_FILTERS = [
    { k: 'active', t: 'פעילים', f: (c) => c.left != null && c.left > 0 },
    { k: 'low', t: 'נגמרות', f: (c) => c.left != null && c.left >= 1 && c.left <= 2 },
    { k: 'done', t: 'הסתיימו', f: (c) => c.left != null && c.left <= 0 },
  ];
  function confirmSheet(title, html, okText, onOk) {
    const sh = openSheet(`
      <div class="row"><b class="grow">${esc(title)}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      ${html}
      <div class="row"><button class="btn grow" data-ok>${esc(okText)}</button><button class="btn ghost" data-x>ביטול</button></div>`);
    sh.el.querySelector('[data-ok]').onclick = () => { sh.close(); onOk(); };
    return sh;
  }
  /** משנה את הנתונים בזיכרון ומצייר מחדש את המסך הנוכחי (בלי לחכות לשרת) */
  function patchStore(name, fn) {
    const d = store.get(name);
    if (!d) return null;
    fn(d); store.set(name, d);
    return d;
  }
  function redrawStage2() {
    const page = location.hash.replace(/^#\/?/, '').split('/');
    if (page[0] === 'coaches' && store.get('coaches')) renderCoaches(store.get('coaches'));
    else if (page[0] === 'finance' && finYear && store.get(finKey())) renderFinance(store.get(finKey()));
    else if (page[0] === 'coach' && page[1]) { const d = store.get('coaches'); if (d) renderCoach(d, decodeURIComponent(page[1])); }
    else if (page[0] === 'finance' && store.get('finance')) renderFinance(store.get('finance'));
  }
  const lateUndo = {};   // id → פגישה שנוקתה (להצגת ↶)

  function viewCoaches() { return swr('coaches', 'coaches', {}, 'מאמנים ופגישות', renderCoaches); }

  let coachQ = '';
  /** חיפוש במאמנים: מאמנים בליווי (שם / מייל / טלפון) + מתאמני אונליין (שם) */
  function coachHitsHtml(d) {
    const q = coachQ.toLowerCase(), digits = coachQ.replace(/\D/g, '');
    const phones = d.phones || {};
    const coaches = (d.coaches || []).filter((c) => String(c.name).toLowerCase().includes(q) || String(c.email || '').toLowerCase().includes(q) ||
      (digits.length >= 3 && String(phones[c.name] || '').replace(/\D/g, '').includes(digits)));
    const online = (d.online || []).filter((o) => String(o.name).toLowerCase().includes(q));
    return `<div class="coach-hits">
      <div class="section-title">מאמנים (${coaches.length})</div>
      <div class="mlist">${coaches.length ? coaches.map((c) => `
        <a class="card mrow coach-row ${leftCls(c)}" href="#/coach/${encodeURIComponent(c.name)}">
          <div class="grow"><b>${esc(c.name)}</b>${c.email ? `<div class="muted small ltr-text">${esc(c.email)}</div>` : ''}</div>
          <span class="left-pill">${c.left == null ? '—' : c.left <= 0 ? 'הסתיימה' : c.left} <span class="muted">/ ${c.pkg == null ? '—' : c.pkg}</span></span>
        </a>`).join('') : '<div class="card muted">לא נמצא מאמן</div>'}</div>
      <div class="section-title">מתאמני אונליין (${online.length})</div>
      <div class="card">${online.length ? `<div class="online-list">${online.map((o) => `<div class="online-row"><span class="grow">${esc(o.name)}</span><b>${ils(o.amount)}</b></div>`).join('')}</div>` : '<div class="muted small">לא נמצא מתאמן אונליין</div>'}</div>
    </div>`;
  }
  let lastReportOpen = false;   // "דוח פגישות אחרון" – נשאר פתוח כשהמסך מתעדכן
  /** מונה הפגישות (מהשרת): הפגישות של ליאל, ומתחת "פגישות צוות" (נדב) בנפרד */
  function meetCountHtml(m) {
    if (!m) return '';
    if (m.error) return `<div class="small coach-count" style="color:var(--warn)">⚠️ ${esc(m.error)}</div>`;
    return [['פגישות ליווי', m.mine], ['פגישות צוות', m.team]]
      .map(([t, n]) => `<div class="muted small coach-count">${t} - <b>${Number(n).toLocaleString('he-IL')}</b></div>`).join('');
  }

  function renderCoaches(d) {
    const late = (d.late || []).filter((m) => !lateUndo[m.id]);   // מה שנוקה כאן – לא חוזר גם אם הגיעה רשימה ישנה
    const open = late.filter((m) => m.charged === 'לא' && !m.mark);
    const marked = late.filter((m) => m.charged === 'לא' && m.mark);
    const cf = COACH_FILTERS.find((x) => x.k === coachFilter) || COACH_FILTERS[0];
    const list = (d.coaches || []).filter(cf.f);
    const online = d.online || [];
    const total = online.reduce((a, o) => a + (Number(o.amount) || 0), 0);
    shell('מאמנים ופגישות', `
      <input class="search list-search" type="search" placeholder="חיפוש מאמן או מתאמן אונליין - שם, מייל או טלפון" value="${esc(coachQ)}" id="cq" autocomplete="off">
      <div id="coach-hits" ${coachQ ? '' : 'hidden'}>${coachQ ? coachHitsHtml(d) : ''}</div>
      <div id="coach-main" ${coachQ ? 'hidden' : ''}>
      <div class="row" style="gap:8px;margin-bottom:10px;flex-wrap:wrap">
        <button class="btn grow" data-act="onboard">＋ קליטת מאמן</button>
        <button class="btn secondary" data-act="coach-add">＋ הוספה ידנית</button>
      </div>
      <div class="card row" style="align-items:center">
        <div class="grow small">הורדת פגישות אחרונה: <b>${esc(d.lastRun || '—')}</b></div>
        <button class="btn small secondary" data-act="run-meetings">▶️ הרץ עכשיו</button>
      </div>
      <details class="mrun-report last-report" ${lastReportOpen ? 'open' : ''}>
        <summary>דוח פגישות אחרון ▾</summary>
        ${d.lastReport ? `<div class="mrun-text"><b>${esc(d.lastReport.title)}</b> · <span class="muted small">${esc(fmtTs(d.lastReport.at))}</span>\n\n${esc(d.lastReport.report)}</div>`
          : '<div class="mrun-text muted">עוד אין דוח - יופיע אחרי ההורדה הבאה</div>'}
      </details>
      <div class="section-title">ביטולים מאוחרים${open.length ? ` - ${open.length} מחכים להחלטה` : ''}${marked.length ? ` · ${marked.length} יחויבו בהורדה הבאה` : ''}</div>
      ${Object.keys(lateUndo).filter((id) => undoLive('late', id)).map((id) => `<div class="card mrow decided"><div class="grow small">נוקה: <b>${esc(lateUndo[id].coach)}</b> · ${esc(lateUndo[id].date)}</div><button class="btn small ghost" data-unclear="${esc(id)}">↶ ביטול</button></div>`).join('')}
      ${late.length ? `<div class="mlist">${late.map((m) => `
        <div class="card mrow ${m.mark ? '' : 'late-open'}" data-late="${esc(m.id)}">
          <div class="grow">
            <a href="#/coach/${encodeURIComponent(m.coach)}"><b>${esc(m.coach)}</b></a>${m.mentor ? ' <span class="pill mentor-pill">נדב</span>' : ''}
            <div class="muted small">${esc(m.date)} ${esc(m.time)}${m.hoursBefore != null ? ` · בוטלה ~${m.hoursBefore} שעות לפני` : ''}</div>
            <div class="small">${m.mark ? '⏳ יחויב בהורדה הבאה' : 'לא חויב'}</div>
          </div>
          ${m.mark ? '<button class="btn small ghost" data-charge="0">לבטל סימון</button>' : '<button class="btn small danger" data-charge="1">לחייב</button><button class="btn small ghost" data-clear>נקה</button>'}
        </div>`).join('')}</div>` : (Object.keys(lateUndo).some((id) => undoLive('late', id)) ? '' : '<div class="card muted">אין ביטולים מאוחרים</div>')}
      ${unidSectionHtml(d)}
      ${gapSectionHtml(d)}
      <div class="row" style="margin:16px 0 6px;align-items:center;flex-wrap:wrap;gap:6px">
        <div class="grow"><div class="section-title" style="margin:0">מאמנים בליווי</div>${d.count ? (d.count.error ? `<div class="small coach-count" style="color:var(--warn)">⚠️ ${esc(d.count.error)}</div>` : `<div class="muted small coach-count">מאמנים ובוגרי ליווי - <b>${d.count.total}</b></div>`) : ''}${meetCountHtml(d.meet)}</div>
        <div class="chips" style="margin:0">${COACH_FILTERS.map((x) => `<button class="chip ${coachFilter === x.k ? 'on' : ''}" data-cf="${x.k}">${x.t}<span class="n">${(d.coaches || []).filter(x.f).length}</span></button>`).join('')}</div>
      </div>
      <div class="mlist">${list.length ? list.map((c) => `
        <a class="card mrow coach-row ${leftCls(c)}" href="#/coach/${encodeURIComponent(c.name)}">
          <div class="grow"><b>${esc(c.name)}</b>${c.mentor ? ' <span class="pill mentor-pill">נדב</span>' : ''}</div>
          <span class="left-pill">${c.left == null ? '—' : c.left <= 0 ? 'הסתיימה' : c.left} <span class="muted">/ ${c.pkg == null ? '—' : c.pkg}</span></span>
          <button class="icon-btn" data-cdel="${esc(c.name)}" aria-label="מחיקה" title="מחיקה מרשימת המאמנים">✕</button>
        </a>`).join('') : '<div class="card muted">אין מאמנים בסינון הזה</div>'}</div>
      <div class="section-title">מתאמני אונליין (${online.length})</div>
      <div class="card">
        ${online.length ? `<div class="online-list">${online.map((o, i) => `
          <div class="online-row"><span class="grow">${esc(o.name)}</span><b>${ils(o.amount)}</b><button class="icon-btn" data-orm="${i}" aria-label="הסרה" title="הסרה">✕</button></div>`).join('')}
          <div class="online-row total"><span class="grow">סה״כ חודשי</span><b>${ils(total)}</b><span style="width:34px"></span></div></div>` : '<div class="muted small">אין מתאמנים ברשימה</div>'}
        <div class="row online-add">
          <input id="on-name" placeholder="שם" class="grow" autocomplete="off">
          <input id="on-amount" type="number" inputmode="numeric" placeholder="₪ לחודש" style="width:96px">
          <button class="btn small" data-act="online-add">הוספה</button>
        </div>
        <div class="muted small">רק להצגה - לא נכנס ל"תנועות" ולא משפיע על הדוחות.</div>
      </div>
      </div>`);
    const cq = document.getElementById('cq');
    cq.oninput = () => {
      coachQ = cq.value.trim();
      const hits = document.getElementById('coach-hits');
      hits.innerHTML = coachQ ? coachHitsHtml(d) : '';
      hits.hidden = !coachQ; document.getElementById('coach-main').hidden = !!coachQ;
    };
    $app.querySelectorAll('[data-cf]').forEach((b) => { b.onclick = () => { coachFilter = b.dataset.cf; renderCoaches(d); }; });
    $app.querySelector('[data-act="run-meetings"]').onclick = (ev) => runMeetings(ev.currentTarget);
    const lr = $app.querySelector('.last-report');
    if (lr) lr.addEventListener('toggle', () => { lastReportOpen = lr.open; });
    $app.querySelector('[data-act="onboard"]').onclick = openOnboard;
    $app.querySelector('[data-act="coach-add"]').onclick = openCoachAdd;
    $app.querySelectorAll('[data-gap] [data-clear]').forEach((b) => { b.onclick = () => clearGap(b.closest('[data-gap]').dataset.gap, true); });
    $app.querySelectorAll('[data-ungap]').forEach((b) => { b.onclick = () => clearGap(b.dataset.ungap, false); });
    $app.querySelectorAll('[data-late]').forEach((row) => {
      const m = late.find((x) => x.id === row.dataset.late);
      row.querySelectorAll('[data-charge]').forEach((b) => { b.onclick = () => chargeLate(m, b.dataset.charge === '1'); });
      const c = row.querySelector('[data-clear]');
      if (c) c.onclick = () => clearLate(m);
    });
    bindUnid(d);
    $app.querySelectorAll('[data-unclear]').forEach((b) => { b.onclick = () => unclearLate(b.dataset.unclear); });
    $app.querySelectorAll('[data-orm]').forEach((b) => { b.onclick = () => onlineRemove(online[Number(b.dataset.orm)]); });
    $app.querySelectorAll('[data-cdel]').forEach((b) => { b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); coachDelete((d.coaches || []).find((x) => x.name === b.dataset.cdel)); }; });
    $app.querySelector('[data-act="online-add"]').onclick = onlineAdd;
  }

  // ---------- פגישות לא מזוהות (01/01/2027) – ליאל בלבד ----------
  const unidUndo = {};   // id → הפגישה שסומנה "לא שייך לאף מאמן" מהמסך הזה
  function unidSectionHtml(d) {
    const list = (d.unid || []).filter((m) => !unidUndo[m.id]);
    const undone = Object.keys(unidUndo).filter((id) => undoLive('unid', id));
    return `<div class="section-title">פגישות לא מזוהות${list.length ? ` - ${list.length} מחכות לאישור` : ''}</div>
      ${undone.map((id) => `<div class="card mrow decided"><div class="grow small">לא שייך לאף מאמן: <b>${esc(unidUndo[id].name || 'בלי שם')}</b> · ${esc(unidUndo[id].date)}</div><button class="btn small ghost" data-unid-undo="${esc(id)}">↶ ביטול</button></div>`).join('')}
      ${list.length ? `<div class="mlist">${list.map((m) => { const s = (m.suggest || [])[0]; return `
        <div class="card late-open" data-unid="${esc(m.id)}">
          <b>${esc(m.name || 'בלי שם')}</b>${m.mentor ? ' <span class="pill mentor-pill">נדב</span>' : ''}
          <div class="muted small">${esc(m.date)} ${esc(m.time)}${m.email ? ` · <span class="ltr-text">${esc(m.email)}</span>` : ''}</div>
          <div class="small">${m.status && m.status !== 'לא נמצא בגיליון' ? esc(m.status) + '. ' : ''}${s ? `הכי קרוב: <b>${esc(s.name)}</b> (${esc(s.why)})` : 'לא נמצא מאמן דומה'}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
            ${s ? '<button class="btn small" data-u="yes">כן, זה המאמן</button>' : ''}
            <button class="btn small secondary" data-u="other">מאמן אחר</button>
            <button class="btn small ghost" data-u="no">לא שייך לאף מאמן</button>
          </div>
        </div>`; }).join('')}</div>` : undone.length ? '' : '<div class="card muted">אין פגישות לא מזוהות</div>'}`;
  }
  function bindUnid(d) {
    $app.querySelectorAll('[data-unid]').forEach((row) => {
      const m = (d.unid || []).find((x) => x.id === row.dataset.unid);
      row.querySelectorAll('[data-u]').forEach((b) => { b.onclick = () => (b.dataset.u === 'yes' ? unidConfirm(m, m.suggest[0].name) : b.dataset.u === 'other' ? unidPick(d, m) : unidDismiss(m)); });
    });
    $app.querySelectorAll('[data-unid-undo]').forEach((b) => { b.onclick = () => unidRestore(b.dataset.unidUndo); });
  }
  function unidPick(d, m) {
    const first = (m.suggest || []).map((s) => s.name);
    const names = first.concat((d.coaches || []).filter((c) => !m.mentor || c.mentor === m.mentor).map((c) => c.name).filter((n) => !first.includes(n)).sort((a, b) => a.localeCompare(b, 'he')));
    const sh = openSheet(`<div class="row"><b class="grow">של מי הפגישה?</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="small">${esc(m.name || 'בלי שם')} · ${esc(m.date)} ${esc(m.time)}</div>
      <select id="un-sel" aria-label="בחירת מאמן"><option value="">בחירת מאמן</option>${names.map((n) => `<option>${esc(n)}</option>`).join('')}</select>
      <div class="row"><button class="btn grow" data-ok>המשך</button><button class="btn ghost" data-x>ביטול</button></div>`);
    sh.el.querySelector('[data-ok]').onclick = () => { const n = sh.el.querySelector('#un-sel').value; if (!n) return toast('צריך לבחור מאמן', true); sh.close(); unidConfirm(m, n); };
  }
  function unidConfirm(m, name) {
    confirmSheet('שיוך פגישה', `<div><b>${esc(m.name || 'בלי שם')}</b> · ${esc(m.date)} ${esc(m.time)}</div>
      <div class="small">תרד עכשיו פגישה אחת מהחבילה של <b>${esc(name)}</b>, ושם או מייל שעוד לא מוכרים יישמרו ככינוי, כדי שבפעם הבאה היא תזוהה לבד.</div>`, 'לאשר ולהוריד', () => {
      const snap = JSON.stringify(store.get('coaches'));
      patchStore('coaches', (dd) => { dd.unid = (dd.unid || []).filter((x) => x.id !== m.id); });
      redrawStage2();
      sendWrite('unidAssign', { id: m.id, name }).then((r) => {
        patchStore('coaches', (dd) => { const c = dd.coaches.find((x) => x.name === name); if (c && r.left != null) c.left = r.left; });
        redrawStage2(); markDerivedStale(); refreshStage2('coaches');
        toast(`ירדה פגישה ל${name} ✓ - נשארו ${r.left}` + ((r.aliases || []).length ? ' · הכינוי נשמר' : ' · לא נוסף כינוי חדש'));
      }).catch((e) => { store.set('coaches', JSON.parse(snap)); redrawStage2(); toast('לא בוצע: ' + e.message, true); });
    });
  }
  function unidDismiss(m) {
    unidUndo[m.id] = m; undoMark('unid', m.id);
    redrawStage2();
    sendWrite('unidDismiss', { id: m.id, desc: m.name }).then(() => { patchStore('coaches', (dd) => { dd.unid = (dd.unid || []).filter((x) => x.id !== m.id); }); toast('סומן: לא שייך לאף מאמן ✓'); markDerivedStale(); })
      .catch((e) => { delete unidUndo[m.id]; redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }
  function unidRestore(id) {
    const m = unidUndo[id];
    if (!m) return;
    delete unidUndo[id];
    patchStore('coaches', (dd) => { if (!(dd.unid || []).some((x) => x.id === id)) dd.unid = (dd.unid || []).concat([m]).sort((a, b) => b.at - a.at); });
    redrawStage2();
    sendWrite('unidDismiss', { id, undo: true, desc: m.name }).then(() => { toast('↶ חזר לרשימה'); markDerivedStale(); })
      .catch((e) => { unidUndo[id] = m; redrawStage2(); toast('לא בוצע: ' + e.message, true); });
  }

  function runMeetings(btn) {
    confirmSheet('הרצת הורדת פגישות', '<div class="small">מריץ עכשיו את אותה הורדה של יום שישי: פגישות שהתקיימו יורדות מהחבילות, והסיכום נשלח בטלגרם. פגישה לא יורדת פעמיים.</div>', 'להריץ', () => {
      btn.disabled = true; btn.textContent = 'רץ…';
      api('runMeetings').then((r) => { toast('✅ ' + r.message); refreshStage2('coaches'); markDerivedStale(); })
        .catch((e) => toast('ההורדה נכשלה: ' + e.message, true))
        .finally(() => { btn.disabled = false; btn.textContent = '▶️ הרץ עכשיו'; });
    });
  }

  /** טעינה ברקע של מסך שלב 2 ועדכון המסך אם הוא פתוח */
  function refreshStage2(name) {
    return api(name, { fresh: true }).then((d) => { store.set(name, d); if (!isEditing()) redrawStage2(); }).catch(() => {});
  }

  /** לחייב / לבטל סימון (08/12/2026): רק מסמן לחיוב – הפגישה יורדת בהורדת הפגישות הבאה (שישי או ▶️ הרץ עכשיו) */
  function chargeLate(m, want) {
    confirmSheet(want ? 'לחייב ביטול מאוחר' : 'לבטל את הסימון',
      `<div><b>${esc(m.coach)}</b> · ${esc(m.date)} ${esc(m.time)}</div>
       <div class="small">${want ? 'תרד פגישה מהחבילה בהורדת הפגישות הבאה (שישי או ▶️ הרץ עכשיו). עד אז אפשר לבטל את הסימון.' : 'הפגישה לא תרד בהורדה הבאה.'}</div>`,
      want ? 'לחייב' : 'לבטל סימון', () => {
        const snap = JSON.stringify(store.get('coaches'));
        patchStore('coaches', (dd) => {
          const mm = dd.late.find((x) => x.id === m.id); if (mm) mm.mark = want;
          const hm = (dd.meetings || []).find((x) => x.id === m.id); if (hm) hm.mark = want;
        });
        redrawStage2();
        sendWrite('lateCharge', { id: m.id, want }).then(() => {
          toast(want ? `סומן ✓ - תרד ל${m.coach} פגישה בהורדה הבאה` : 'הסימון בוטל ✓');
          markDerivedStale();
        }).catch((e) => { store.set('coaches', JSON.parse(snap)); redrawStage2(); toast('לא בוצע, המסך הוחזר: ' + e.message, true); });
      });
  }

  /** נקה: ראיתי, לא מחייבים – יורד מהרשימה (D לא משתנה). ↶ מחזיר. */
  function clearLate(m) {
    lateUndo[m.id] = m; undoMark('late', m.id);
    patchStore('coaches', (dd) => { dd.late = dd.late.filter((x) => x.id !== m.id); });
    redrawStage2();
    sendWrite('lateClear', { id: m.id, coach: m.coach, date: m.date + ' ' + m.time }).then(() => { toast('נוקה ✓'); markDerivedStale(); })
      .catch((e) => { delete lateUndo[m.id]; patchStore('coaches', (dd) => { dd.late.push(m); dd.late.sort((a, b) => b.at - a.at); }); redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }
  function unclearLate(id) {
    const m = lateUndo[id];
    if (!m) return;
    delete lateUndo[id];
    patchStore('coaches', (dd) => { if (!dd.late.some((x) => x.id === id)) dd.late.push(m); dd.late.sort((a, b) => b.at - a.at); });
    redrawStage2();
    sendWrite('lateClear', { id, undo: true }).then(() => { toast('↶ חזר לרשימה'); markDerivedStale(); })
      .catch((e) => { lateUndo[id] = m; patchStore('coaches', (dd) => { dd.late = dd.late.filter((x) => x.id !== id); }); redrawStage2(); toast('לא בוצע: ' + e.message, true); });
  }

  function onlineAdd() {
    const name = document.getElementById('on-name').value.trim();
    const amount = Number(document.getElementById('on-amount').value);
    if (!name) return toast('חסר שם', true);
    if (!(amount > 0)) return toast('סכום לא תקין', true);
    const item = { name, amount };
    patchStore('coaches', (dd) => { dd.online = (dd.online || []).concat([item]); });
    redrawStage2();
    sendWrite('online', { op: 'add', name, amount }).then((r) => { patchStore('coaches', (dd) => { dd.online = r.online; }); toast('נוסף ✓'); })
      .catch((e) => { patchStore('coaches', (dd) => { dd.online = (dd.online || []).filter((x) => x !== item && !(x.name === name && x.amount === amount)); }); redrawStage2(); toast('לא נוסף: ' + e.message, true); });
  }
  function onlineRemove(o) {
    if (!o || !confirm(`להסיר את ${o.name} (${ils(o.amount)}) מרשימת מתאמני האונליין?`)) return;
    const snap = JSON.stringify(store.get('coaches'));
    patchStore('coaches', (dd) => { const i = dd.online.findIndex((x) => x.name === o.name && x.amount === o.amount); if (i >= 0) dd.online.splice(i, 1); });
    redrawStage2();
    sendWrite('online', { op: 'remove', name: o.name, amount: o.amount }).then((r) => { patchStore('coaches', (dd) => { dd.online = r.online; }); toast('הוסר ✓'); })
      .catch((e) => { store.set('coaches', JSON.parse(snap)); redrawStage2(); toast('לא הוסר: ' + e.message, true); });
  }

  // מחיקת מאמן (ליאל, 24/11/2026): לא סופית – השורה עוברת בגיליון ל"מאמנים שנמחקו (מערכת)"
  function coachDelete(c) {
    if (!c || !confirm(`למחוק את ${c.name} מרשימת המאמנים?`)) return;
    const snap = JSON.stringify(store.get('coaches'));
    patchStore('coaches', (dd) => { dd.coaches = (dd.coaches || []).filter((x) => x.name !== c.name); });
    redrawStage2();
    sendWrite('coachDelete', { name: c.name, email: String(c.email || '').split(/[,;\s]+/)[0] || '' }).then(() => { toast('נמחק ✓ (נשמר בארכיון בגיליון)'); markDerivedStale(); })
      .catch((e) => { store.set('coaches', JSON.parse(snap)); redrawStage2(); toast('לא נמחק: ' + e.message, true); });
  }

  // כרטיס מאמן: מהזיכרון, בלי לחכות לשרת
  function viewCoach(name) {
    const d = store.get('coaches');
    if (d) { renderCoach(d, name); return refreshStage2('coaches'); }
    loading(name);
    return api('coaches').then((dd) => { store.set('coaches', dd); if (location.hash === '#/coach/' + encodeURIComponent(name)) renderCoach(dd, name); })
      .catch((e) => errorView(name, e));
  }

  function renderCoach(d, name) {
    const c = (d.coaches || []).find((x) => x.name === name);
    if (!c) return shell(name, '<div class="empty">המאמן לא נמצא בגיליון תפעול</div>', { back: true });
    const emails = String(c.email || '').toLowerCase().split(/[,;\s]+/).filter((e) => e.includes('@'));
    const history = (d.meetings || []).filter((m) => m.coach === c.name || (m.email && emails.includes(m.email))).sort((a, b) => b.at - a.at);
    const phone = (d.phones || {})[c.name] || '';
    const tel = telHref(phone), wa = waNumber(phone);
    shell(c.name, `
      <div class="card">
        <div class="row" style="align-items:center">
          <div class="grow"><h2 style="margin:0">${esc(c.name)} <button class="icon-btn" data-act="coach-edit" aria-label="עריכה" title="עריכת שם / מייל">✏️</button></h2><div class="muted small ltr-text">${esc(c.email)}</div>${c.alias ? `<div class="muted small">כינויים: ${esc(c.alias)}</div>` : ''}</div>
          <div class="left-big ${leftCls(c)}"><div class="num">${c.left == null ? '—' : c.left}</div><div class="lbl">${c.left != null && c.left <= 0 ? 'החבילה הסתיימה' : 'נשארו מתוך ' + (c.pkg == null ? '—' : c.pkg)}</div></div>
        </div>
        <div class="quick" style="margin-top:10px">
          ${tel ? `<a class="btn" href="${esc(tel)}">📞 חיוג</a>` : ''}
          ${wa ? `<a class="btn green" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">💬 ווטסאפ</a>` : ''}
          ${!tel ? '<div class="muted small">לא נמצא טלפון (לפי המייל בגיליון הלידים)</div>' : ''}
        </div>
        <div class="row mentor-row" style="align-items:center;gap:8px;margin-top:10px">
          <span class="small">מלווה:</span>
          <div class="seg" style="flex:0 0 auto"><button type="button" class="chip ${c.mentor ? '' : 'on'}" data-mentor="">ליאל</button><button type="button" class="chip ${c.mentor ? 'on' : ''}" data-mentor="נדב">נדב</button></div>
        </div>
        <div class="row renew-row">
          <label for="rn" class="small">חידוש חבילה ל-</label>
          <input id="rn" type="number" min="1" max="100" inputmode="numeric" value="${esc(renewDefault(d, c))}" placeholder="מספר" style="width:72px">
          <span class="small">פגישות</span>
          <button class="btn small" data-act="renew">חידוש</button>
          <button class="btn small secondary" data-act="minus-one" ${c.left > 0 ? '' : 'disabled'}>−1 פגישה</button>
        </div>
      </div>
      <div class="section-title">היסטוריית פגישות (${history.length})</div>
      ${history.length ? `<div class="mlist">${history.map((m) => `
        <div class="card mrow">
          <div class="grow"><b>${esc(m.date)}</b> <span class="muted">${esc(m.time)}</span><div class="small">${esc(m.status)}</div></div>
          <span class="pill ${m.charged === 'כן' ? '' : 'warn'}">${m.charged === 'כן' ? 'ירדה' : m.charged === 'לא' ? (m.mark ? 'תרד בהורדה הבאה' : 'לא ירדה') : esc(m.charged || '—')}</span>
          ${m.left != null && m.left !== '' ? `<span class="muted small" title="נשארו אחרי">→ ${esc(m.left)}</span>` : ''}
          ${m.charged === 'כן' && String(m.status).indexOf('ביטול מאוחר') === 0 && m.id ? `<button class="btn small ghost" data-uncharge="${esc(m.id)}">לבטל חיוב</button>` : ''}
        </div>`).join('')}</div>` : '<div class="card muted">אין פגישות ב"יומן פגישות"</div>'}`, { back: true });
    $app.querySelectorAll('[data-uncharge]').forEach((b) => { b.onclick = () => unchargeLate(c, history.find((m) => m.id === b.dataset.uncharge)); });
    $app.querySelector('[data-act="coach-edit"]').onclick = () => openCoachEdit(d, c);
    $app.querySelectorAll('[data-mentor]').forEach((b) => { b.onclick = () => setMentor(c, b.dataset.mentor); });
    $app.querySelector('[data-act="renew"]').onclick = () => renewCoach(c);
    $app.querySelector('[data-act="minus-one"]').onclick = () => minusOne(c);
  }

  /** כרטיס מאמן → היסטוריה: "לבטל חיוב" על ביטול מאוחר שכבר ירד – הפגישה חוזרת לחבילה מיד, כמו הורדת ה-V ב"לחייב" בגיליון (08/12/2026) */
  function unchargeLate(c, m) {
    if (!m) return;
    const before = c.left != null ? c.left : null;
    confirmSheet('לבטל חיוב - ' + c.name,
      `<div>ביטול מאוחר · <b>${esc(m.date)} ${esc(m.time)}</b></div>
       <div class="small">הפגישה תחזור לחבילה${before != null ? `: נשארו <b>${before}</b> ← <b>${before + 1}</b>` : ''}.</div>
       <div class="muted small">ב"יומן פגישות": "ירדה פגישה?" = לא, וה-V ב"לחייב" יוסר. הביטול יחזור לרשימת "ביטולים מאוחרים" כמחכה להחלטה.</div>`,
      'לבטל חיוב', () => {
        const snap = JSON.stringify(store.get('coaches'));
        patchStore('coaches', (dd) => {
          const hm = (dd.meetings || []).find((x) => x.id === m.id); if (hm) { hm.charged = 'לא'; hm.mark = false; }
          const cc = dd.coaches.find((x) => x.name === c.name); if (cc && cc.left != null) cc.left += 1;
        });
        redrawStage2();
        sendWrite('lateCharge', { id: m.id, want: false }).then((r) => {
          patchStore('coaches', (dd) => { const cc = dd.coaches.find((x) => x.name === c.name); if (cc && r && r.left != null) cc.left = r.left; });
          redrawStage2(); toast(`החיוב בוטל ✓ - נשארו ל${c.name} ${r && r.left != null ? r.left : ''}`); markDerivedStale(); refreshStage2('coaches');
        }).catch((e) => { store.set('coaches', JSON.parse(snap)); redrawStage2(); toast('לא בוצע, המסך הוחזר: ' + e.message, true); });
      });
  }

  /** עריכת מאמן (08/12/2026): שם + מיילים בתפעול. שינוי שם מעדכן גם את כל השורות שלו ב"יומן פגישות". חבילה/נשארו – דרך חידוש ו-−1. */
  function openCoachEdit(d, c) {
    const sh = openSheet(`
      <div class="row"><b class="grow">עריכת מאמן</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="ce-name">שם</label><input id="ce-name" autocomplete="off" value="${esc(c.name)}"></div>
      <div class="field"><label for="ce-email">מייל (כמה - מופרדים בפסיק)</label><input id="ce-email" class="ltr-input" autocomplete="off" inputmode="email" value="${esc(c.email)}"></div>
      <div class="muted small">לפי המייל מזוהות הפגישות ביומן. חבילה ונשארו - דרך "חידוש" ו"−1".</div>
      <div class="notice small" id="ce-warn" hidden></div>
      <button class="btn" data-save>המשך</button>`);
    const $ = (q) => sh.el.querySelector(q);
    setTimeout(() => $('#ce-name').focus(), 50);
    $('[data-save]').onclick = () => {
      const name = $('#ce-name').value.replace(/\s+/g, ' ').trim();
      const emails = [...new Set($('#ce-email').value.toLowerCase().split(/[,;\s]+/).filter(Boolean))];
      const oldEmails = String(c.email || '').toLowerCase().split(/[,;\s]+/).filter((e) => e.includes('@'));
      const warn = $('#ce-warn'); const bad = (m) => { warn.hidden = false; warn.textContent = m; };
      if (name.length < 2) return bad('חסר שם');
      const badMail = emails.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
      if (badMail) return bad('מייל לא תקין: ' + badMail);
      if (oldEmails.length && !emails.length) return bad('חייב להישאר לפחות מייל אחד');
      const other = (d.coaches || []).find((x) => x.name !== c.name && x.name.trim() === name);
      if (other) return bad('כבר יש מאמן בשם הזה');
      const taken = emails.map((e) => [e, coachByEmail(e)]).find(([, x]) => x && x.name !== c.name);
      if (taken) return bad(`המייל ${taken[0]} כבר שייך ל${taken[1].name}`);
      const nameChanged = name !== c.name;
      const mailChanged = emails.length !== oldEmails.length || emails.some((e) => !oldEmails.includes(e));
      if (!nameChanged && !mailChanged) { sh.close(); return toast('לא שונה כלום'); }
      sh.close();
      // שינוי שם: קודם בדיקה (קריאה בלבד) – שורות ביומן, שמות דומים, לשוניות נוספות, הקובץ המשותף. רק אחרי זה חלון האישור.
      const pre = nameChanged ? (toast('בודק…'), api('coachEditPreview', { name: c.name })) : Promise.resolve(null);
      pre.then((p) => confirmEdit(p)).catch((e) => toast('הבדיקה לפני השינוי נכשלה - לא שונה כלום: ' + e.message, true));
      const confirmEdit = (p) => {
      const fileOk = p && p.file && p.file.state === 'found';
      const sim = (p && p.similar) || [], tabs = (p && p.tabs) || [];
      const tabLine = (t) => t.tab === 'מעקב ביטולים (מערכת)'
        ? `"${esc(t.tab)}" (${t.count}) - לא מתעדכן: זה השם כפי שהוא ביומן גוגל, והזיהוי שם לפי מייל`
        : `"${esc(t.tab)}" (${t.count}) - לא מתעדכן אוטומטית, כדאי לבדוק`;
      confirmSheet('עריכת מאמן - ' + c.name, `
        ${nameChanged ? `<div>שם: <b>${esc(c.name)}</b> ← <b>${esc(name)}</b></div>
          <div class="small">יתעדכן ב"תפעול" ובכל השורות שלו ב"יומן פגישות" (${p.logRows} שורות עם השם המדויק).</div>
          ${sim.length ? `<div class="notice small" style="margin-top:6px">⚠️ ב"יומן פגישות" יש גם שורות עם שם דומה אבל לא זהה - הן <b>לא</b> יתעדכנו:<br>${sim.map((x) => `"${esc(x.name)}" (${x.count})`).join('<br>')}</div>` : ''}
          ${tabs.length ? `<div class="small" style="margin-top:6px">השם מופיע גם ב:<br>${tabs.map(tabLine).join('<br>')}</div>` : ''}` : ''}
        ${mailChanged ? `<div>מייל: <span class="ltr-text">${esc(oldEmails.join(', ') || '—')}</span> ← <b class="ltr-text">${esc(emails.join(', '))}</b></div>` : ''}
        ${nameChanged ? (fileOk
          ? `<div class="small" style="margin-top:8px">${(p.file.files || []).map((f) => `<a href="https://drive.google.com/open?id=${encodeURIComponent(f.id)}" target="_blank" rel="noopener">פתח את הקובץ ב-Drive</a>`).join(' · ')}
          <div class="muted small">שם הקובץ לא משתנה אוטומטית. אם תרצה - פתח ושנה ל'${esc(((p.file.files || [])[0] || {}).pre || 'ליווי מקצועי - ')}${esc(name)}'</div></div>`
          : `<div class="notice small" style="margin-top:8px">⚠️ ${esc((p.file && p.file.note) || 'הקובץ המשותף לא נבדק')} - שם הקובץ לא ישתנה.</div>`) : ''}`, 'לשמור', () => {
        toast('שומר…');
        sendWrite('coachEdit', { name: c.name, email: c.email, newName: name, emails: emails.join(', ') }).then((r) => {
          if (r && r.changed) {
            patchStore('coaches', (dd) => {
              const cc = dd.coaches.find((x) => x.name === c.name); if (cc) { cc.name = r.newName; if (r.changedEmails) cc.email = (r.emails || []).join(', '); }
              if (r.changedName) {
                (dd.meetings || []).forEach((m) => { if (m.coach === c.name) m.coach = r.newName; });
                (dd.late || []).forEach((m) => { if (m.coach === c.name) m.coach = r.newName; });
                if (dd.phones && dd.phones[c.name]) { dd.phones[r.newName] = dd.phones[c.name]; delete dd.phones[c.name]; }
              }
            });
            if (r.changedName) history.replaceState(null, '', '#/coach/' + encodeURIComponent(r.newName));
          }
          redrawStage2(); markDerivedStale(); refreshStage2('coaches');
          toast('נשמר ✓' + (r && r.changedName ? ` - עודכנו ${r.logRows} שורות ב"יומן פגישות"` : ''));
        }).catch((e) => { toast('לא נשמר: ' + e.message, true); refreshStage2('coaches'); });
      });
      };
    };
  }

  const TRACK_DEFAULT = { 'פרימיום': 12, 'בייסיק': 6 };
  /** ברירת מחדל לחידוש: לפי המסלול של המאמן (מטופס הקליטה), ואם לא ידוע – בלי ברירת מחדל */
  function renewDefault(d, c) {
    const tracks = d.tracks || {};
    const t = String(c.email || '').toLowerCase().split(/[,;\s]+/).map((e) => tracks[e]).find(Boolean);
    return t ? TRACK_DEFAULT[t] : '';
  }
  function renewCoach(c) {
    const n = Math.round(Number(document.getElementById('rn').value));
    if (!(n > 0 && n <= 100)) return toast('מספר פגישות לא תקין', true);
    const left = c.left || 0;
    confirmSheet('חידוש חבילה - ' + c.name, `
      <table class="ba"><tr><th></th><th>לפני</th><th>אחרי</th></tr>
        <tr><td>בחבילה (C)</td><td>${c.pkg == null ? '—' : c.pkg}</td><td><b>${n}</b></td></tr>
        <tr><td>נשארו (D)</td><td>${left}</td><td><b>${left + n}</b></td></tr></table>
      <div class="muted small">מה שנשאר לא הולך לאיבוד: D = ${left} + ${n}</div>`, 'לחדש', () => {
      const snap = JSON.stringify(store.get('coaches'));
      patchStore('coaches', (dd) => { const cc = dd.coaches.find((x) => x.name === c.name); if (cc) { cc.pkg = n; cc.left = left + n; } });
      redrawStage2();
      sendWrite('coachRenew', { name: c.name, email: c.email, n }).then((r) => {
        patchStore('coaches', (dd) => { const cc = dd.coaches.find((x) => x.name === c.name); if (cc) { cc.pkg = r.after.pkg; cc.left = r.after.left; } });
        redrawStage2(); toast(`החבילה חודשה ✓ - ${r.after.left} פגישות`); markDerivedStale();
      }).catch((e) => { store.set('coaches', JSON.parse(snap)); redrawStage2(); toast('החידוש לא בוצע: ' + e.message, true); });
    });
  }

  // ---------- שלב 2: פיננסים ----------
  // ---------- "🔄 עדכן עכשיו": הסנכרון המלא של סקריפט הפיננסים, ברקע (בלי טלגרם). כבר רץ – לא מתחיל שוב ----------
  const finSync = { running: false, doneAt: 0, checked: false, timer: 0, fails: 0, startedAt: 0 };
  const fmtHM = (t) => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  function finSyncBtnHtml() {
    return finSync.running ? '<button type="button" class="btn small secondary" data-act="fin-sync" disabled>⏳ מעדכן...</button>'
      : '<button type="button" class="btn small secondary" data-act="fin-sync">🔄 עדכן עכשיו</button>';
  }
  function finSyncRedraw() { const b = $app.querySelector('[data-act="fin-sync"]'); if (b && !isEditing()) redrawStage2(); }
  function finSyncFail(why) {
    clearTimeout(finSync.timer); finSync.running = false; finSyncRedraw();
    openSheet(`<div class="row"><b class="grow">⚠️ העדכון לא הצליח</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="small">${esc(why || 'סיבה לא ידועה')}</div>
      <div class="muted small">הנתונים במסך הם מהעדכון הקודם. אפשר לנסות שוב.</div>
      <button class="btn" data-x>הבנתי</button>`);
  }
  function finSyncPoll() {
    clearTimeout(finSync.timer);
    finSync.timer = setTimeout(() => {
      api('finSyncStatus').then((st) => {
        finSync.fails = 0;
        if (st && st.state === 'running') {
          if (Date.now() - finSync.startedAt > 10 * 60000) return finSyncFail('העדכון לא הסתיים אחרי 10 דקות');
          return finSyncPoll();
        }
        if (st && st.state === 'error') return finSyncFail(st.error);
        if (st && st.state === 'done') {
          return refreshStage2('finance').then(() => {
            finSync.running = false; finSync.doneAt = Date.now(); finSyncRedraw();
            toast('✓ עודכן' + (st.stale ? ' - נתוני הבנק והכרטיסים מאתמול (Financy עוד לא משך היום)' : '') + (st.note ? ' · ' + st.note : ''));
            markDerivedStale();
          });
        }
        return finSyncFail('תשובה לא צפויה מהשרת');
      }).catch((e) => {
        if (e.code && e.code !== 'NET') return finSyncFail(e.message);
        if (++finSync.fails >= 4) return finSyncFail('אין חיבור לשרת - העדכון אולי עדיין רץ. פתחו שוב את הפיננסים בעוד כמה דקות.');
        finSyncPoll();
      });
    }, 4000);
  }
  function startFinSync() {
    if (finSync.running) return;
    finSync.running = true; finSync.startedAt = Date.now(); finSync.fails = 0; finSyncRedraw();
    api('finSync').then((st) => {
      if (st && st.state === 'error') return finSyncFail(st.error);
      if (st && st.at) finSync.startedAt = Math.min(Date.now(), st.at);
      finSyncPoll();
    }).catch((e) => finSyncFail(e.message));
  }
  /** פעם אחת בכל פתיחה של האפליקציה: עדכון שהתחיל קודם (למשל לפני שהאפליקציה נסגרה) – ממשיכים לעקוב */
  function finSyncResume() {
    if (finSync.checked || !isAdmin() || state.viewAs) return;
    finSync.checked = true;
    api('finSyncStatus').then((st) => {
      if (st && st.state === 'running' && !finSync.running) { finSync.running = true; finSync.startedAt = st.at || Date.now(); finSyncRedraw(); finSyncPoll(); }
    }).catch(() => {});
  }
  // בחירת שנה וחודש בפיננסים: finYear = null → השנה הנוכחית; finSel = null → החודש הנוכחי (בשנה קודמת – דצמבר)
  let finYear = null, finSel = null;
  const finKey = () => (finYear ? 'finance:' + finYear : 'finance');
  function viewFinance() { return swr(finKey(), 'finance', finYear ? { year: finYear } : {}, 'פיננסים', renderFinance); }
  const money = (n) => (n == null ? '—' : ils(Math.round(n)));
  const decided = {};    // id → { business, undo } – החלטות "לבדיקה" מהמסך הזה
  const debtUndo = {};   // key → פריט חוב שנוקה (להצגת ↶)
  // הכנסות/הוצאות ידניות שנוספו עכשיו מהאפליקציה – להודעת ↶ של כמה שניות. רק בזיכרון (עד v71 נשמר במכשיר, ולכן ההודעה חזרה כל פעם)
  let finAddedMem = [];
  try { Object.keys(localStorage).filter((k) => /^lf_c:.*:finAdded$/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* */ }   // ניקוי מה שנשמר בגרסאות קודמות
  function finAdded() { return finAddedMem; }
  function setFinAdded(l) { finAddedMem = l; }

  function monthDetails(title, items, total, sheetTotal, withSource, canDel, year) {
    const diff = sheetTotal != null && Math.abs(Math.round(total) - Math.round(sheetTotal)) > 1;
    return `<details class="card month-list"><summary>${esc(title)} - ${money(total)}</summary>
      ${diff ? `<div class="notice small">בלשונית ${year}: ${money(sheetTotal)} (ההפרש מתעדכן בעדכון הפיננסים הבא)</div>` : ''}
      ${items.length ? `<table class="mtable"><tbody>${items.map((x) => `<tr><td class="nowrap">${esc(x.date.slice(0, 5))}</td><td>${esc(x.name)}</td>${withSource ? `<td class="muted small">${esc(x.source || '')}</td>` : ''}<td class="nowrap amt">${money(x.amount)}</td>${canDel ? `<td class="nowrap">${x.app && !/^tmp-/.test(x.id) ? `<button type="button" class="icon-btn small" data-delman="${esc(x.id)}" aria-label="מחיקה" title="מחיקה">🗑</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table>` : '<div class="muted small">אין</div>'}
    </details>`;
  }

  let finView = 'cur';   // (ישן – נשאר רק בשביל הקישור לדוח החייבים)
  /** "השנה": סרגל שנים שאפשר להחליק + הסכומים של השנה שנבחרה */
  function finYearHtml(d, viewY) {
    const years = d.years || [viewY];
    const t = d.pastYear ? d.yearTotals : d.year;
    return `<div class="section-title">השנה</div>
      <div class="fin-strip years" data-strip="years">${years.map((y) => `<button type="button" class="chip ${y === viewY ? 'on' : ''}" data-fy="${y}">${y}</button>`).join('')}</div>
      ${t ? `<div class="card year-card">
        <div class="fin-line">הכנסות שנתיות <b>${money(t.income)}</b></div>
        <div class="fin-line">הוצאות שנתיות <b>${money(t.expenses)}</b></div>
        <div class="fin-line">רווח נטו שנתי <b>${money(t.net)}</b></div>
        ${finAvgHtml(d)}
        <div class="muted small">${d.pastYear ? 'כל השנה' : 'מ-1 בינואר עד היום'}</div>
      </div>` : '<div class="card muted">אין נתונים לשנה הזו</div>'}`;
  }
  /** ממוצע הכנסות חודשי – מאותו מקור כמו "הכנסות שנתיות" (עמודת "סה״כ הכנסות" בלשונית השנה), רק חודשים מלאים:
   *  השנה הנוכחית – מינואר עד החודש הקודם (החודש הנוכחי נכנס כשהוא נגמר); שנה קודמת – החודשים שיש בהם הכנסות (ליאל, 20/11/2026) */
  const HEB_MONTHS_SHORT = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'];
  function finAvgHtml(d) {
    const nowM = new Date().getMonth() + 1;
    const full = ((d.ym && d.ym.months) || []).filter((m) => typeof m.income === 'number' && (d.pastYear ? m.income > 0 : m.m < nowM));
    if (!full.length) return '';
    const avg = full.reduce((s, m) => s + m.income, 0) / full.length;
    const a = HEB_MONTHS_SHORT[full[0].m - 1], b = HEB_MONTHS_SHORT[full[full.length - 1].m - 1];
    return `<div class="fin-line">ממוצע הכנסות חודשי <b>${money(avg)}</b> <span class="muted small">(${full.length > 1 ? a + '-' + b : a})</span></div>`;
  }
  function renderFinanceEmpty(d, viewY) {
    shell('פיננסים', `<div class="card muted" style="margin-top:6px">אין נתונים לשנת ${viewY}</div>${finYearHtml(d, viewY)}`);
    bindFinNav(d);
  }
  /** לחיצות על חודש / שנה / "חזרה" */
  function bindFinNav(d) {
    $app.querySelectorAll('[data-fmm]').forEach((b) => { b.onclick = () => { finSel = Number(b.dataset.fmm); renderFinance(store.get(finKey()) || d); }; });
    $app.querySelectorAll('[data-fm="cur"]').forEach((b) => { b.onclick = () => { finSel = null; if (finYear) { finYear = null; viewFinance(); } else renderFinance(store.get('finance') || d); window.scrollTo(0, 0); }; });
    $app.querySelectorAll('[data-fy]').forEach((b) => {
      b.onclick = () => {
        const y = Number(b.dataset.fy);
        finYear = y === new Date().getFullYear() ? null : y;
        finSel = null;   // שנה קודמת נפתחת על דצמבר; השנה הנוכחית – על החודש הנוכחי
        window.scrollTo(0, 0);
        viewFinance();
      };
    });
    // הסרגלים – גלילה לפריט שנבחר
    $app.querySelectorAll('.fin-strip').forEach((s) => {   // (בעברית scrollLeft שלילי – לכן לפי מיקום יחסי)
      const sel = s.querySelector('.sel, .on'); if (!sel) return;
      const sr = s.getBoundingClientRect(), r = sel.getBoundingClientRect();
      s.scrollLeft += (r.left + r.width / 2) - (sr.left + sr.width / 2);
    });
  }
  const HEB_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

  /** שורות מידע קטנות: יתרה בעו"ש + חיוב הבא בכאל, וצפי מקארדקום לחודש הבא */
  function finInfoHtml(d) {
    const b = d.balance, f = d.forecast;
    const lines = [];
    if (b) {
      const dt = (x) => `<bdi>${esc(String(x).slice(0, 5))}</bdi>`;
      const amt = (n) => (n == null ? '—' : '₪' + Number(n).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      lines.push(`<div class="fin-info">${b.error ? '<span title="העדכון האחרון נכשל - מוצגים הערכים הקודמים">⚠️</span> ' : ''}יתרה בעו״ש${b.account ? ` <bdi>${esc(b.account)}</bdi>` : ''}: <b>${amt(b.balance)}</b>${b.asOf ? ` (נכון ל-${dt(b.asOf)})` : ''}${b.nextCharge != null ? ` · חיוב הבא בכאל: <b>${amt(b.nextCharge)}</b>${b.chargeDate ? ` ב-${dt(b.chargeDate)}` : ''}` : ''}</div>`);
    }
    if (f) {
      const mName = HEB_MONTHS[(f.month || 1) - 1];
      lines.push(f.total != null && f.items && f.items.length
        ? `<details class="fin-info fin-forecast"><summary>צפוי להיכנס מקארדקום ב${esc(mName)}: <b>₪${Number(f.total).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></summary>
            ${f.items.map((x) => `<div class="fc-row"><bdi>${esc(x.date)}</bdi><b>₪${Number(x.amount).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></div>`).join('')}</details>`
        : `<div class="fin-info">צפוי להיכנס מקארדקום ב${esc(mName)}: אין תחזית כרגע</div>`);
    }
    return lines.join('');
  }

  function renderFinance(d) {
    // נתונים שמורים משנה קודמת (1 בינואר, עד שהחדשים מגיעים): מוצגים תחת השנה שלהם, דצמבר – לא כאילו הם של השנה החדשה
    const old = !d.pastYear && d.ym && d.ym.year && d.ym.year !== new Date().getFullYear();
    const nowY = old ? d.ym.year : new Date().getFullYear(), nowM = old ? d.ym.months.length : new Date().getMonth() + 1;
    const viewY = d.pastYear ? d.year : nowY;
    // כל החודשים של השנה (שרת חדש: ym). שרת ישן: רק החודש הנוכחי והקודם.
    const all = d.ym && d.ym.months ? d.ym.months.map((m) => Object.assign({}, m, { label: m.label || HEB_MONTHS[m.m - 1] }))
      : (d.months || []).map((m, i) => Object.assign({}, m, { m: i === 0 ? nowM : nowM - 1, lists: i === 0 ? d.month : d.prevMonth }));
    if (d.noData || !all.length) return renderFinanceEmpty(d, viewY);
    const selM = finSel || (d.pastYear ? all[all.length - 1].m : nowM);
    const cur = all.find((m) => m.m === selM) || all[all.length - 1];
    const isPrev = d.pastYear || cur.m !== nowM;   // חודש שאינו הנוכחי – רק סכומים ורשימות
    const mo = all;
    const review = (d.review || []).filter((r) => !decided[r.id]);
    const pre = (t) => `<div class="pre">${esc(t)}</div>`;
    const ml = cur.lists || { income: [], expenses: [] };
    const sumOf = (a) => a.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const debts = d.summary && d.summary.debts;
    const debtItems = debts ? (debts.items || []).filter((it) => !it.key || (!it.cleared && !debtUndo[it.key])) : [];
    const added = finAdded().filter((a) => a.pending || undoLive('add', a.id));
    const anom = d.summary && d.summary.anomalies && d.summary.anomalies.items ? d.summary.anomalies : null;
    const anomItems = anom ? anom.items.filter((it) => !it.cleared && !anomUndo[it.key]) : [];
    const inv = d.summary && d.summary.invoices;
    const invItems = inv && inv.items ? inv.items.filter((it) => !it.key || (!it.cleared && !invUndo[it.key])) : [];
    shell('פיננסים', `
      <div class="fin-strip" data-strip="months">
        ${mo.slice().reverse().map((m) => `<button type="button" class="card tile fin-month ${m.m === cur.m ? 'sel' : ''}" data-fmm="${m.m}">
          <div class="lbl"><b>${esc(m.label)}</b>${!d.pastYear && !old && m.m === nowM ? ' (החודש)' : ''}${d.pastYear || old ? ' ' + viewY : ''}</div>
          <div class="fin-line">הכנסות <b>${money(m.income)}</b></div>
          <div class="fin-line">הוצאות <b>${money(m.expenses)}</b></div>
          <div class="fin-line">רווח נטו משוער <b>${money(m.net)}</b></div>
        </button>`).join('')}
      </div>
      ${isPrev ? `<div class="prev-banner"><span class="grow">מוצג הדוח של <b>${esc(cur.label)}${d.pastYear ? ' ' + viewY : ''}</b></span><button class="btn small" data-fm="cur">← חזרה ל${esc(HEB_MONTHS[nowM - 1])}${d.pastYear ? ' ' + nowY : ''}</button></div>` : ''}
      ${finInfoHtml(d)}
      <div class="row" style="align-items:center;margin-top:6px">
        <div class="muted small grow">עדכון פיננסים אחרון: ${esc(d.lastUpdate || '—')}${finSync.doneAt && !finSync.running ? ` · <b>עודכן ב-${fmtHM(finSync.doneAt)}</b>` : ''}</div>
        ${finSyncBtnHtml()}
      </div>
      ${isPrev ? `<div class="notice info small" style="margin-top:12px">"לבדיקה", דוח החייבים, החריגים והסיכום השבועי מגיעים מהעדכון השבועי האחרון, ולכן מוצגים בחודש הנוכחי.</div>` : `
      <div class="row" style="margin:14px 0 6px;align-items:center;flex-wrap:wrap;gap:6px;justify-content:flex-end">
        <button class="btn small secondary" data-act="add-income">＋ הכנסה ידנית</button>
        <button class="btn small secondary" data-act="add-expense">＋ הוצאה ידנית</button>
      </div>
      ${added.length ? `<div class="mlist">${added.map((a) => `<div class="card mrow decided"><div class="grow small">נוספה ${a.kind === 'exp' ? 'הוצאה' : 'הכנסה'} ידנית: <b>${esc(a.desc)}</b> · ${money(a.amount)}${a.pending ? ' · שומר…' : ''}</div>${a.pending ? '' : `<button class="btn small ghost" data-unadd="${esc(a.id)}">↶ ביטול</button>`}</div>`).join('')}</div>` : ''}
      <div class="section-title" style="margin:14px 0 6px">לבדיקה (${review.length})</div>
      ${(d.review || []).filter((r) => !decided[r.id] || decided[r.id].pending || undoLive('dec', r.id)).length ? `<div class="mlist">${(d.review || []).filter((r) => !decided[r.id] || decided[r.id].pending || undoLive('dec', r.id)).map((r) => {
        const dc = decided[r.id];
        return `<div class="card tx-row ${dc ? 'decided' : ''}" data-rid="${esc(r.id)}">
          <div class="tx-top"><b class="grow">${r.bit ? '<span class="pill">ביט</span> ' : ''}${esc(r.desc)}</b><b class="ltr-text">₪${esc(r.amount)}</b></div>
          <div class="tx-bottom">
            <span class="muted small grow">${esc(r.date)} · ${esc(r.source)} · ${esc(r.type)}</span>
            ${dc ? `<span class="small">${dc.business ? '✅ עסקי' + (dc.cat ? ' · ' + esc(dc.cat) : '') : '❌ פרטי'}</span><button class="btn small ghost" data-undo>ביטול</button>`
              : '<button class="btn small" data-biz="1">✅ עסקי</button><button class="btn small danger" data-biz="0">❌ פרטי</button>'}
          </div>
        </div>`;
      }).join('')}</div>` : '<div class="card muted">אין תנועות לבדיקה 🎉</div>'}
      ${debts ? `<div class="section-title">🔴 ${esc(debts.title)}</div><div class="card debts">
        ${Object.keys(debtUndo).filter((k) => undoLive('debt', k)).map((k) => `<div class="debt-row decided"><span class="grow small">נוקה: ${esc(debtUndo[k].name)} · ${money(debtUndo[k].amount)}</span><button class="btn small ghost" data-undebt="${esc(k)}">↶ ביטול</button></div>`).join('')}
        ${debtItems.map((it) => it.head ? `<div class="debt-head">${esc(it.head)}${it.note ? ` <span class="debt-note${/^⚠️/.test(it.note) ? ' warn' : ''}">${esc(it.note)}</span>` : ''}</div>`
          : it.key ? `<div class="debt-row" data-debt="${esc(it.key)}"><span class="grow"><b>${esc(it.name)}</b> · ${money(it.amount)} · ${esc(it.date)}${it.extra ? `<div class="muted small">${esc(it.extra)}</div>` : ''}</span><button class="btn small ghost" data-clear>נקה</button></div>`
          : `<div class="small">${esc(it.text)}</div>`).join('')}
      </div>` : ''}
      ${anom ? `<div class="section-title">⚠️ ${esc(anom.title)}</div><div class="card debts">
        ${Object.keys(anomUndo).filter((k) => undoLive('anom', k)).map((k) => `<div class="debt-row decided"><span class="grow small">נוקה: ${esc(anomUndo[k].text)}</span><button class="btn small ghost" data-unanom="${esc(k)}">↶ ביטול</button></div>`).join('')}
        ${anomItems.length ? anomItems.map((it) => `<div class="debt-row" data-anom="${esc(it.key)}"><span class="grow small">${esc(it.text)}</span><button class="btn small ghost" data-clear>נקה</button></div>`).join('') : (Object.keys(anomUndo).some((k) => undoLive('anom', k)) ? '' : '<div class="muted small">אין חריגים</div>')}
      </div>` : ''}
      ${inv ? `<div class="section-title">🧾 ${esc(inv.title)}</div>${inv.items ? `<div class="card debts">
        ${Object.keys(invUndo).filter((k) => undoLive('inv', k)).map((k) => `<div class="debt-row decided"><span class="grow small">נוקה: ${esc(invUndo[k].text)}</span><button class="btn small ghost" data-uninv="${esc(k)}">↶ ביטול</button></div>`).join('')}
        ${invItems.length ? invItems.map((it, i) => it.head ? (invItems.slice(i + 1).some((x) => x.key) && !(invItems[i + 1] || {}).head ? `<div class="debt-head">${esc(it.head)}</div>` : '')
          : it.key ? `<div class="debt-row" data-inv="${esc(it.key)}"><span class="grow small">${esc(it.text)}</span><button class="btn small ghost" data-clear>נקה</button></div>`
          : `<div class="small">${esc(it.text)}</div>`).join('') : ''}
        ${!invItems.some((x) => x.key) && !invItems.some((x) => !x.head && !x.key) ? (Object.keys(invUndo).some((k) => undoLive('inv', k)) ? '' : '<div class="muted small">הכל תואם ✅</div>') : ''}
      </div>` : `<div class="card">${pre(inv.body)}</div>`}` : ''}`}
      <div class="section-title">${isPrev ? esc(cur.label) : 'החודש'}</div>
      ${monthDetails(isPrev ? 'הכנסות ' + cur.label : 'הכנסות החודש', ml.income, sumOf(ml.income), cur ? cur.income : null, true, !isPrev && ml.income.some((x) => x.app), viewY)}
      ${monthDetails(isPrev ? 'הוצאות ' + cur.label : 'הוצאות החודש', ml.expenses, sumOf(ml.expenses), cur ? cur.expenses : null, false, !isPrev && ml.expenses.some((x) => x.app), viewY)}
      ${!isPrev && d.summary && d.summary.text ? `<details class="card"><summary>הצגת הסיכום המלא${d.summary.at ? ` · ${esc(d.summary.at)}` : ''}</summary>${pre(d.summary.text)}</details>` : ''}
      ${finYearHtml(d, viewY)}
      ${d.fixed ? `<div class="section-title">נספחים</div>
      <details class="card month-list"><summary>הוצאות קבועות${d.fixed.total ? ` - ₪${esc(d.fixed.total)}` : ''}</summary>
        <table class="mtable"><thead><tr><th>שם</th><th>חודש קודם</th><th>תדירות</th><th>חיוב אחרון</th></tr></thead><tbody>
        ${d.fixed.items.map((x) => `<tr><td>${esc(x.name)}</td><td class="nowrap amt">${x.amount && x.amount !== '-' ? '₪' + esc(x.amount) : '—'}</td><td class="small">${esc(x.freq)}</td><td class="nowrap small">${esc(x.last)}</td></tr>`).join('')}
        ${d.fixed.total ? `<tr class="total"><td><b>סה״כ</b></td><td class="nowrap amt">₪${esc(d.fixed.total)}</td><td></td><td></td></tr>` : ''}
        </tbody></table>
      </details>` : ''}`);
    bindFinNav(d);
    const ai = $app.querySelector('[data-act="add-income"]'); if (ai) ai.onclick = () => openManualTx('inc');
    const ae = $app.querySelector('[data-act="add-expense"]'); if (ae) ae.onclick = () => openManualTx('exp');
    bindReminders();
    $app.querySelectorAll('[data-rid]').forEach((row) => {
      const r = (d.review || []).find((x) => x.id === row.dataset.rid);
      row.querySelectorAll('[data-biz]').forEach((b) => {
        b.onclick = () => {
          const biz = b.dataset.biz === '1';
          // ביט – הוצאה עסקית: בוחרים קטגוריה (ברירת מחדל "שיווק - תוכן")
          if (biz && r.bit && r.type !== 'הכנסה') return pickBitCat(r);
          decideTx(r, biz);
        };
      });
      const u = row.querySelector('[data-undo]');
      if (u) u.onclick = () => undoDecide(r);
    });
    $app.querySelectorAll('[data-debt] [data-clear]').forEach((b) => {
      b.onclick = () => clearDebt(debtItems.find((x) => x.key === b.closest('[data-debt]').dataset.debt));
    });
    $app.querySelectorAll('[data-undebt]').forEach((b) => { b.onclick = () => unclearDebt(b.dataset.undebt); });
    $app.querySelectorAll('[data-anom] [data-clear]').forEach((b) => { b.onclick = () => clearAnom(anomItems.find((x) => x.key === b.closest('[data-anom]').dataset.anom), true); });
    $app.querySelectorAll('[data-unanom]').forEach((b) => { b.onclick = () => clearAnom(anomUndo[b.dataset.unanom], false); });
    $app.querySelectorAll('[data-inv] [data-clear]').forEach((b) => { b.onclick = () => clearInv(invItems.find((x) => x.key === b.closest('[data-inv]').dataset.inv), true); });
    $app.querySelectorAll('[data-uninv]').forEach((b) => { b.onclick = () => clearInv(invUndo[b.dataset.uninv], false); });
    $app.querySelectorAll('[data-unadd]').forEach((b) => { b.onclick = () => undoManualTx(b.dataset.unadd); });
    const fsb = $app.querySelector('[data-act="fin-sync"]'); if (fsb) fsb.onclick = (ev) => { ev.preventDefault(); startFinSync(); };
    finSyncResume();
    $app.querySelectorAll('[data-delman]').forEach((b) => { b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); const id = b.dataset.delman; const it = ml.income.find((x) => x.id === id) || ml.expenses.find((x) => x.id === id); if (it) undoManualTx(id, { kind: ml.expenses.includes(it) ? 'exp' : 'inc', desc: it.name, amount: it.amount }); }; });
  }

  const BIT_EXPENSE_CATS = ['שיווק - תוכן', 'שיווק - פרסום ממומן', 'שיווק - לידים', 'תוכנות ומנויים', 'ציוד', 'תקשורת', 'רואה חשבון', 'שכר', 'עמלות סליקה'];
  function pickBitCat(r) {
    const sh = openSheet(`
      <div class="row"><b class="grow">ביט עסקי - קטגוריה</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="small">${esc(r.desc)} · ₪${esc(r.amount)} · ${esc(r.date)}</div>
      <div class="field"><label for="bc-cat">קטגוריה</label><select id="bc-cat">${BIT_EXPENSE_CATS.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>
      <div class="muted small">החלטה חד-פעמית לשורה הזו - לא הופכת לכלל.</div>
      <button class="btn" data-save>✅ עסקי</button>`);
    sh.el.querySelector('[data-save]').onclick = () => { const cat = sh.el.querySelector('#bc-cat').value; sh.close(); decideTx(r, true, cat); };
  }
  function decideTx(r, business, cat) {
    decided[r.id] = { business, cat: cat || (business && r.bit && r.type === 'הכנסה' ? 'הכנסות ביט' : ''), pending: true };
    redrawStage2();
    sendWrite('finDecide', Object.assign({ id: r.id, business }, cat ? { cat } : {})).then((res) => {
      decided[r.id] = { business, cat: decided[r.id] && decided[r.id].cat, undo: res.undo };
      undoMark('dec', r.id); redrawStage2();
      toast(business ? `✅ עסקי - ${r.desc}` : `❌ פרטי - ${r.desc}`);
      markDerivedStale();
    }).catch((e) => { delete decided[r.id]; redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }
  function undoDecide(r) {
    const dc = decided[r.id];
    if (!dc || !dc.undo) return toast('רגע, עוד נשמר…');
    delete decided[r.id];
    redrawStage2();
    sendWrite('finDecide', { id: r.id, undo: dc.undo }).then(() => { toast('בוטל ✓ - חזר ל"לבדיקה"'); markDerivedStale(); })
      .catch((e) => { decided[r.id] = dc; redrawStage2(); toast('הביטול לא בוצע: ' + e.message, true); });
  }

  const invUndo = {};   // key → שורת התאמת חשבוניות שנוקתה (להצגת ↶)
  function clearInv(it, clear) {
    if (!it) return;
    const set = (v) => patchStore('finance', (dd) => { const x = dd.summary && dd.summary.invoices && (dd.summary.invoices.items || []).find((y) => y.key === it.key); if (x) x.cleared = v; });
    if (clear) { invUndo[it.key] = it; undoMark('inv', it.key); } else delete invUndo[it.key];
    set(clear); redrawStage2();
    sendWrite('invClear', { key: it.key, undo: !clear }).then(() => toast(clear ? 'נוקה ✓ - לא יוצג שוב' : '↶ חזר לרשימה'))
      .catch((e) => { if (clear) delete invUndo[it.key]; else invUndo[it.key] = it; set(!clear); redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }
  const anomUndo = {};   // key → חריג שנוקה (להצגת ↶)
  function clearAnom(it, clear) {
    if (!it) return;
    const set = (v) => patchStore('finance', (dd) => { const x = dd.summary && dd.summary.anomalies && (dd.summary.anomalies.items || []).find((y) => y.key === it.key); if (x) x.cleared = v; });
    if (clear) { anomUndo[it.key] = it; undoMark('anom', it.key); } else delete anomUndo[it.key];
    set(clear); redrawStage2();
    sendWrite('anomClear', { key: it.key, undo: !clear }).then(() => toast(clear ? 'נוקה ✓ - לא יוצג שוב' : '↶ חזר לרשימה'))
      .catch((e) => { if (clear) delete anomUndo[it.key]; else anomUndo[it.key] = it; set(!clear); redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }
  function setDebtCleared(key, val) {
    patchStore('finance', (dd) => { const it = dd.summary && dd.summary.debts && dd.summary.debts.items.find((x) => x.key === key); if (it) it.cleared = val; });
  }
  function clearDebt(it) {
    if (!it) return;
    debtUndo[it.key] = it; undoMark('debt', it.key); setDebtCleared(it.key, true); redrawStage2();
    sendWrite('debtClear', { type: it.type, name: it.name, amount: it.amount, date: it.date, extra: it.extra || '' }).then(() => toast('נוקה ✓ - לא יופיע שוב בסיכום'))
      .catch((e) => { delete debtUndo[it.key]; setDebtCleared(it.key, false); redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }
  function unclearDebt(key) {
    const it = debtUndo[key];
    if (!it) return;
    delete debtUndo[key]; setDebtCleared(key, false); redrawStage2();
    sendWrite('debtClear', { type: it.type, name: it.name, amount: it.amount, date: it.date, extra: it.extra || '', undo: true }).then(() => toast('↶ חזר לדוח'))
      .catch((e) => { debtUndo[key] = it; setDebtCleared(key, true); redrawStage2(); toast('לא בוצע: ' + e.message, true); });
  }

  // ---------- תזכורות: בפיננסים (ליאל) ובבית (אישית לכל משתמש) ----------
  // ידניות בלבד. נשמרות בלשונית מערכת מוסתרת. כל פעולה – בתור השמירות וב-↶/↷.
  // scope: 'fin' = פיננסים (תאריך; התראה יום לפני ב-15:00) · 'home' = בית (תאריך ו/או שעה)
  const REM_ACTIVE = 'פעיל';
  const REM_STORE = { fin: 'finance', home: 'home' };
  const remIso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  /** מתי ההתראה (כמו בשרת) – למיון ולסימון אדום מיידי */
  function remFireLocal(r, scope) {
    if (!r.date) return null;
    const [y, m, d] = r.date.split('-').map(Number);
    if (scope === 'home' && r.time) { const [hh, mm] = r.time.split(':').map(Number); return new Date(y, m - 1, d, hh, mm).getTime(); }
    return new Date(y, m - 1, d - 1, scope === 'home' ? 18 : 15, 0).getTime();
  }
  /**
   * שכבת "פעולות מקומיות" (כמו בתזכורות של האייפון): כל פעולה על תזכורת נרשמת כאן ומוחלת על כל ציור,
   * מעל מה שהגיע מהשרת – עד שהשרת אישר, ועוד 2 דקות (רענון שיצא לפני האישור יכול להחזיר רשימה ישנה).
   * בלי זה, רענון ברקע של הבית/הפיננסים דרס את השינוי, ותזכורת שנמחקה חזרה לשנייה.
   */
  const REM_GRACE_MS = 120000;
  // נשמר גם במכשיר – כך שאחרי סגירה ופתיחה (כשהפעולה עוד בתור) הפריט לא "חוזר"
  let remOverlay = null;
  function remOv() { if (!remOverlay) { try { remOverlay = JSON.parse(LS.get('lf_rem_overlay') || 'null'); } catch (e) { remOverlay = null; } remOverlay = remOverlay || { fin: {}, home: {} }; } return remOverlay; }
  function remQueued(id) { return obAll().some((x) => obRemId(x) === id); }
  function remSaveOv() { try { LS.set('lf_rem_overlay', JSON.stringify(remOv())); } catch (e) { /* */ } }
  function remMark(scope, id, st) { remOv()[scope][id] = { st: st, at: Date.now(), ok: 0 }; remSaveOv(); }
  function remConfirm(scope, id) { const o = remOv()[scope] && remOv()[scope][id]; if (o) { o.ok = Date.now(); remSaveOv(); } }
  /** הרשימה כפי שהמסך צריך להראות: מהשרת + הפעולות המקומיות */
  function remView(list, scope) {
    const out = (list || []).map((r) => Object.assign({}, r));
    const ov = remOv()[scope] || {};
    Object.keys(ov).forEach((id) => {
      const o = ov[id];
      // לא אושר: נשאר כל עוד יש בתור פעולה על התזכורת הזו (גם ימים בלי חיבור); בלי תור – עד יום (ביטחון)
      if ((o.ok && Date.now() - o.ok > REM_GRACE_MS) || (!o.ok && Date.now() - o.at > 864e5 && !remQueued(id))) { delete ov[id]; return; }
      const i = out.findIndex((r) => r.id === id);
      if (!o.st || o.st.status !== REM_ACTIVE) { if (i >= 0) out.splice(i, 1); return; }
      const cur = i >= 0 ? out[i] : null;
      const r = cur || { id, created: o.at };
      const moved = !cur || r.date !== o.st.date || (r.time || '') !== (o.st.time || '');
      Object.assign(r, { text: o.st.text, date: o.st.date, time: o.st.time || '' });
      if (o.st.cat !== undefined) r.cat = o.st.cat;
      if (moved) { r.fireAt = remFireLocal(r, scope); r.alerted = scope === 'home' && r.fireAt != null && r.fireAt <= Date.now() ? true : (cur && !moved ? cur.alerted : false); }
      if (!cur) out.push(r);
    });
    return out;
  }
  function remSorted(list, scope) {
    if (scope === 'home') {   // הקרוב ביותר בזמן למעלה; בלי מועד – בסוף (החדשה ראשונה)
      const t = (r) => (r.fireAt != null ? r.fireAt : remFireLocal(r, scope));
      const withT = list.filter((r) => t(r) != null).sort((a, b) => t(a) - t(b));
      const noT = list.filter((r) => t(r) == null).sort((a, b) => (b.created || 0) - (a.created || 0));
      return withT.concat(noT);
    }
    const withD = list.filter((r) => r.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (b.created || 0) - (a.created || 0)));
    const noD = list.filter((r) => !r.date).sort((a, b) => (b.created || 0) - (a.created || 0));
    return withD.concat(noD);
  }
  // ---------- קטגוריות של תזכורות בבית (כמו ברשימות של האייפון) ----------
  // ברירת המחדל ("תזכורות", כחולה) תמיד פתוחה למעלה; השאר – תפריטים נפתחים (סגורים כברירת מחדל). "כל התזכורות" פותח את כולן.
  const REM_COLORS = { blue: ['כחול', '0, 79, 153'], green: ['ירוק', '46, 140, 70'], yellow: ['צהוב', '214, 170, 0'], orange: ['כתום', '230, 120, 20'],
    red: ['אדום', '198, 40, 40'], purple: ['סגול', '120, 70, 170'], gray: ['אפור', '110, 117, 125'], beige: ['בז׳', '196, 164, 120'] };
  const remRgb = (c) => (REM_COLORS[c] || REM_COLORS.blue)[1];
  let remAllMode = false;
  const remCatOpen = {};   // קטגוריה → פתוחה (לזמן שהאפליקציה פתוחה)
  let catOverlay = null;
  function catOv() { if (!catOverlay) { try { catOverlay = JSON.parse(LS.get('lf_remcat_ov') || 'null'); } catch (e) { catOverlay = null; } catOverlay = catOverlay || {}; } return catOverlay; }
  function catSaveOv() { try { LS.set('lf_remcat_ov', JSON.stringify(catOv())); } catch (e) { /* */ } }
  function catConfirm(id) { const o = catOv()[id]; if (o) { o.ok = Date.now(); catSaveOv(); } }
  /** הקטגוריות כפי שהמסך צריך להראות: ברירת המחדל (id ריק) ראשונה, אחריה לפי הסדר */
  function remCats(d) {
    const byId = {};
    ((d && d.remCats) || []).forEach((c) => { byId[c.id] = Object.assign({}, c); });
    const ov = catOv();
    Object.keys(ov).forEach((id) => {
      const o = ov[id];
      if ((o.ok && Date.now() - o.ok > REM_GRACE_MS) || (!o.ok && Date.now() - o.at > 864e5 && !remQueued(id))) { delete ov[id]; return; }
      if (o.st.deleted) delete byId[id]; else byId[id] = Object.assign(byId[id] || { id, order: o.at }, o.st);
    });
    const def = byId.default || {};
    delete byId.default;
    return [{ id: '', name: def.name || 'תזכורות', color: def.color || 'blue' }]
      .concat(Object.values(byId).sort((a, b) => (a.order || 0) - (b.order || 0)));
  }
  function remRowHtml(r, scope, today) {
    const past = r.date && r.date < today && !r.alerted;
    return `
        <div class="rem-swipe ${r.alerted ? 'alerted' : ''}" data-rem="${esc(r.id)}" data-scope="${scope}">
          <button type="button" class="rem-del-bg" data-rem-del tabindex="-1">מחק</button>
          <div class="rem-row">
            <div class="grow rem-main"><div class="rem-text">${esc(r.text)}</div>${r.date ? `<div class="rem-date ${past ? 'past' : ''}">${esc(fmtIso(r.date))}${r.time ? ' · ' + esc(r.time) : ''}${past ? ' · עבר' : ''}</div>` : ''}</div>
            ${scope === 'home' && remAlarmOn(r) ? `<a class="rem-btn rem-alarm" href="${esc(remAlarmUrl(r))}" aria-label="שעון מעורר" title="שעון מעורר (קיצור הדרך Liel Alarm)">⏰</a>` : ''}
            ${scope === 'home' && remCanCal() ? `<button type="button" class="rem-btn rem-calbtn ${r.cal ? 'on' : ''}" data-rem-cal aria-pressed="${!!r.cal}" aria-label="${r.cal ? 'ביומן - להסיר מהיומן' : 'הוספה ליומן'}" title="${r.cal ? 'ביומן - לחיצה מסירה' : 'הוספה ליומן'}">📅</button>` : ''}
            <button type="button" class="rem-btn rem-hover-del" data-rem-del aria-label="מחיקה" title="מחיקה">🗑</button>
            <button type="button" class="rem-btn" data-rem-edit aria-label="עריכה" title="עריכה">✎</button>
            <button type="button" class="rem-btn" data-rem-done aria-label="בוצע" title="בוצע">✓</button>
          </div>
        </div>`;
  }
  function remHomeHtml(d) {
    const list = remSorted(remView(d.reminders || [], 'home'), 'home');
    remAlarmTick(list);
    const today = isoToday();
    const cats = remCats(d);
    const known = {}; cats.forEach((c) => { known[c.id] = 1; });
    const catOf = (r) => (r.cat && known[r.cat] ? r.cat : '');   // קטגוריה שנמחקה / לא מוכרת → ברירת המחדל
    const block = (c, i) => {
      const items = list.filter((r) => catOf(r) === c.id);
      const open = i === 0 || remAllMode || !!remCatOpen[c.id];
      const head = `<span class="rem-dot" aria-hidden="true"></span><b class="grow rem-cat-name">${esc(c.name)}${items.length ? ` (${items.length})` : ''}</b>
          <button type="button" class="rem-btn" data-cat-edit="${esc(c.id)}" aria-label="שם וצבע - ${esc(c.name)}" title="שם וצבע">✎</button>
          <button type="button" class="btn small secondary" data-act="rem-add" data-scope="home" data-cat="${esc(c.id)}">＋ תזכורת</button>`;
      const body = `<div class="rem-list">${items.length ? items.map((r) => remRowHtml(r, 'home', today)).join('') : '<div class="muted small">אין תזכורות</div>'}</div>`;
      if (i === 0) return `<div class="rem-cat main" style="--rc:${remRgb(c.color)}"><div class="rem-cat-head">${head}</div>${body}</div>`;
      return `<details class="rem-cat" data-cat="${esc(c.id)}" style="--rc:${remRgb(c.color)}" ${open ? 'open' : ''}><summary class="rem-cat-head"><span class="rem-caret" aria-hidden="true">▸</span>${head}</summary>${body}</details>`;
    };
    return `<div class="rem-top">
        ${cats.length > 1 ? `<button type="button" class="chip rem-all ${remAllMode ? 'on' : ''}" data-act="rem-all">כל התזכורות (${list.length})</button>` : ''}
        <span class="grow"></span>
        <button type="button" class="btn small secondary" data-act="rem-cat-add">＋ קטגוריה</button>
      </div>
      ${cats.map(block).join('')}`;
  }
  /** עריכת קטגוריה (שם + צבע); id ריק = ברירת המחדל; null = חדשה */
  function openRemCat(id) {
    const d = store.get('home') || {};
    const cats = remCats(d);
    const c = id == null ? null : cats.find((x) => x.id === id);
    const isDef = c && c.id === '';
    let color = c ? c.color : 'green';
    const sh = openSheet(`
      <div class="row"><b class="grow">${c ? 'קטגוריה - שם וצבע' : 'קטגוריה חדשה'}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="rc-name">שם</label><input id="rc-name" maxlength="40" value="${c ? esc(c.name) : ''}" placeholder="למשל: בית, עבודה, קניות"></div>
      <div class="field"><label>צבע</label><div class="rc-colors" role="radiogroup">${Object.keys(REM_COLORS).map((k) =>
        `<button type="button" class="rc-swatch ${k === color ? 'on' : ''}" data-color="${k}" role="radio" aria-checked="${k === color}" aria-label="${REM_COLORS[k][0]}" title="${REM_COLORS[k][0]}" style="--rc:${REM_COLORS[k][1]}"></button>`).join('')}</div></div>
      <div class="notice small" id="rc-warn" hidden></div>
      <button class="btn" data-save>${c ? 'שמירה' : 'הוספה'}</button>
      ${c && !isDef ? '<button class="btn danger" data-del style="margin-top:8px">מחיקת הקטגוריה</button>' : ''}`);
    const $ = (q) => sh.el.querySelector(q);
    setTimeout(() => $('#rc-name').focus(), 50);
    sh.el.querySelectorAll('.rc-swatch').forEach((b) => { b.onclick = () => {
      color = b.dataset.color;
      sh.el.querySelectorAll('.rc-swatch').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
    }; });
    $('[data-save]').onclick = () => {
      const name = $('#rc-name').value.trim();
      if (!name) { const w = $('#rc-warn'); w.hidden = false; w.textContent = 'חסר שם'; return; }
      sh.close();
      if (c) {
        if (name === c.name && color === c.color) return;
        const cid = isDef ? 'default' : c.id;
        catOp('remCatSave', { id: cid, name, color }, cid, { name, color }, 'שינוי קטגוריה');
      } else {
        const nid = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        catOp('remCatSave', { newId: nid, name, color, order: Date.now() }, nid, { name, color, order: Date.now() }, 'קטגוריה חדשה');
        remCatOpen[nid] = true;
      }
    };
    const del = $('[data-del]');
    if (del) del.onclick = () => {
      const n = remView((d.reminders || []), 'home').filter((r) => r.cat === c.id).length;
      if (!confirm(`למחוק את הקטגוריה "${c.name}"?` + (n ? `\n${n} התזכורות שבה יעברו ל"${cats[0].name}". אף תזכורת לא תימחק.` : ''))) return;
      sh.close();
      catOp('remCatDelete', { id: c.id }, c.id, { deleted: true }, 'מחיקת קטגוריה');
    };
  }
  /** פעולה על קטגוריה: מיד במסך ובמכשיר, לשרת דרך התור (גם בלי חיבור – נשלחת לפי הסדר כשיש) */
  function catOp(action, params, id, st, desc) {
    catOv()[id] = { st, at: Date.now(), ok: 0 }; catSaveOv(); redrawHome();
    const opId = newOpId();
    const p = Object.assign({}, params, { opId });
    obAdd({ opId, action, desc: desc + ' - ' + String(st.name || '').slice(0, 40), at: Date.now(), params: p });
    syncStart();
    undoChain = undoChain.then(async () => {
      try {
        if (offlineNow() || obEarlierRem(opId)) { if (offlineNow()) savedOffline(); kickSync(); return; }
        await remSend(action, p);
        obRemove(opId); catConfirm(id);
      } catch (e) {
        if (!e.code || e.code === 'BUSY') { if (e.code === 'BUSY') busyQueued(); else savedOffline(); return; }
        if (e.code !== 'AUTH') obRemove(opId);
        delete catOv()[id]; catSaveOv(); redrawHome();
        if (e.code !== 'AUTH') remFailNotice(desc, st.name, e.message);
      } finally { syncEnd(); }
    });
  }
  function remSectionHtml(d, scope) {
    scope = scope || 'fin';
    if (scope === 'home') return remHomeHtml(d);
    const list = remSorted(remView(d.reminders || [], scope), scope);
    const today = isoToday();
    if (scope === 'home') remAlarmTick(list);
    return `<div class="row" style="margin:14px 0 6px;align-items:center">
        <div class="section-title grow" style="margin:0">תזכורות${list.length ? ` (${list.length})` : ''}</div>
        <button class="btn small secondary" data-act="rem-add" data-scope="${scope}">＋ תזכורת</button>
      </div>
      <div class="rem-list">${list.length ? list.map((r) => {
        const past = r.date && r.date < today && !r.alerted;
        return `
        <div class="rem-swipe ${r.alerted ? 'alerted' : ''}" data-rem="${esc(r.id)}" data-scope="${scope}">
          <button type="button" class="rem-del-bg" data-rem-del tabindex="-1">מחק</button>
          <div class="rem-row">
            <div class="grow rem-main"><div class="rem-text">${esc(r.text)}</div>${r.date ? `<div class="rem-date ${past ? 'past' : ''}">${esc(fmtIso(r.date))}${r.time ? ' · ' + esc(r.time) : ''}${past ? ' · עבר' : ''}</div>` : ''}</div>
            ${scope === 'home' && remAlarmOn(r) ? `<a class="rem-btn rem-alarm" href="${esc(remAlarmUrl(r))}" aria-label="שעון מעורר" title="שעון מעורר (קיצור הדרך Liel Alarm)">⏰</a>` : ''}
            <button type="button" class="rem-btn rem-hover-del" data-rem-del aria-label="מחיקה" title="מחיקה">🗑</button>
            <button type="button" class="rem-btn" data-rem-edit aria-label="עריכה" title="עריכה">✎</button>
            <button type="button" class="rem-btn" data-rem-done aria-label="בוצע" title="בוצע">✓</button>
          </div>
        </div>`;
      }).join('') : '<div class="muted small">אין תזכורות</div>'}</div>`;
  }
  // ⏰ רק כשהמועד בעוד פחות מ-24 שעות (שעון מעורר באייפון מצלצל בפעם הקרובה של השעה, בלי תאריך)
  const REM_ALARM_WIN = 864e5;
  function remAlarmAt(r) { return r.time ? (r.fireAt != null ? r.fireAt : remFireLocal(r, 'home')) : null; }
  function remAlarmOn(r) { const t = remAlarmAt(r), now = Date.now(); return t != null && t > now && t - now < REM_ALARM_WIN; }
  /** ציור מחדש בגבול הבא (כניסה לחלון / מועד שעבר) – כדי שהכפתור יופיע וייעלם לבד */
  let remAlarmTimer = 0;
  function remAlarmTick(list) {
    clearTimeout(remAlarmTimer);
    const now = Date.now();
    let next = 0;
    list.forEach((r) => {
      const t = remAlarmAt(r);
      if (t == null || t <= now) return;
      const b = t - now < REM_ALARM_WIN ? t : t - REM_ALARM_WIN;
      if (!next || b < next) next = b;
    });
    if (next) remAlarmTimer = setTimeout(redrawHome, Math.min(next - now + 1000, 2147483000));
  }
  /** ⏰ שעון מעורר: מריץ את קיצור הדרך "Liel Alarm" באייפון (שעה|שם), שיוצר שעון מעורר וחוזר לאפליקציה */
  function remAlarmUrl(r) {
    const back = location.origin + location.pathname + '#/home';
    const input = r.time + '|' + String(r.text).replace(/\|/g, ' ').slice(0, 80);
    return 'shortcuts://x-callback-url/run-shortcut?name=' + encodeURIComponent('Liel Alarm') + '&input=text&text=' + encodeURIComponent(input) +
      '&x-success=' + encodeURIComponent(back) + '&x-cancel=' + encodeURIComponent(back) + '&x-error=' + encodeURIComponent(back);
  }
  function remFind(id, scope) { scope = scope || 'fin'; const d = store.get(REM_STORE[scope]); return d ? remView(d.reminders || [], scope).find((r) => r.id === id) : null; }
  function remStateOf(r) { return r ? { text: r.text, date: r.date || '', time: r.time || '', status: REM_ACTIVE, cat: r.cat || '', cal: !!r.cal } : null; }
  /** "הוספה ליומן" נכשלה בשרת – התזכורת עצמה נשמרה */
  function calErrNotice(d) {
    if (d && d.calError) toast('התזכורת נשמרה · ההוספה ליומן נכשלה', true);
    // האירוע נמחק ידנית ביומן → השרת כיבה את "ביומן" (בשקט, בלי שגיאה). הסנכרון הוא רק מהאפליקציה ליומן.
    const id = d && d.calOff && (d.reminder ? d.reminder.id : d.remId);
    if (id) { patchStore('home', (f) => { const r = (f.reminders || []).find((x) => x.id === id); if (r) r.cal = false; }); redrawHome(); }
  }
  /** "הוספה ליומן" – רק ליאל (לא שי, לא במצב "כמו שי") */
  function remCanCal() { return isAdmin() && !state.viewAs; }
  /** השעה העגולה הבאה (תאריך + שעה) – ברירת המחדל בבחירת מועד ליומן */
  function nextRoundHour() { const d = new Date(Date.now() + 36e5); d.setMinutes(0, 0, 0); return { date: remIso(d), time: p2(d.getHours()) + ':00' }; }
  /** תזכורת בלי שעה: קודם בוחרים מתי. onPick(date, time); סגירה בלי בחירה – onCancel (לא קורה כלום) */
  function openCalPick(curDate, onPick, onCancel) {
    const def = nextRoundHour();
    const sh = openSheet(`
      <div class="row"><b class="grow">📅 הוספה ליומן - מתי?</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="row">
        <div class="field grow"><label for="cp-date">תאריך</label><input id="cp-date" type="date" value="${esc(curDate || def.date)}"></div>
        <div class="field grow"><label for="cp-time">שעה</label><input id="cp-time" type="time" value="${esc(def.time)}"></div>
      </div>
      <div class="notice small" id="cp-warn" hidden></div>
      <button class="btn" data-ok>הוספה ליומן</button>`);
    const $ = (q) => sh.el.querySelector(q);
    let picked = false;
    const obs = new MutationObserver(() => { if (!sh.el.isConnected) { obs.disconnect(); if (!picked && onCancel) onCancel(); } });
    obs.observe(document.body, { childList: true });
    $('[data-ok]').onclick = () => {
      const date = $('#cp-date').value, time = $('#cp-time').value;
      if (!date || !time) { const w = $('#cp-warn'); w.hidden = false; w.textContent = 'בחר תאריך ושעה'; return; }
      picked = true; sh.close(); onPick(date, time);
    };
  }
  /** 📅 בשורה: מדליק / מכבה – אותה שמירה בדיוק כמו התיבה בחלון (אותו סנכרון ואותו ↶) */
  function remCalToggle(id) {
    const r = remFind(id, 'home'); if (!r || !remCanCal()) return;
    const save = (date, time, cal) => {
      remOp('reminderSave', { id: r.id, text: r.text, date, time, cat: r.cat || '', cal }, r.id, remStateOf(r),
        Object.assign({ text: r.text, date, time, status: REM_ACTIVE, cat: r.cat || '', cal }), cal ? 'הוספה ליומן' : 'הסרה מהיומן', 'home');
      toast(cal ? '📅 נוסף ליומן · ↶ לביטול' : 'הוסר מהיומן · ↶ לביטול');
    };
    if (r.cal) return save(r.date || '', r.time || '', false);
    if (r.time && r.date) return save(r.date, r.time, true);
    openCalPick(r.date, (date, time) => save(date, time, true));
  }
  /** מחיל מצב של תזכורת במסך (null / לא פעיל = יורדת מהרשימה) */
  function remApply(id, st, scope) {
    scope = scope || 'fin';
    remMark(scope, id, st);
    patchStore(REM_STORE[scope], (d) => {
      d.reminders = d.reminders || [];
      const i = d.reminders.findIndex((r) => r.id === id);
      if (!st || st.status !== REM_ACTIVE) { if (i >= 0) d.reminders.splice(i, 1); return; }
      let r = d.reminders[i];
      if (!r) { r = { id, created: Date.now() }; d.reminders.push(r); }
      if (r.date !== st.date || (r.time || '') !== (st.time || '')) r.alerted = false;
      Object.assign(r, { text: st.text, date: st.date, time: st.time || '' });
      if (st.cat !== undefined) r.cat = st.cat;
      if (st.cal !== undefined) r.cal = !!st.cal;
      r.fireAt = remFireLocal(r, scope);
      // בבית: תזכורת שזמנה כבר עבר – אדומה מיד (בלי Push)
      if (scope === 'home' && r.fireAt != null && r.fireAt <= Date.now()) r.alerted = true;
    });
  }
  function remLocal(e) {
    remApply(e.id, e.before, e.scope);
    return { back: { kind: 'rem', id: e.id, scope: e.scope, before: e.after, after: e.before, desc: e.desc } };
  }
  /** פעולה על תזכורת: מיד במסך, ↶ מקומי, ובשרת דרך התור (לפי הסדר, כמו ↶/↷) */
  function remOp(action, params, id, before, after, desc, scope) {
    scope = scope || 'fin';
    const entry = { kind: 'rem', id, scope, before, after, desc };
    remApply(id, after, scope); redrawStage2(); if (scope === 'home') redrawHome();
    pushUndoLocal(entry); clearRedoLocal();
    state.undoCount++; state.redoCount = 0; updateUndoBtn();
    const opId = newOpId();
    const p = Object.assign({}, params, { opId }, scope === 'home' ? { list: 'home' } : {});
    obAdd({ opId, action, desc: desc + ' - ' + String((after || before || {}).text || '').slice(0, 40), at: Date.now(), params: p });
    syncStart();
    undoChain = undoChain.then(async () => {
      try {
        // בלי חיבור, או שיש לפניה בתור פעולות על תזכורות שעוד לא נשלחו: נשארת בתור (על המסך ובמכשיר), ונשלחת יחד איתן לפי הסדר
        if (offlineNow() || obEarlierRem(opId)) { if (offlineNow()) savedOffline(); kickSync(); return; }
        const d = await remSend(action, p);
        obRemove(opId); syncUndoCounts(d);
        remConfirm(scope, id);
        calErrNotice(d);
        // התשובה מהשרת: התאריך שחושב (שעה בלי תאריך) ואם ההתראה כבר יצאה/עבר הזמן – אדום
        if (d.reminder) {
          patchStore(REM_STORE[scope], (f) => { const r = (f.reminders || []).find((x) => x.id === d.reminder.id); if (r) Object.assign(r, { date: d.reminder.date, time: d.reminder.time || '', fireAt: d.reminder.fireAt, alerted: !!d.reminder.alerted }, d.reminder.cal !== undefined ? { cal: !!d.reminder.cal } : {}); });
          redrawStage2(); if (scope === 'home') redrawHome();
        }
      } catch (e) {
        if (!e.code || e.code === 'BUSY') {
          // אין חיבור / השרת עסוק גם אחרי הניסיונות החוזרים: נשאר בתור ועל המסך כפי שעשית – נשלח לבד כשחוזרים לאפליקציה / כשיש חיבור
          if (e.code === 'BUSY') busyQueued(); else savedOffline();
          return;
        }
        if (e.code !== 'AUTH') obRemove(opId);
        dropUndoLocal(entry); state.undoCount = Math.max(0, state.undoCount - 1); updateUndoBtn();
        remApply(id, before, scope); remConfirm(scope, id); redrawStage2(); if (scope === 'home') redrawHome();
        if (e.code !== 'AUTH') remFailNotice(desc, (after || before || {}).text, e.message);
      } finally { syncEnd(); }
    });
  }
  /** שליחה עם ניסיון חוזר אוטומטי כשאין חיבור / תשובה לא תקינה (השרת מבצע פעם אחת לפי opId) */
  async function remSend(action, p) {
    const waits = [2000, 5000];
    for (let i = 0; ; i++) {
      try { return notRunning(await api(action, p)); } catch (e) {
        if ((e.code && e.code !== 'BUSY') || i >= waits.length) throw e;
        await new Promise((r) => setTimeout(r, waits[i]));
      }
    }
  }
  /** הודעה ברורה על המסך (לא רק טוסט) כשפעולה על תזכורת לא נשמרה */
  function remFailNotice(desc, text, why) {
    const what = esc(desc) + (text ? ' - <b>' + esc(String(text).slice(0, 60)) + '</b>' : '');
    openSheet(`<div class="row"><b class="grow">⚠️ ${why === false ? 'עוד לא נשמר' : 'לא נשמר'}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="small">${what}</div>
      <div class="small">${why === false ? 'אין חיבור לשרת (ניסיתי 3 פעמים). השינוי נשאר על המסך ובתור, וישלח לבד כשהחיבור יחזור.' : 'השרת לא קיבל את השינוי: ' + esc(why || 'שגיאה') + '. התזכורת הוחזרה למצב הקודם - נסה שוב.'}</div>
      <button class="btn" data-x>הבנתי</button>`);
  }
  function redrawHome() { if (location.hash === '#/home' && store.get('home') && !isEditing()) renderHome(store.get('home')); }
  function remDelete(id, scope) {
    const r = remFind(id, scope); if (!r) return;
    remOp('reminderSet', { id, op: 'delete' }, id, remStateOf(r), Object.assign(remStateOf(r), { status: 'נמחק' }), 'מחיקת תזכורת', scope);
    toast('נמחק · ↶ לביטול');
  }
  function remDone(id, scope) {
    const r = remFind(id, scope); if (!r) return;
    remOp('reminderSet', { id, op: 'done' }, id, remStateOf(r), Object.assign(remStateOf(r), { status: 'בוצע' }), 'תזכורת בוצעה', scope);
    toast('✓ בוצע · ↶ לביטול');
  }
  function openReminder(id, scope, catId) {
    scope = scope || 'fin';
    const home = scope === 'home';
    const r = id ? remFind(id, scope) : null;
    const cats = home ? remCats(store.get('home') || {}) : [];
    const curCat = r ? (cats.some((c) => c.id === (r.cat || '')) ? (r.cat || '') : '') : (catId || '');
    const canCal = home && remCanCal();   // "הוספה ליומן" – רק ליאל (לא שי, לא במצב "כמו שי")
    const sh = openSheet(`
      <div class="row"><b class="grow">${r ? 'עריכת תזכורת' : 'תזכורת חדשה'}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="rm-text">מה לזכור</label><textarea id="rm-text" rows="3" placeholder="${home ? 'למשל: להתקשר לרון' : 'למשל: לגבות מדנה את התשלום השני'}">${r ? esc(r.text) : ''}</textarea></div>
      <div class="row">
        <div class="field grow"><label for="rm-date">תאריך (רשות)</label><input id="rm-date" type="date" value="${r ? esc(r.date || '') : ''}"></div>
        ${home ? `<div class="field grow"><label for="rm-time">שעה (רשות)</label><input id="rm-time" type="time" value="${r ? esc(r.time || '') : ''}"></div>` : ''}
      </div>
      ${canCal ? `<label class="toggle-row" id="rm-cal-row"><input type="checkbox" id="rm-cal" ${r && r.cal ? 'checked' : ''}> 📅 הוספה ליומן</label>` : ''}
      ${cats.length > 1 ? `<div class="field"><label for="rm-cat">קטגוריה</label><select id="rm-cat">${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === curCat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>` : ''}
      <div class="muted small">${home ? 'עם שעה - התראה בדיוק בשעה הזו (גם בלילה). שעה בלי תאריך - הפעם הבאה שהשעה מגיעה. תאריך בלי שעה - ערב לפני ב-18:00.' : 'עם תאריך - תגיע התראה יום לפני ב-15:00.'}</div>
      <div class="notice small" id="rm-warn" hidden></div>
      <button class="btn" data-save>${r ? 'שמירה' : 'הוספה'}</button>`);
    const $ = (q) => sh.el.querySelector(q);
    setTimeout(() => $('#rm-text').focus(), 50);
    // "הוספה ליומן" בלי שעה: קודם בוחרים תאריך ושעה. סגירה בלי בחירה – התיבה נשארת כבויה.
    // מחיקת השעה בזמן שהתיבה מסומנת – התיבה נכבית (אין אירוע בלי שעה).
    if (canCal) {
      const cb = $('#rm-cal'), tm = $('#rm-time'), dt = $('#rm-date');
      cb.addEventListener('change', () => {
        if (!cb.checked || (tm.value && dt.value)) return;
        cb.checked = false;
        openCalPick(dt.value, (date, time) => { dt.value = date; tm.value = time; cb.checked = true; });
      });
      tm.addEventListener('input', () => { if (!tm.value) cb.checked = false; });
    }
    $('[data-save]').onclick = () => {
      const text = $('#rm-text').value.trim();
      let date = $('#rm-date').value;
      const time = home ? $('#rm-time').value : '';
      if (!text) { const w = $('#rm-warn'); w.hidden = false; w.textContent = 'חסר טקסט'; return; }
      const cat = home ? ($('#rm-cat') ? $('#rm-cat').value : curCat) : undefined;
      const cal = canCal ? !!(time && $('#rm-cal').checked) : undefined;
      const calP = canCal ? { cal } : {};
      // שעה בלי תאריך: היום אם השעה עוד לא עברה, אחרת מחר (כמו בשרת)
      if (time && !date) {
        const [hh, mm] = time.split(':').map(Number);
        const t = new Date(); t.setHours(hh, mm, 0, 0);
        date = remIso(t.getTime() > Date.now() ? t : new Date(t.getTime() + 864e5));
      }
      sh.close();
      if (r) {
        if (text === r.text && date === (r.date || '') && time === (r.time || '') && (!home || cat === (r.cat || '')) && (!canCal || cal === !!r.cal)) return;
        remOp('reminderSave', Object.assign({ id: r.id, text, date, time }, home ? { cat } : {}, calP), r.id, remStateOf(r),
          Object.assign({ text, date, time, status: REM_ACTIVE }, home ? { cat } : {}, calP), cat !== (r.cat || '') && home && text === r.text ? 'העברת תזכורת לקטגוריה' : 'עריכת תזכורת', scope);
      } else {
        const nid = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        remOp('reminderSave', Object.assign({ newId: nid, text, date, time }, home && cat ? { cat } : {}, cal ? { cal: true } : {}), nid, null,
          Object.assign({ text, date, time, status: REM_ACTIVE }, home ? { cat: cat || '' } : {}, calP), 'תזכורת חדשה', scope);
        if (home && cat) remCatOpen[cat] = true;   // שהתזכורת החדשה תיראה
      }
    };
  }
  /** החלקה למחיקה (כמו בתזכורות של האייפון): החלקה חושפת "מחק"; החלקה מלאה מוחקת; החלקה חזרה / נגיעה במקום אחר סוגרת */
  const REM_BTN_W = 84;
  let remOpenEl = null;
  function remClose(el) { if (!el) return; const row = el.querySelector('.rem-row'); row.style.transition = 'transform .2s'; row.style.transform = ''; el.classList.remove('open'); if (remOpenEl === el) remOpenEl = null; }
  document.addEventListener('touchstart', (e) => { if (remOpenEl && !remOpenEl.contains(e.target)) remClose(remOpenEl); }, { passive: true });
  function bindReminders() {
    $app.querySelectorAll('[data-act="rem-add"]').forEach((b) => { b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); openReminder(null, b.dataset.scope, b.dataset.cat || ''); }; });
    $app.querySelectorAll('[data-cat-edit]').forEach((b) => { b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); openRemCat(b.dataset.catEdit); }; });
    const ca = $app.querySelector('[data-act="rem-cat-add"]'); if (ca) ca.onclick = () => openRemCat(null);
    const ra = $app.querySelector('[data-act="rem-all"]'); if (ra) ra.onclick = () => { remAllMode = !remAllMode; redrawHome(); };
    $app.querySelectorAll('details.rem-cat').forEach((el) => { el.addEventListener('toggle', () => { if (!remAllMode) remCatOpen[el.dataset.cat] = el.open; }); });
    $app.querySelectorAll('.rem-swipe').forEach((el) => {
      const id = el.dataset.rem, scope = el.dataset.scope || 'fin';
      const row = el.querySelector('.rem-row');
      el.querySelector('[data-rem-edit]').onclick = () => openReminder(id, scope);
      el.querySelector('[data-rem-done]').onclick = () => remDone(id, scope);
      const cb = el.querySelector('[data-rem-cal]'); if (cb) cb.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); remCalToggle(id); };
      el.querySelectorAll('[data-rem-del]').forEach((b) => { b.onclick = () => remDelete(id, scope); });
      // בעברית "מחק" בצד שמאל → גוררים ימינה (כמו באייפון בעברית)
      let x0 = 0, y0 = 0, base = 0, dx = 0, mode = '';
      row.addEventListener('touchstart', (e) => {
        const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; mode = ''; dx = 0;
        base = el.classList.contains('open') ? REM_BTN_W : 0;
        row.style.transition = 'none';
      }, { passive: true });
      row.addEventListener('touchmove', (e) => {
        const t = e.touches[0]; const mx = t.clientX - x0, my = t.clientY - y0;
        if (!mode) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.3) mode = 'h'; else if (Math.abs(my) > 8) mode = 'v'; }
        if (mode !== 'h') return;   // גלילה רגילה של המסך
        dx = Math.max(0, Math.min(el.offsetWidth, base + mx));
        row.style.transform = `translateX(${dx}px)`;
      }, { passive: true });
      row.addEventListener('touchend', () => {
        if (mode !== 'h') return;
        row.style.transition = 'transform .2s';
        if (dx > el.offsetWidth * 0.6) {   // החלקה מלאה – מוחק מיד
          row.style.transform = `translateX(${el.offsetWidth}px)`;
          setTimeout(() => remDelete(id, scope), 160);
        } else if (dx > REM_BTN_W / 2) {
          if (remOpenEl && remOpenEl !== el) remClose(remOpenEl);
          row.style.transform = `translateX(${REM_BTN_W}px)`; el.classList.add('open'); remOpenEl = el;
        } else remClose(el);
      });
    });
  }

  /** הרשימות של החודש הנוכחי במסך (גם במבנה החדש – ym – וגם בישן) */
  function curMonthLists(d) {
    const out = [];
    const nm = new Date().getMonth() + 1;
    if (d.month) out.push(d.month);
    const cm = d.ym && d.ym.months && d.ym.months.find((x) => x.m === nm);
    if (cm) { cm.lists = cm.lists || { income: [], expenses: [] }; out.push(cm.lists); }
    return out;
  }
  /** הכנסה / הוצאה ידנית ל"תנועות" */
  function openManualTx(kind) {
    const exp = kind === 'exp';
    const sh = openSheet(`
      <div class="row"><b class="grow">${exp ? 'הוצאה ידנית' : 'הכנסה ידנית'}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="row">
        <div class="field grow"><label for="mt-date">תאריך</label><input id="mt-date" type="date" value="${isoToday()}"></div>
        <div class="field grow"><label for="mt-amount">סכום (₪)</label><input id="mt-amount" type="number" inputmode="decimal" min="1" step="0.01"></div>
      </div>
      <div class="field"><label for="mt-desc">${exp ? 'שם ההוצאה' : 'תיאור'}</label><input id="mt-desc" placeholder="${exp ? 'למשל: צילום סרטונים' : 'למשל: ליווי מאמנים - שם המאמן'}"></div>
      <div class="field"><label for="mt-src">${exp ? 'אמצעי תשלום' : 'מקור'}</label><select id="mt-src">${exp
        ? '<option value="card">כרטיס</option><option value="bank">העברה</option><option value="cash">מזומן</option><option value="bit">ביט</option>'
        : '<option value="bit">ביט</option><option value="bank">העברה בנקאית</option><option value="cash">מזומן</option>'}</select></div>
      ${exp ? '<label class="toggle-row"><input type="checkbox" id="mt-vat"> מע״מ מוכר</label>' : ''}
      <div class="notice small" id="mt-warn" hidden></div>
      <button class="btn" data-save>הוספה ל"תנועות"</button>`);
    const $ = (q) => sh.el.querySelector(q);
    setTimeout(() => $('#mt-amount').focus(), 50);
    const saveBtn = $('[data-save]');
    saveBtn.onclick = () => {
      if (saveBtn.disabled) return;
      saveBtn.disabled = true;   // ננעל מיד – לחיצה כפולה מהירה לא שולחת שתי פעולות
      const f = { date: $('#mt-date').value, amount: $('#mt-amount').value, desc: $('#mt-desc').value.trim() };
      if (exp) { f.method = $('#mt-src').value; f.vat = $('#mt-vat').checked; } else f.source = $('#mt-src').value;
      const warn = $('#mt-warn');
      const bad = (t) => { warn.hidden = false; warn.textContent = t; saveBtn.disabled = false; };
      if (!f.date) return bad('חסר תאריך');
      if (!(Number(f.amount) > 0)) return bad('סכום לא תקין');
      if (!f.desc) return bad(exp ? 'חסר שם הוצאה' : 'חסר תיאור');
      // כבר יש שורה באותו תאריך, סכום ואמצעי (בהוצאה: תאריך + סכום) – שואלים, לא חוסמים
      const [yy, mo, dd0] = f.date.split('-');
      const dmy = `${dd0}/${mo}/${yy}`;
      const srcLabel = exp ? '' : { bit: 'ביט', bank: 'העברה בנקאית', cash: 'מזומן' }[f.source];
      const fin = store.get('finance');
      const same = fin ? curMonthLists(fin).some((L) => (L[exp ? 'expenses' : 'income'] || []).some((x) =>
        x.date === dmy && Math.abs(Number(x.amount) - Number(f.amount)) < 0.01 && (exp || x.source === srcLabel))) : false;
      if (same) {
        const when = f.date === isoToday() ? 'היום' : 'ב-' + dd0 + '/' + mo;
        const q = openSheet(`
          <div class="row"><b class="grow">⚠️ ${exp ? 'הוצאה' : 'הכנסה'} דומה כבר קיימת</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
          <div>כבר יש ${exp ? 'הוצאה' : 'הכנסה'} של ${money(Number(f.amount))}${exp ? '' : ' ב' + esc(srcLabel)} ${when} - להוסיף בכל זאת?</div>
          <div class="row" style="margin-top:12px"><button class="btn grow" data-ok>הוספה</button><button class="btn ghost" data-x>ביטול</button></div>`);
        let ok = false;
        const okBtn = q.el.querySelector('[data-ok]');
        okBtn.onclick = () => { if (okBtn.disabled) return; okBtn.disabled = true; ok = true; q.close(); doAdd(); };
        const mo2 = new MutationObserver(() => { if (!q.el.isConnected) { mo2.disconnect(); if (!ok) saveBtn.disabled = false; } });
        mo2.observe(document.body, { childList: true });
        return;
      }
      doAdd();
      function doAdd() {
      sh.close();
      const tmp = { id: 'tmp-' + Date.now(), kind, desc: f.desc, amount: Number(f.amount), pending: true };
      setFinAdded(finAdded().concat([tmp]));
      // מיד גם ברשימת החודש (אם זה החודש הנוכחי)
      const [y, m, dd] = f.date.split('-');
      const now = new Date();
      const inMonth = Number(y) === now.getFullYear() && Number(m) === now.getMonth() + 1;
      const row = { id: tmp.id, app: 1, date: `${dd}/${m}/${y}`, day: Number(dd), name: f.desc, amount: Number(f.amount), source: exp ? '' : { bit: 'ביט', bank: 'העברה בנקאית', cash: 'מזומן' }[f.source] };
      if (inMonth) patchStore('finance', (d) => { if (!d.ym) d.month = d.month || { income: [], expenses: [] }; curMonthLists(d).forEach((L) => { const k = exp ? 'expenses' : 'income'; L[k] = (L[k] || []).concat([Object.assign({}, row)]).sort((a, b) => a.day - b.day); }); });
      redrawStage2();
      sendWrite(exp ? 'finAddExpense' : 'finAddIncome', f).then((r) => {
        setFinAdded(finAdded().map((a) => (a.id === tmp.id ? { id: r.id, kind, desc: r.desc, amount: r.amount } : a)));
        undoMark('add', r.id);
        patchStore('finance', (d) => { curMonthLists(d).forEach((L) => { const it = (L[exp ? 'expenses' : 'income'] || []).find((x) => x.id === tmp.id); if (it) it.id = r.id; }); });
        redrawStage2();
        toast(`✅ נוספה ${exp ? 'הוצאה' : 'הכנסה'} ${money(Number(f.amount))}`);
        markDerivedStale();
      }).catch((e) => {
        setFinAdded(finAdded().filter((a) => a.id !== tmp.id));
        patchStore('finance', (d) => { curMonthLists(d).forEach((L) => { const k = exp ? 'expenses' : 'income'; L[k] = (L[k] || []).filter((x) => x.id !== tmp.id); }); });
        redrawStage2();
        toast(`ה${exp ? 'הוצאה' : 'הכנסה'} לא נוספה: ` + e.message, true);
      });
      }
    };
  }
  function undoManualTx(id, fromList) {
    const a = finAdded().find((x) => x.id === id) || fromList;
    if (!a || !confirm(`למחוק מ"תנועות" את ${a.kind === 'exp' ? 'ההוצאה' : 'ההכנסה'} "${a.desc}" (${money(a.amount)})?`)) return;
    const snapAdded = finAdded(), snapFin = JSON.stringify(store.get('finance'));
    setFinAdded(snapAdded.filter((x) => x.id !== id));
    undoDrop('add', id);
    patchStore('finance', (d) => { curMonthLists(d).forEach((L) => ['income', 'expenses'].forEach((k) => { L[k] = (L[k] || []).filter((x) => x.id !== id); })); });
    redrawStage2();
    sendWrite('finRemoveManual', { id, desc: a.desc, amount: a.amount }).then(() => { toast('↶ נמחק מ"תנועות"'); markDerivedStale(); })
      .catch((e) => { setFinAdded(snapAdded); store.set('finance', JSON.parse(snapFin)); redrawStage2(); toast('לא נמחק: ' + e.message, true); });
  }

  // ---------- שלב 3: קליטת מאמן ----------
  /** ליאל סימן "נסגר" בתוצאת זום (P) ונשמר → נפתחת קליטת מאמן ממולאת מראש. שי – כלום, כמו היום. */
  function afterClosed(lead, params) {
    if (!params || !params.fields || params.fields.zoomResult !== 'נסגר' || !isAdmin() || state.viewAs) return;
    const l = findLead(lead.id) || lead;
    const email = String(l.email || '').trim();
    // ליד שנדב הפנה ("<שם> (דרך נדב)" / מקור "הפנייה נדב") → ברירת מחדל: מלווה נדב + מקור הפנייה נדב, והשם בלי "(דרך נדב)" (14/12/2026)
    const ref = /\(דרך נדב\)\s*$/.test(l.name || '') || String(l.source || '').trim() === 'הפנייה נדב';
    openOnboard({ name: String(l.name || '').replace(/\s*\(דרך נדב\)\s*$/, ''), phone: formPhone(l.phone), email: email && email !== '-' ? email.toLowerCase() : '', fromLead: true,
      mentor: ref ? 'נדב' : '', source: ref ? 'הפנייה נדב' : '' });
  }
  /** טלפון לפורמט שהטופס מקבל: 05X-XXXXXXX (נייד), אחרת 0X-XXXXXXX */
  function formPhone(p) {
    let d = String(p || '').replace(/\D/g, '');
    if (d.indexOf('972') === 0) d = '0' + d.slice(3);
    if (d.length === 9 && d[0] !== '0') d = '0' + d;
    if (/^05\d{8}$/.test(d)) return d.slice(0, 3) + '-' + d.slice(3);
    if (/^0[2-9]\d{7}$/.test(d)) return d.slice(0, 2) + '-' + d.slice(2);
    return String(p || '').trim();
  }
  function coachByEmail(email) {
    const cs = store.get('coaches');
    return email && cs ? cs.coaches.find((c) => String(c.email).toLowerCase().split(/[,;\s]+/).includes(email)) : null;
  }

  function openOnboard(pre) {
    pre = pre || {};
    const fromLead = !!pre.fromLead;
    const sh = openSheet(`
      <div class="row"><b class="grow">קליטת מאמן חדש</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      ${fromLead ? '<div class="notice info small">תוצאת הזום סומנה "נסגר" ✓ - לקלוט אותו כמאמן?</div>' : ''}
      <div class="field"><label>מלווה</label>
        <div class="seg"><button type="button" class="chip ${pre.mentor === 'נדב' ? '' : 'on'}" data-ob-mentor="ליאל">ליאל</button><button type="button" class="chip ${pre.mentor === 'נדב' ? 'on' : ''}" data-ob-mentor="נדב">נדב</button></div></div>
      <div class="field"><label>מסלול</label>
        <div class="seg"><button type="button" class="chip ${fromLead ? '' : 'on'}" data-track="פרימיום">פרימיום</button><button type="button" class="chip" data-track="בייסיק">בייסיק</button></div></div>
      <div class="field"><label for="ob-name">שם מלא</label><input id="ob-name" autocomplete="off" value="${esc(pre.name || '')}"></div>
      <div class="field"><label for="ob-email">מייל</label><input id="ob-email" type="email" inputmode="email" class="ltr-input" autocomplete="off" value="${esc(pre.email || '')}"></div>
      <div class="field"><label for="ob-phone">טלפון</label><input id="ob-phone" type="tel" inputmode="tel" class="ltr-input" autocomplete="off" value="${esc(pre.phone || '')}"></div>
      <div class="field"><label for="ob-n">פגישות בחבילה</label><input id="ob-n" type="number" min="1" max="50" step="1" inputmode="numeric" value="${fromLead ? '' : 12}" placeholder="${fromLead ? 'בחרו מסלול' : ''}" style="width:110px"></div>
      <div class="field"><label>מקור</label>
        <div class="seg"><button type="button" class="chip ${pre.source === 'הפנייה נדב' ? '' : 'on'}" data-ob-source="ליד שלי">ליד שלי</button><button type="button" class="chip ${pre.source === 'הפנייה נדב' ? 'on' : ''}" data-ob-source="הפנייה נדב">הפנייה נדב</button></div></div>
      <div class="notice small" id="ob-warn" hidden></div>
      <div class="row"><button class="btn grow" data-save>המשך</button>${fromLead ? '<button class="btn ghost" data-x>לא עכשיו</button>' : ''}</div>`);
    const $ = (q) => sh.el.querySelector(q);
    let track = fromLead ? '' : 'פרימיום';
    let mentor = pre.mentor === 'נדב' ? 'נדב' : 'ליאל', source = pre.source === 'הפנייה נדב' ? 'הפנייה נדב' : 'ליד שלי';
    const segPick = (attr, set) => sh.el.querySelectorAll('[' + attr + ']').forEach((b) => {
      b.onclick = () => { set(b.getAttribute(attr)); sh.el.querySelectorAll('[' + attr + ']').forEach((x) => x.classList.toggle('on', x === b)); };
    });
    segPick('data-ob-mentor', (v) => { mentor = v; });
    segPick('data-ob-source', (v) => { source = v; });
    // מאמן קיים (לפי המייל בתפעול) – מציגים כבר עכשיו, לפני השליחה
    const showExisting = () => {
      const c = coachByEmail($('#ob-email').value.trim().toLowerCase());
      const w = $('#ob-warn');
      if (c) { w.hidden = false; w.textContent = `⚠️ המייל הזה כבר קיים בתפעול - ${c.name} (${c.left == null ? '—' : c.left} פגישות נשארו). קליטה לא תישלח.`; }
      else if (/כבר קיים בתפעול/.test(w.textContent)) { w.hidden = true; w.textContent = ''; }
    };
    $('#ob-email').addEventListener('input', showExisting);
    if (!store.get('coaches')) api('coaches').then((d) => { store.set('coaches', d); showExisting(); }).catch(() => {});
    showExisting();
    sh.el.querySelectorAll('[data-track]').forEach((b) => {
      b.onclick = () => {
        track = b.dataset.track;
        sh.el.querySelectorAll('[data-track]').forEach((x) => x.classList.toggle('on', x === b));
        $('#ob-n').value = TRACK_DEFAULT[track];   // שינוי מסלול מחזיר את ברירת המחדל שלו
      };
    });
    if (!fromLead) setTimeout(() => $('#ob-name').focus(), 50);
    $('[data-save]').onclick = () => {
      const f = { track, name: $('#ob-name').value.trim(), email: $('#ob-email').value.trim().toLowerCase(), phone: $('#ob-phone').value.trim(), n: Number($('#ob-n').value), mentor, source };
      const warn = $('#ob-warn');
      const bad = (m) => { warn.hidden = false; warn.textContent = m; };
      const d = f.phone.replace(/\D/g, ''); const local = d.indexOf('972') === 0 ? '0' + d.slice(3) : d;
      if (!f.track) return bad('בחרו מסלול (פרימיום / בייסיק)');
      if (f.name.length < 2) return bad('חסר שם מלא');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) return bad('מייל לא תקין');
      if (!/^05\d{8}$/.test(local) && !/^0[2-9]\d{7}$/.test(local)) return bad('טלפון ישראלי לא תקין');
      if (!(Number.isInteger(f.n) && f.n >= 1 && f.n <= 50)) return bad('מספר פגישות צריך להיות שלם בין 1 ל-50');
      const cs = store.get('coaches');
      if (cs && cs.coaches.some((c) => String(c.email).toLowerCase().split(/[,;\s]+/).includes(f.email))) return bad(`${f.name} כבר ברשימת המאמנים (לפי המייל)`);
      sh.close();
      confirmSheet('אישור קליטה', `<div>לקלוט את <b>${esc(f.name)}</b> - ${esc(f.track)} - <b>${f.n}</b> פגישות?</div>
        <div class="muted small ltr-text">${esc(f.email)} · ${esc(f.phone)}</div>
        ${f.mentor === 'נדב' ? '<div class="small">מלווה: <b>נדב</b> - קובץ הלימוד ישותף עם נדב בעריכה</div>' : ''}
        ${f.source === 'הפנייה נדב' ? '<div class="small">מקור: <b>הפנייה נדב</b> - נכנס לשכר של נדב בחודש הזה</div>' : ''}
        <div class="muted small">ייפתח משתמש באתר, ייפתחו התכניות, ייווצר ויישותף קובץ הלימוד, והמאמן יתווסף לתפעול. ${f.mentor === 'נדב' ? 'את ההודעה בווטסאפ נדב שולח, מהאפליקציה שלו.' : 'ההודעה בווטסאפ - רק כשתלחץ.'}</div>`,
      'לקלוט', () => submitOnboard(f));
    };
  }

  // קליטות שנשלחו מהמסך הזה ועוד לא מופיעות ברשימה מהשרת – נשארות גלויות ("רץ…")
  let onbLocal = [];
  function submitOnboard(f, extra) {
    const tmp = { rid: 'tmp-' + Date.now(), name: f.name, email: f.email, track: f.track, test: !!(extra && extra.test), pending: true, at: 'עכשיו' };
    onbLocal.unshift(tmp);
    redrawOnboard();
    api(extra && extra.rerun ? 'onboardRerun' : 'onboard', extra && extra.rerun ? { rid: extra.rerun } : (extra && extra.test ? { test: true } : f)).then((r) => {
      if (r.exists) { onbLocal = onbLocal.filter((x) => x !== tmp); redrawOnboard(); return toast(r.message, true); }
      tmp.rid = r.rid;
      redrawOnboard();
      toast('נשלח ✓ - הקליטה רצה (כדקה). המצב מופיע בפעמון 🔔');
      pollOnboardNotifs(0);
    }).catch((e) => {
      onbLocal = onbLocal.filter((x) => x !== tmp); redrawOnboard();
      toast('הקליטה לא נשלחה: ' + e.message, true);
    });
  }
  function redrawOnboard() { if (location.hash === '#/onboard') renderOnboard(store.get('onboard') || { items: [] }); }
  // בזמן שקליטה רצה – מרעננים את הרשימה כל 15 שניות (עד 5 דקות)
  function pollOnboardList(i) {
    if (i > 20) return;
    setTimeout(() => {
      api('onboardList').then((d) => {
        store.set('onboard', d); redrawOnboard();
        if ((d.items || []).some((x) => x.pending)) pollOnboardList(i + 1);
        else { refreshNotifs(); refreshStage2('coaches'); }
      }).catch(() => pollOnboardList(i + 1));
    }, 15000);
  }

  // הקליטה רצה – מרעננים את הפעמון כל 15 שניות עד שהיא מסתיימת (עד 5 דקות)
  let onbNotifPoll = null;
  function pollOnboardNotifs(i) {
    clearTimeout(onbNotifPoll);
    refreshNotifs();
    if (i > 20) { onbNotifPoll = null; return; }
    onbNotifPoll = setTimeout(() => {
      Promise.resolve(refreshNotifs()).then(() => {
        const d = store.get('notifs');
        const busy = d && (d.items || []).some((n) => n.onb && n.onb.pending);
        if (busy || i < 2) pollOnboardNotifs(i + 1);
        else { onbNotifPoll = null; refreshStage2('coaches'); }
      });
    }, 15000);
  }

  function viewOnboard() { return swr('onboard', 'onboardList', {}, 'קליטות אחרונות', renderOnboard); }

  function renderOnboard(d) {
    const server = d.items || [];
    onbLocal = onbLocal.filter((x) => !server.some((y) => y.rid === x.rid));   // השרת כבר מכיר אותה
    const items = onbLocal.concat(server);
    const stepCls = (v) => (/נכשל/.test(v) ? 'bad' : /^OK|^נוסף|כבר קיים|כבר היה/.test(v) ? 'ok' : '');
    shell('קליטות אחרונות', `
      <div class="row" style="gap:8px;margin-bottom:10px">
        <button class="btn grow" data-act="onboard">＋ קליטת מאמן</button>
        <button class="btn secondary" data-act="onboard-test" title="בלי Wix ובלי קבצים">🧪 בדיקה</button>
      </div>
      ${items.length ? `<div class="mlist">${items.map((x) => `
        <div class="card onb ${x.pending ? 'pending' : x.failed && x.failed.length ? 'failed' : 'done'}">
          <div class="row" style="align-items:center">
            <div class="grow"><b>${esc(x.name)}</b>${x.test ? ' <span class="pill warn">בדיקה</span>' : ''}<div class="muted small">${esc(x.track || '')} · ${esc(x.at || '')}</div></div>
            ${x.pending ? '<span class="small">⏳ רץ…</span>' : x.failed && x.failed.length ? '<span class="small bad">⚠️ נכשל</span>' : '<span class="small ok">✅ הושלם</span>'}
          </div>
          ${x.steps ? `<div class="onb-steps">${x.steps.map((s) => `<span class="step ${stepCls(s.value)}" title="${esc(s.value)}">${esc(s.label)}: ${esc(s.value || '—')}</span>`).join('')}</div>` : ''}
          ${x.errors ? `<div class="notice small">${esc(x.errors)}</div>` : ''}
          ${!x.pending && !x.test ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
            ${x.wa ? `<a class="btn green small" href="${esc(x.wa)}" target="_blank" rel="noopener">📲 שליחת הודעה בווטסאפ</a>` : x.nadav ? '<span class="muted small">💬 נדב שולח את ההודעה</span>' : ''}
            ${x.fileUrl ? `<a class="btn secondary small" href="${esc(x.fileUrl)}" target="_blank" rel="noopener">📄 הקובץ</a>` : ''}
            ${x.failed && x.failed.length ? `<button class="btn small" data-rerun="${esc(x.rid)}">🔁 הרץ שוב</button>` : ''}
          </div>` : ''}
        </div>`).join('')}</div>` : '<div class="card muted">עוד אין קליטות מהאפליקציה</div>'}`, { back: true });
    $app.querySelector('[data-act="onboard"]').onclick = openOnboard;
    $app.querySelector('[data-act="onboard-test"]').onclick = () => confirmSheet('בדיקת קליטה',
      '<div class="small">שולח לטופס קליטה של "בדיקת אפליקציה". הסקריפט מזהה שזו בדיקה: <b>לא נוגע ב-Wix, לא יוצר קבצים, לא כותב לתפעול ולא שולח טלגרם</b> - רק מחזיר סטטוס. בסוף תגיע התראה, והתגובה נמחקת מהטופס (בגיליון התשובות תישאר שורת בדיקה).</div>',
      'לשלוח בדיקה', () => submitOnboard({ name: 'בדיקת אפליקציה', track: 'בייסיק', email: 'app-test@example.com' }, { test: true }));
    $app.querySelectorAll('[data-rerun]').forEach((b) => {
      const x = items.find((y) => y.rid === b.dataset.rerun);
      b.onclick = () => confirmSheet('הרצה חוזרת', `<div>להריץ שוב את הקליטה של <b>${esc(x.name)}</b>?</div><div class="muted small">מה שכבר נוצר (חבר באתר, תכניות, קובץ, שורה בתפעול) לא ייווצר שוב.</div>`,
        'להריץ שוב', () => submitOnboard({ name: x.name, email: x.email, track: x.track }, { rerun: x.rid }));
    });
    if (items.some((x) => x.pending)) pollOnboardList(0);
  }

  // ---------- לא בוצעה פגישה 3 שבועות ----------
  const gapUndo = {};
  const ddmm = (t) => { const d = new Date(t); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1); };
  function gapKeyOf(r) { return r.name + '|' + (r.last || 'none'); }
  function gapSectionHtml(d) {
    const g = d.gap;
    if (!g) return '<div class="section-title">לא בוצעה פגישה 3 שבועות</div><div class="card muted small">מחושב ברקע מהיומן - יופיע תוך כמה דקות</div>';
    const rows = g.rows.filter((r) => !gapUndo[gapKeyOf(r)]);
    return `<div class="section-title">לא בוצעה פגישה 3 שבועות${rows.length ? ` (${rows.length})` : ''}</div>
      ${Object.keys(gapUndo).filter((k) => undoLive('gap', k)).map((k) => `<div class="card mrow decided"><div class="grow small">נוקה: <b>${esc(gapUndo[k].name)}</b></div><button class="btn small ghost" data-ungap="${esc(k)}">↶ ביטול</button></div>`).join('')}
      ${rows.length ? `<div class="mlist">${rows.map((r) => `
        <div class="card mrow late-open" data-gap="${esc(gapKeyOf(r))}">
          <div class="grow">
            <a href="#/coach/${encodeURIComponent(r.name)}"><b>${esc(r.name)}</b></a>
            <div class="muted small">${r.last ? `פגישה אחרונה ${ddmm(r.last)} · לפני ${r.days} ימים` : 'אין פגישה בשנה האחרונה'} · נשארו ${r.left}</div>
            ${r.next ? `<div class="small">📅 יש פגישה ב-${ddmm(r.next)}</div>` : ''}
          </div>
          <button class="btn small ghost" data-clear>נקה</button>
        </div>`).join('')}</div>` : (Object.keys(gapUndo).some((k) => undoLive('gap', k)) ? '' : '<div class="card muted">כל המאמנים נפגשו ב-3 השבועות האחרונים 👏</div>')}`;
  }
  function clearGap(key, clear) {
    const d = store.get('coaches');
    const r = clear ? d && d.gap && d.gap.rows.find((x) => gapKeyOf(x) === key) : gapUndo[key];
    if (!r) return;
    if (clear) { gapUndo[key] = r; undoMark('gap', key); } else delete gapUndo[key];
    redrawStage2();
    sendWrite('gapClear', { name: r.name, last: r.last, undo: !clear }).then(() => toast(clear ? 'נוקה ✓ - יחזור אם לא תהיה פגישה 3 שבועות אחרי הפגישה הבאה' : '↶ חזר לרשימה'))
      .catch((e) => { if (clear) delete gapUndo[key]; else gapUndo[key] = r; redrawStage2(); toast('לא נשמר: ' + e.message, true); });
  }

  // ---------- הוספת מאמן ידנית / הורדת פגישה ידנית – מיד במסך, ברקע בשרת (תור + ↶/↷) ----------
  /** מחיל במסך פעולת מאמן ומחזיר את ההפוכה (ל-↶/↷) */
  /** ↶/↷ במסכים של ליאל: מאמנים או תזכורות */
  function stage2Local(e) { return e.kind === 'rem' ? remLocal(e) : coachLocal(e); }
  function coachLocal(e) {
    let back = null;
    patchStore('coaches', (d) => {
      const i = d.coaches.findIndex((c) => c.name === e.name);
      if (e.kind === 'coachAdd') { if (i >= 0) d.coaches.splice(i, 1); back = Object.assign({}, e, { kind: 'coachAddRedo' }); }
      else if (e.kind === 'coachAddRedo') { if (i < 0) d.coaches.push({ name: e.name, email: e.email, pkg: e.n, left: e.n }); back = Object.assign({}, e, { kind: 'coachAdd' }); }
      else if (e.kind === 'coachMinus') { if (i >= 0) d.coaches[i].left += 1; back = Object.assign({}, e, { kind: 'coachMinusRedo' }); }
      else if (e.kind === 'coachMinusRedo') { if (i >= 0) d.coaches[i].left = Math.max(0, d.coaches[i].left - 1); back = Object.assign({}, e, { kind: 'coachMinus' }); }
    });
    return { back: back };
  }
  function coachOp(action, params, desc, localEntry) {
    const undoEntry = localEntry;
    coachLocal(Object.assign({}, localEntry, { kind: localEntry.kind === 'coachAdd' ? 'coachAddRedo' : 'coachMinusRedo' }));   // מחיל קדימה
    redrawStage2();
    pushUndoLocal(undoEntry); clearRedoLocal();
    state.undoCount++; state.redoCount = 0; updateUndoBtn();
    const opId = newOpId();
    obAdd({ opId, action, desc, at: Date.now(), params: Object.assign({}, params, { opId }) });
    syncStart();
    undoChain = undoChain.then(async () => {
      try {
        const d = await apiBusyRetry(action, Object.assign({}, params, { opId }));
        obRemove(opId); syncUndoCounts(d);
        if (d.exists) throw Object.assign(new Error(d.message), { soft: true });
        markDerivedStale(); refreshStage2('coaches');
      } catch (e) {
        if (e.code === 'BUSY') { busyQueued(); return; }   // נשאר בתור ועל המסך
        obRemove(opId);
        dropUndoLocal(undoEntry); state.undoCount = Math.max(0, state.undoCount - 1); updateUndoBtn();
        coachLocal(undoEntry); redrawStage2();   // חוזר למצב הקודם
        if (e.code !== 'AUTH') toast(e.soft ? e.message : 'השמירה נכשלה - נסה שוב · ' + e.message, true);
      } finally { syncEnd(); }
    });
  }
  function openCoachAdd() {
    const sh = openSheet(`
      <div class="row"><b class="grow">הוספת מאמן ידנית</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="muted small">רק לרשימת "תפעול" - בלי Wix, בלי קובץ ובלי ווטסאפ.</div>
      <div class="field"><label for="ca-name">שם</label><input id="ca-name" autocomplete="off"></div>
      <div class="field"><label for="ca-email">מייל</label><input id="ca-email" type="email" inputmode="email" class="ltr-input" autocomplete="off"></div>
      <div class="field"><label for="ca-n">פגישות בחבילה</label><input id="ca-n" type="number" min="1" max="50" inputmode="numeric" style="width:100px"></div>
      <div class="notice small" id="ca-warn" hidden></div>
      <button class="btn" data-save>הוספה</button>`);
    const $ = (q) => sh.el.querySelector(q);
    setTimeout(() => $('#ca-name').focus(), 50);
    $('[data-save]').onclick = () => {
      const name = $('#ca-name').value.trim(), email = $('#ca-email').value.trim().toLowerCase(), n = Number($('#ca-n').value);
      const warn = $('#ca-warn'); const bad = (m) => { warn.hidden = false; warn.textContent = m; };
      if (name.length < 2) return bad('חסר שם');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad('מייל לא תקין');
      if (!(Number.isInteger(n) && n >= 1 && n <= 50)) return bad('מספר פגישות צריך להיות שלם בין 1 ל-50');
      const ex = coachByEmail(email);
      if (ex) return bad(`${ex.name} כבר ברשימה (לפי המייל)`);
      sh.close();
      coachOp('coachAdd', { name, email, n }, 'הוספת מאמן - ' + name, { kind: 'coachAdd', name, email, n });
      toast(`נוסף ✓ - ${name} (${n} פגישות)`);
    };
  }
  function minusOne(c) {
    if (!(c.left > 0)) return;
    confirmSheet('הורדת פגישה', `<div>להוריד פגישה ל<b>${esc(c.name)}</b>? יישארו <b>${c.left - 1}</b></div><div class="muted small">יירשם גם ב"יומן פגישות" כ"הורדה ידנית". ↶ מבטל.</div>`, 'להוריד', () => {
      coachOp('coachMinus', { name: c.name, email: c.email }, 'הורדת פגישה - ' + c.name, { kind: 'coachMinus', name: c.name, email: c.email });
    });
  }

  function viewMore() {
    // "לידים שלא טופלו" ו"גוסטינג" – כפתורים בתוך מסך הלידים (לא כאן)
    shell('עוד', `<div class="mlist">
      <a class="card mrow more-row" href="#/month"><span class="ico">💰</span><div class="grow"><b>שכר שי</b></div></a>
      <a class="card mrow more-row" href="#/tpay"><span class="ico">🧑‍🏫</span><div class="grow"><b>שכר נדב</b></div></a>
      <a class="card mrow more-row" href="#/zooms"><span class="ico">📅</span><div class="grow"><b>זומים לשיוך</b></div>${state.alertsCount ? `<span class="badge">${state.alertsCount}</span>` : ''}</a>
      <a class="card mrow more-row" href="#/notifs"><span class="ico">🔔</span><div class="grow"><b>התראות</b></div>${state.unread ? `<span class="badge">${state.unread}</span>` : ''}</a>
      <a class="card mrow more-row" href="#/settings"><span class="ico">⚙️</span><div class="grow"><b>הגדרות</b></div></a>
    </div>`);
  }

  // ---------- מלווה למאמן (ליאל / נדב) – כרטיס המאמן (13/12/2026) ----------
  function setMentor(c, mentor) {
    if ((c.mentor || '') === mentor) return;
    const go = () => api('coachMentor', { name: c.name, mentor }).then(() => {
      patchStore('coaches', (d) => { const x = (d.coaches || []).find((y) => y.name === c.name); if (x) x.mentor = mentor; });
      redrawStage2(); toast('✓ מלווה: ' + (mentor || 'ליאל'));
      refreshStage2('coaches'); tReload();
    }).catch((e) => toast('לא נשמר: ' + e.message, true));
    confirmSheet('שינוי מלווה', mentor ? `<div>להעביר את <b>${esc(c.name)}</b> לליווי של נדב?</div>
      <div class="muted small">מעכשיו פגישות של ${esc(c.name)} מהיומן של נדב יורדות מהחבילה ונכנסות לתשלום של נדב, ונדב יראה אותו ב"המאמנים שלי".</div>
      <div class="notice small" style="margin-top:8px">את קובץ הלימוד צריך לשתף עם נדב ידנית: לפתוח את הקובץ "ליווי מקצועי - ${esc(c.name)}" ← שיתוף ← להוסיף את המייל של נדב ← הרשאה "עריכה" ← שליחה. הבעלות נשארת אצלך.</div>`
      : `<div>להחזיר את <b>${esc(c.name)}</b> לליווי שלך?</div><div class="muted small">פגישות שכבר נספרו לנדב נשארות בתשלום שלו.</div>`, 'לשנות', go);
  }

  // ---------- הסקשן של נדב (13/12/2026) ----------
  // 3 מסכים (14/12/2026), נתונים מפעולה אחת בשרת (trainer). ליאל רואה את "שכר נדב" (tpay) ואת השאר ב"👁 כמו נדב".
  let tMonth = '';
  const T_TITLES = { tpay: 'השכר שלי', tcoach: 'המאמנים שלי', tbonus: 'הבונוסים שלי' };
  function tTitle(page) { return page === 'tpay' && !isTrainer() ? 'שכר נדב' : T_TITLES[page]; }
  async function viewTrainer(page, fresh) {
    const title = tTitle(page), seq = navSeq;
    const cached = store.get('trainer');
    if (cached) renderTrainer(page, cached); else loading(title);
    try {
      const d = await api('trainer', fresh ? { fresh: true } : {});
      store.set('trainer', d);
      if (seq !== navSeq || isEditing()) return;
      renderTrainer(page, d);
    } catch (e) { if (seq === navSeq && e.code !== 'AUTH' && !cached) errorView(title, e); }
  }
  function renderTrainer(page, d) { ({ tpay: renderTPay, tcoach: renderTCoach, tbonus: renderTBonus })[page](d); }
  function tReload() { const page = location.hash.replace(/^#\/?/, '').split('/')[0]; if (T_TITLES[page]) viewTrainer(page, true); else api('trainer', { fresh: true }).then((d) => store.set('trainer', d)).catch(() => {}); }

  // נדב (14/12/2026): כרטיס "התראות לטלפון" במסך התשלום שלו – רק לו עצמו (לא ב"תצוגה כמו נדב"). מקבל רק שתי התראות.
  function tPushCard() {
    if (!isTrainer() || state.viewAs) return '';
    return pushCardHtml().replace(/ ?(בינתיים )?ההתראות (יופיעו|מופיעות) כאן, בפעמון 🔔\./g, '')
      .replace('<b>התראות לטלפון</b>', '<b>התראות לטלפון</b><div class="muted small">רק שתי התראות: ביטול מאוחר של מאמן שלך, ומאמן חדש ששויך אליך.</div>');
  }
  function renderTPay(d) {
    const months = d.months || [];
    if (!months.some((m) => m.key === tMonth)) tMonth = d.nowKey;
    const i = months.findIndex((m) => m.key === tMonth), m = months[i], r = d.rates;
    const refLines = m.refLines || [{ rate: r.referral, n: m.referrals }];   // שורה לכל סכום הפנייה (הסכום השתנה ב-28/12/2026)
    const line = (lbl, n, rate) => `<div class="tpay-row"><span class="grow">${lbl}</span><span class="muted small">${n} × ${ils(rate)}</span><b>${ils(n * rate)}</b></div>`;
    shell(tTitle('tpay'), `
      <div class="card">
        <div class="row" style="align-items:center;margin-bottom:6px">
          <button class="icon-btn" data-mon="1" ${i < months.length - 1 ? '' : 'disabled'} aria-label="חודש קודם" title="חודש קודם">→</button>
          <b class="grow" style="text-align:center">${esc(m.label)}${m.key === d.nowKey ? ' · החודש' : ''}</b>
          <button class="icon-btn" data-mon="-1" ${i > 0 ? '' : 'disabled'} aria-label="חודש הבא" title="חודש הבא">←</button>
        </div>
        ${line('פגישות שחויבו', m.meetings, r.meeting)}
        ${line('סרטוני עדות', m.videos, r.video)}
        ${refLines.map((x) => line('הפניות שנקלטו', x.n, x.rate)).join('')}
        ${(m.manual || []).map((x) => `<div class="tpay-row"><span class="grow">בונוס ידני - ${esc(x.note)}</span><b>${ils(x.amount)}</b>${canBonus() ? `<button class="icon-btn" data-bdel="${esc(x.id)}" aria-label="ביטול בונוס" title="ביטול הבונוס">✕</button>` : ''}</div>`).join('')}
        <div class="tpay-row total"><span class="grow">סה״כ</span><b>${ils(m.total)}</b></div>
      </div>
      ${m.total ? '' : `<div class="card muted small">עוד אין תשלום ${m.key === d.nowKey ? 'החודש' : 'בחודש הזה'}. כל פגישה שחויבה מוסיפה ${ils(r.meeting)}, כל סרטון עדות ${ils(r.video)}, וכל מאמן שנקלט בהפנייה שלך ${ils(refLines[0].rate)}.</div>`}
      ${canBonus() && (d.bonusMonths || []).includes(m.key) ? '<button class="btn secondary" data-act="add-bonus" style="width:100%;margin-top:10px">➕ הוספת בונוס ידני</button>' : ''}`, { back: !isTrainer() });
    $app.querySelectorAll('[data-mon]').forEach((b) => { b.onclick = () => { const j = i + Number(b.dataset.mon); if (months[j]) { tMonth = months[j].key; renderTPay(d); } }; });
    bindBonus('nadav', m.key, m.label, () => viewTrainer('tpay', true));
  }

  function trainerLate(m, what, d) {
    const run = () => api('trainerLate', { id: m.id, do: what }).then(() => {
      if (what !== 'nocharge' && what !== 'undoNocharge') toast({ charge: '✓ סומנה כחויבה - תרד מהחבילה בהורדה הבאה', uncharge: '✓ הסימון בוטל' }[what]);
      tReload();
    }).catch((e) => toast('לא נשמר: ' + e.message, true));
    if (what === 'charge') return confirmSheet('ביטול מאוחר - חויבה', `<div><b>${esc(m.coach)}</b> · ${esc(m.date)} ${esc(m.time)}</div>
      <div class="muted small">הפגישה תרד מהחבילה של ${esc(m.coach)} בהורדת הפגישות הבאה, ותיכנס לתשלום שלך (${ils(d.rates.meeting)}).</div>`, 'חויבה', run);
    run();
  }

  // ---------- "המאמנים שלי" של נדב (14/12/2026): כמו מסך המאמנים של ליאל, רק המאמנים שלו ----------
  // למעלה: הפניית מאמן · שיחות פתיחה · ביטולים מאוחרים · לא בוצעה פגישה 3 שבועות. מתחת: הרשימה עם פעילים / נגמרות / הסתיימו.
  // "נקה" של נדב מסתיר רק אצלו (אצל ליאל השורה נשארת עד שהיא מנקה).
  let tcFilter = 'active';
  const tDone = {};   // מפתח → { label, undo } – מה שסומן כאן עכשיו (נעלם מהרשימה, ↶ לכמה שניות)
  function redrawTrainer() {
    const page = location.hash.replace(/^#\/?/, '').split('/')[0];
    if (page === 'tcoach' && store.get('trainer') && !isEditing()) renderTCoach(store.get('trainer'));
    else if (page === 'tbonus' && store.get('trainer') && !isEditing()) renderTBonus(store.get('trainer'));
  }
  function tDecide(key, label, doIt, undoIt) {
    tDone[key] = { label, undo: undoIt };
    undoMark('t', key);
    redrawTrainer();
    doIt().then(() => tReload()).catch((e) => { delete tDone[key]; redrawTrainer(); toast('לא נשמר: ' + e.message, true); });
  }
  function tUndo(key) {
    const x = tDone[key];
    if (!x) return;
    delete tDone[key]; undoDrop('t', key);
    redrawTrainer();
    x.undo().then(() => { toast('↶ חזר לרשימה'); tReload(); }).catch((e) => toast('לא בוטל: ' + e.message, true));
  }
  // "קלוט אותו" (29/12/2026): הודעת הקליטה מוכנה בווטסאפ של נדב. אי אפשר לדעת אם נשלחה – לכן שואלים, ורק "כן" מסיר את הכפתור.
  // השאלה נשמרת במכשיר, כדי שלא תיעלם אם האפליקציה נטענת מחדש בחזרה מווטסאפ.
  let intakeAsked = [];
  try { intakeAsked = JSON.parse(LS.get('lf_intake_asked') || '[]'); } catch (e) { /* */ }
  function setIntakeAsked(rid, on) {
    intakeAsked = intakeAsked.filter((x) => x !== rid).concat(on ? [rid] : []).slice(-30);
    LS.set('lf_intake_asked', JSON.stringify(intakeAsked));
  }
  const intakeReal = () => isTrainer() && !state.viewAs;   // ב"תצוגה כמו נדב" – רק תצוגה מקדימה של ההודעה
  function intakeCardHtml(x, from) {
    const tel = telHref(x.phone), ask = x.ready && intakeReal() && intakeAsked.includes(x.rid);
    const call = tel ? `<a class="btn small" href="${esc(tel)}">📞 חיוג</a>` : '';
    return `<div class="card intake" data-intake="${esc(x.rid)}">
      <a href="#/tcoach/${encodeURIComponent(x.name)}"><b>${esc(x.name)}</b></a>
      <div class="muted small">מאמן חדש · נקלט ב-${esc(x.date)}</div>
      ${ask ? `<div style="margin-top:8px"><b>שלחת את ההודעה?</b></div>
        <div class="row intake-btns"><button class="btn small" data-iyes>כן, נשלח</button><button class="btn small ghost" data-ino>עוד לא</button>${call}</div>`
    : x.ready ? `${from ? `<div class="small">לשלוח מהמספר העסקי: <b class="ltr-text">${esc(from)}</b></div>` : ''}
        <div class="row intake-btns">${intakeReal() ? `<a class="btn hot" data-iwa href="${esc(x.wa)}" target="_blank" rel="noopener">קלוט אותו</a>` : '<button class="btn hot" data-iview>קלוט אותו</button>'}${call}</div>`
      : `<div class="small">${x.noLink ? '⚠️ חסר הקישור שלך לקביעת פגישות - לפנות לליאל' : '⏳ הקליטה עוד לא הושלמה - "קלוט אותו" יופיע כשהיא תסתיים'}</div>
        <div class="row intake-btns">${call}</div>`}
    </div>`;
  }
  function bindIntakes(list) {
    $app.querySelectorAll('[data-intake]').forEach((el) => {
      const x = list.find((y) => y.rid === el.dataset.intake), on = (q, fn) => { const b = el.querySelector(q); if (b) b.addEventListener('click', fn); };
      on('[data-iwa]', () => { setIntakeAsked(x.rid, true); setTimeout(redrawTrainer, 400); });
      on('[data-ino]', () => { setIntakeAsked(x.rid, false); redrawTrainer(); });
      on('[data-iyes]', () => tDecide('intake|' + x.rid, 'הודעת הקליטה נשלחה: ' + x.name, () => api('trainerIntake', { rid: x.rid, do: 'sent' }), () => api('trainerIntake', { rid: x.rid, do: 'undo' })));
      on('[data-iview]', () => openSheet(`<div class="row"><b class="grow">ההודעה שנדב ישלח ל${esc(x.name)}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
        <div class="muted small">תצוגה מקדימה - רק נדב שולח, מהאפליקציה שלו</div>
        <div class="pre onb-pop-text">${esc(decodeURIComponent(x.wa.split('?text=')[1] || ''))}</div>`));
    });
  }
  function renderTCoach(d) {
    const sub = location.hash.replace(/^#\/?/, '').split('/')[1];
    if (sub) return renderTCoachCard(d, decodeURIComponent(sub));
    const coaches = d.coaches || [];
    const intakes = (d.intakes || []).filter((x) => !tDone['intake|' + x.rid]);
    // כרטיס אחד למאמן: כל עוד ההודעה לא נשלחה – "קלוט אותו"; אחר כך שיחת הפתיחה הרגילה
    const calls = (d.calls || []).filter((c) => !tDone['call|' + c.name] && !intakes.some((x) => x.name === c.name));
    const late = (d.meetings || []).filter((m) => m.late && !m.paid && (m.open || m.mark) && !tDone['late|' + m.id]);
    const open = late.filter((m) => !m.mark), marked = late.filter((m) => m.mark);
    const gapRows = d.gap ? d.gap.rows.filter((r) => !tDone['gap|' + gapKeyOf(r)]) : [];
    const undoRows = (pre) => Object.keys(tDone).filter((k) => k.indexOf(pre) === 0 && undoLive('t', k))
      .map((k) => `<div class="card mrow decided"><div class="grow small">${esc(tDone[k].label)}</div><button class="btn small ghost" data-tundo="${esc(k)}">↶ ביטול</button></div>`).join('');
    const cf = COACH_FILTERS.find((x) => x.k === tcFilter) || COACH_FILTERS[0];
    const list = coaches.filter(cf.f);
    const lateUndo = undoRows('late|'), gapUndo = undoRows('gap|'), callUndo = undoRows('intake|') + undoRows('call|');
    shell('המאמנים שלי', `
      ${intakes.length ? `<div class="section-title">מאמנים חדשים לקליטה (${intakes.length})</div><div class="mlist">${intakes.map((x) => intakeCardHtml(x, d.waFrom)).join('')}</div>` : ''}
      ${calls.length || callUndo ? `<div class="section-title">שיחות פתיחה${calls.length ? ` (${calls.length})` : ''}</div>${callUndo}
        <div class="mlist">${calls.map((c) => `
          <div class="card mrow late-open" data-call="${esc(c.name)}">
            <div class="grow"><a href="#/tcoach/${encodeURIComponent(c.name)}"><b>${esc(c.name)}</b></a><div class="muted small">שויך אליך ב-${esc(c.date)} · לקבוע שיחת פתיחה</div></div>
            <button class="btn small" data-cdo="done">בוצע</button><button class="btn small ghost" data-cdo="clear">נקה</button>
          </div>`).join('')}</div>` : ''}
      <div class="section-title">ביטולים מאוחרים${open.length ? ` - ${open.length} מחכים להחלטה` : ''}${marked.length ? ` · ${marked.length} יחויבו בהורדה הבאה` : ''}</div>
      ${lateUndo}
      ${late.length ? `<div class="mlist">${late.map((m) => `
        <div class="card mrow ${m.mark ? '' : 'late-open'}" data-tlate="${esc(m.id)}">
          <div class="grow">
            <a href="#/tcoach/${encodeURIComponent(m.coach)}"><b>${esc(m.coach)}</b></a>
            <div class="muted small">${esc(m.date)} ${esc(m.time)} · בוטלה פחות מ-24 שעות לפני</div>
            <div class="small">${m.mark ? '⏳ יחויב בהורדה הבאה' : 'לא חויב'}</div>
          </div>
          ${m.mark ? '<button class="btn small ghost" data-tdo="uncharge">לבטל סימון</button>' : '<button class="btn small danger" data-tdo="charge">לחייב</button><button class="btn small ghost" data-tdo="nocharge">נקה</button>'}
        </div>`).join('')}</div>` : (lateUndo ? '' : '<div class="card muted">אין ביטולים מאוחרים</div>')}
      <div class="section-title">לא בוצעה פגישה 3 שבועות${gapRows.length ? ` (${gapRows.length})` : ''}</div>
      ${gapUndo}
      ${!d.gap ? '<div class="card muted small">מחושב ברקע מהיומן - יופיע תוך כמה דקות</div>' : gapRows.length ? `<div class="mlist">${gapRows.map((r) => `
        <div class="card mrow late-open" data-tgap="${esc(gapKeyOf(r))}">
          <div class="grow">
            <a href="#/tcoach/${encodeURIComponent(r.name)}"><b>${esc(r.name)}</b></a>
            <div class="muted small">${r.last ? `פגישה אחרונה ${ddmm(r.last)} · לפני ${r.days} ימים` : 'עוד לא הייתה פגישה'} · נשארו ${r.left}</div>
            ${r.next ? `<div class="small">📅 יש פגישה ב-${ddmm(r.next)}</div>` : ''}
          </div>
          <button class="btn small ghost" data-clear>נקה</button>
        </div>`).join('')}</div>` : (gapUndo ? '' : `<div class="card muted">${coaches.length ? 'כל המאמנים שלך נפגשו ב-3 השבועות האחרונים 👏' : 'אין מאמנים ברשימה'}</div>`)}
      <div class="row" style="margin:16px 0 6px;align-items:center;flex-wrap:wrap;gap:6px">
        <div class="grow"><div class="section-title" style="margin:0">המאמנים שלי</div></div>
        <div class="chips" style="margin:0">${COACH_FILTERS.map((x) => `<button class="chip ${tcFilter === x.k ? 'on' : ''}" data-tcf="${x.k}">${x.t}<span class="n">${coaches.filter(x.f).length}</span></button>`).join('')}</div>
      </div>
      <div class="mlist">${list.length ? list.map((c) => `
        <a class="card mrow coach-row ${leftCls(c)}" href="#/tcoach/${encodeURIComponent(c.name)}">
          <div class="grow"><b>${esc(c.name)}</b><div class="muted small">${esc(c.track)} · פגישה ${c.done} מתוך ${c.total}</div></div>
          <span class="left-pill">${c.left == null ? '—' : c.left <= 0 ? 'הסתיימה' : c.left} <span class="muted">/ ${c.pkg == null ? '—' : c.pkg}</span></span>
        </a>`).join('') : `<div class="card ${coaches.length ? 'muted' : 'empty-card'}">${coaches.length ? 'אין מאמנים בסינון הזה' : '🏋️ עוד אין לך מאמנים בליווי. כשליאל ישייך אליך מאמן, הוא יופיע כאן.'}</div>`}</div>
      ${tPushCard()}`);
    if (isTrainer() && !state.viewAs) bindPushCard();
    bindIntakes(intakes);
    $app.querySelectorAll('[data-tcf]').forEach((b) => { b.onclick = () => { tcFilter = b.dataset.tcf; renderTCoach(d); }; });
    $app.querySelectorAll('[data-tundo]').forEach((b) => { b.onclick = () => tUndo(b.dataset.tundo); });
    $app.querySelectorAll('[data-call]').forEach((row) => {
      const name = row.dataset.call;
      row.querySelectorAll('[data-cdo]').forEach((b) => {
        b.onclick = () => tDecide('call|' + name, (b.dataset.cdo === 'done' ? 'שיחת פתיחה בוצעה: ' : 'נוקה: ') + name,
          () => api('trainerCall', { name, do: b.dataset.cdo }), () => api('trainerCall', { name, do: 'undo' }));
      });
    });
    $app.querySelectorAll('[data-tlate]').forEach((row) => {
      const m = late.find((x) => x.id === row.dataset.tlate);
      row.querySelectorAll('[data-tdo]').forEach((b) => {
        const what = b.dataset.tdo;
        b.onclick = what === 'nocharge'
          ? () => tDecide('late|' + m.id, 'נוקה: ' + m.coach + ' · ' + m.date, () => api('trainerLate', { id: m.id, do: 'nocharge' }), () => api('trainerLate', { id: m.id, do: 'undoNocharge' }))
          : () => trainerLate(m, what, d);
      });
    });
    $app.querySelectorAll('[data-tgap] [data-clear]').forEach((b) => {
      const key = b.closest('[data-tgap]').dataset.tgap;
      const r = gapRows.find((x) => gapKeyOf(x) === key);
      b.onclick = () => tDecide('gap|' + key, 'נוקה: ' + r.name, () => api('trainerGapHide', { name: r.name, last: r.last }), () => api('trainerGapHide', { name: r.name, last: r.last, undo: true }));
    });
  }
  /** כרטיס מאמן של נדב: התקדמות, קובץ הלימוד, ווטסאפ/חיוג, וכל הפגישות שהיו ומתי. בלי עריכה ובלי סכומים. */
  function renderTCoachCard(d, name) {
    const c = (d.coaches || []).find((x) => x.name === name);
    if (!c) return shell(name, '<div class="empty">המאמן לא ברשימה שלך</div>', { back: true });
    const tel = telHref(c.phone), wa = waNumber(c.phone);
    const hist = c.history || [];
    shell(c.name, `
      <div class="card">
        <div class="row" style="align-items:center">
          <div class="grow"><h2 style="margin:0">${esc(c.name)}</h2><span class="pill">${esc(c.track)}</span></div>
          <div class="left-big ${leftCls(c)}"><div class="num">${c.left == null ? '—' : c.left}</div><div class="lbl">${c.left != null && c.left <= 0 ? 'החבילה הסתיימה' : 'נשארו מתוך ' + (c.pkg == null ? '—' : c.pkg)}</div></div>
        </div>
        <div class="small" style="margin-top:8px">פגישה ${c.done} מתוך ${c.total}</div>
        <div class="tprog"><span style="width:${Math.round(c.done / c.total * 100)}%"></span></div>
        <div class="small">${c.done >= c.total ? '✓ סיים את תכנית הלימוד' : 'הנושא הבא: <b>' + esc(c.next || 'פגישה ' + (c.done + 1)) + '</b>'}</div>
        <div class="quick" style="margin-top:10px">
          ${c.fileUrl ? `<a class="btn secondary" href="${esc(c.fileUrl)}" target="_blank" rel="noopener">📄 קובץ הלימוד</a>` : ''}
          ${wa ? `<a class="btn green" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">💬 ווטסאפ</a>` : ''}
          ${tel ? `<a class="btn" href="${esc(tel)}">📞 חיוג</a>` : '<div class="muted small">לא נמצא טלפון</div>'}
        </div>
      </div>
      <div class="section-title">הפגישות (${hist.length})</div>
      ${hist.length ? `<div class="mlist">${hist.map((m) => `
        <div class="card mrow"><div class="grow"><b>${esc(m.date)}</b> <span class="muted">${esc(m.time)}</span><div class="small">${esc(m.status)}</div></div>
          <span class="pill ${m.charged ? '' : 'warn'}">${m.charged ? 'ירדה מהחבילה' : 'לא ירדה'}</span></div>`).join('')}</div>` : '<div class="card muted">עוד אין פגישות</div>'}`, { back: true });
  }
  /** הפניית מאמן: ליד חדש אצל ליאל ושי – "<שם> (דרך נדב)", מקור "הפנייה נדב" */
  function openTRefer() {
    const refRate = ((store.get('trainer') || {}).rates || {}).referral;
    const sh = openSheet(`
      <div class="row"><b class="grow">הפניית מאמן</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="tr-name">שם</label><input id="tr-name" autocomplete="off"></div>
      <div class="field"><label for="tr-phone">טלפון</label><input id="tr-phone" type="tel" inputmode="tel" class="ltr-input" autocomplete="off"></div>
      <div class="field"><label for="tr-email">מייל (לא חובה)</label><input id="tr-email" type="email" inputmode="email" class="ltr-input" autocomplete="off"></div>
      <div class="muted small">הפרטים נכנסים כליד חדש אצל ליאל ושי. ${refRate ? `כשהמאמן נקלט - ${ils(refRate)} נכנסים לחודש הקליטה.` : 'כשהמאמן נקלט, הבונוס נכנס לחודש הקליטה.'}</div>
      <div class="muted small">ההפניה תופיע כאן ברשימה אחרי שהמאמן ייקלט.</div>
      <div class="notice small" id="tr-warn" hidden></div>
      <div class="row" style="margin-top:10px"><button class="btn grow" data-ok>שליחה</button><button class="btn ghost" data-x>ביטול</button></div>`);
    const $ = (q) => sh.el.querySelector(q);
    setTimeout(() => $('#tr-name').focus(), 50);
    $('[data-ok]').onclick = (ev) => {
      const f = { name: $('#tr-name').value.trim(), phone: $('#tr-phone').value.trim(), email: $('#tr-email').value.trim().toLowerCase() };
      const bad = (m) => { const w = $('#tr-warn'); w.hidden = false; w.textContent = m; };
      if (!f.name) return bad('חסר שם');
      if (f.phone.replace(/\D/g, '').length < 9) return bad('מספר טלפון לא תקין');
      if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) return bad('כתובת מייל לא תקינה');
      const btn = ev.currentTarget; btn.disabled = true; btn.textContent = 'שולח…';
      api('trainerRefer', f).then((r) => {
        sh.close();
        toast(r && r.exists ? 'המאמן כבר נמצא במערכת - ליאל ושי כבר רואים אותו' : '✓ נשלח - הליד אצל ליאל ושי');
      }).catch((e) => { btn.disabled = false; btn.textContent = 'שליחה'; bad('לא נשלח: ' + e.message); });
    };
  }

  function renderTBonus(d) {
    const vids = (d.videos || []).filter((v) => !tDone['video|' + v.id]), refs = d.referrals || [], r = d.rates;
    const vUndo = Object.keys(tDone).filter((k) => k.indexOf('video|') === 0 && undoLive('t', k))
      .map((k) => `<div class="card mrow decided"><div class="grow small">${esc(tDone[k].label)}</div><button class="btn small ghost" data-tundo="${esc(k)}">↶ ביטול</button></div>`).join('');
    shell('הבונוסים שלי', `
      <button class="btn" data-act="t-refer" style="width:100%;margin-bottom:10px">➕ הפניית מאמן</button>
      <div class="section-title">סרטוני עדות · ${ils(r.video)} לסרטון</div>
      <button class="btn" data-act="t-video" style="width:100%;margin-bottom:10px">🎬 העלאת סרטון עדות</button>
      <button class="btn secondary" data-act="t-guide" style="width:100%;margin-bottom:10px">📝 הנחיות לסרטון עדות</button>
      ${vUndo}
      ${vids.length ? `<div class="mlist">${vids.map((v) => `
        <div class="card mrow ${v.cancelled ? 'decided' : ''}">
          <div class="grow"><b>${esc(v.date)}</b>${v.coach ? ' · ' + esc(v.coach) : ''}<div class="small muted">${v.cancelled ? 'בוטל' : ils(r.video)}${v.url ? ` · <a href="${esc(v.url)}" target="_blank" rel="noopener">▶️ הסרטון</a>` : ''}</div></div>
          ${v.canUndo ? `<button class="btn small ghost" data-vundo="${esc(v.id)}">ביטול</button>` : ''}
          ${v.cancelled ? `<button class="btn small ghost" data-vhide="${esc(v.id)}">נקה</button>` : ''}
        </div>`).join('')}</div>` : '<div class="card muted small">עוד לא העלית סרטונים. כל סרטון שעולה נכנס מיד לשכר של החודש.</div>'}
      <div class="section-title">פידבקים בכתב</div>
      <button class="btn" data-act="t-feedback" style="width:100%;margin-bottom:10px">💬 העלאת פידבקים בכתב</button>
      <div class="section-title">הפניות · ${ils(r.referral)} למאמן שנקלט</div>
      ${refs.length ? `<div class="mlist">${refs.map((x) => `
        <div class="card mrow"><div class="grow"><b>${esc(x.name)}</b><div class="small muted">נקלט ב-${esc(x.date)}</div></div><span class="pill">${ils(x.rate || r.referral)}</span></div>`).join('')}</div>`
        : '<div class="card muted small">עוד אין הפניות. מאמן שנקלט עם "מקור: הפנייה נדב" יופיע כאן, ו-' + ils(r.referral) + ' ייכנסו לחודש הקליטה.</div>'}`);
    $app.querySelector('[data-act="t-refer"]').onclick = openTRefer;   // עבר מ"המאמנים שלי" (14/12/2026)
    $app.querySelector('[data-act="t-video"]').onclick = () => openTVideo(d);
    $app.querySelector('[data-act="t-guide"]').onclick = openTGuide;
    $app.querySelector('[data-act="t-feedback"]').onclick = openTFeedback;
    $app.querySelectorAll('[data-vhide]').forEach((b) => {
      const v = vids.find((x) => x.id === b.dataset.vhide);
      b.onclick = () => tDecide('video|' + v.id, 'נוקה: סרטון מ-' + v.date, () => api('trainerVideo', { hide: v.id }), () => api('trainerVideo', { hide: v.id, unhide: true }));
    });
    $app.querySelectorAll('[data-tundo]').forEach((b) => { b.onclick = () => tUndo(b.dataset.tundo); });
    $app.querySelectorAll('[data-vundo]').forEach((b) => {
      b.onclick = () => confirmSheet('ביטול סרטון', '<div>לבטל את הסרטון? ' + ils(r.video) + ' יורדים מהתשלום של החודש.</div>', 'לבטל', () =>
        api('trainerVideo', { undo: b.dataset.vundo }).then(() => { toast('✓ בוטל'); tReload(); }).catch((e) => toast('לא בוטל: ' + e.message, true)));
    });
  }

  /**
   * סרטון עדות (14/12/2026): נבחר מהטלפון ועולה לתיקייה "עדויות מאמנים - צוות" בדרייב של ליאל. רק אחרי שעלה עד הסוף – נרשם הבונוס.
   * העלאה בחלקים: קודם ישר לדרייב (מהיר); אם הדפדפן חוסם – כל חלק עובר דרך השרת (איטי יותר, עובד תמיד).
   */
  // הנחיות לסרטון עדות (21/12/2026) – הטקסט של ליאל, מילה במילה
  const T_GUIDE = [
    'מה היה המצב לפני שהגעת לליווי? איך הרגשת?',
    'מה היה הרגע שהבנת שאתה צריך גורם חיצוני שיעזור לך (הקש ששבר את גב הגמל)',
    'מה ניסית לפני שהגעת אליי (למשל קריאה/למידה מהאינטרנט)',
    'מה המצב עכשיו ביחס ללפני הליווי? איך זה גורם לך להרגיש?',
    'מה היית אומר לחבר שחושש להתחיל גם ליווי?',
    'מה אתה חושב שבליווי הכי עזר לך להגיע לתוצאה הזאת?',
  ];
  function openTGuide() {
    const text = T_GUIDE.map((q, i) => (i + 1) + '. ' + q).join('\n');
    const sh = openSheet(`
      <div class="row"><b class="grow">הנחיות לסרטון עדות</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <ol class="t-guide">${T_GUIDE.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>
      <button class="btn" data-copy style="width:100%;margin-top:6px">העתק</button>`);
    const b = sh.el.querySelector('[data-copy]');
    b.onclick = () => copyText(text, b);
  }
  function openTVideo(d) {
    const names = d.coachNames || [], r = d.rates;
    const sh = openSheet(`
      <div class="row"><b class="grow">סרטון עדות</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="tv-coach">של איזה מאמן? (לא חובה)</label>
        <select id="tv-coach"><option value="">—</option>${names.map((n) => `<option>${esc(n)}</option>`).join('')}</select></div>
      <div class="field"><label for="tv-file">הסרטון</label><input id="tv-file" type="file" accept="video/*"></div>
      <div id="tv-prog" hidden><div class="tprog"><span id="tv-bar" style="width:0%"></span></div><div class="small muted" id="tv-txt"></div></div>
      <div class="muted small">הסרטון עולה לתיקייה "עדויות מאמנים - צוות". אחרי שעלה עד הסוף - ${ils(r.video)} נכנסים לשכר של החודש. אפשר לבטל עד סוף החודש. לא לסגור את האפליקציה בזמן ההעלאה.</div>
      <div class="notice small" id="tv-warn" hidden></div>
      <div class="row" style="margin-top:10px"><button class="btn grow" data-ok>העלאה</button><button class="btn ghost" data-x>ביטול</button></div>`);
    const $ = (q) => sh.el.querySelector(q);
    const bad = (m) => { const w = $('#tv-warn'); w.hidden = false; w.textContent = m; };
    $('[data-ok]').onclick = async (ev) => {
      const file = $('#tv-file').files[0], coach = $('#tv-coach').value;
      if (!file) return bad('בחרו סרטון');
      if (file.type && !/^video\//.test(file.type)) return bad('אפשר להעלות רק סרטון');
      if (file.size > 2 * 1024 * 1024 * 1024) return bad('הסרטון גדול מ-2GB');
      const btn = ev.currentTarget; btn.disabled = true; btn.textContent = 'מעלה…'; $('#tv-warn').hidden = true;
      $('#tv-prog').hidden = false;
      const prog = (f) => { $('#tv-bar').style.width = Math.round(f * 100) + '%'; $('#tv-txt').textContent = 'מעלה… ' + Math.round(f * 100) + '% (' + Math.round(file.size * f / 1048576) + ' מתוך ' + Math.round(file.size / 1048576) + 'MB)'; };
      try {
        prog(0);
        const u = await tUploadVideo(file, coach, prog);
        $('#tv-txt').textContent = 'עלה ✓ - רושם את הבונוס…';
        await api('trainerVideo', { coach, uid: u.uid, fileId: u.fileId });
        sh.close(); toast('✓ הסרטון עלה ונוסף לבונוסים'); tReload();
      } catch (e) { btn.disabled = false; btn.textContent = 'לנסות שוב'; bad('ההעלאה לא הושלמה: ' + e.message); }
    };
  }
  async function tUploadVideo(file, coach, prog) {
    const s = await api('trainerUploadStart', { coach, name: file.name, size: file.size, type: file.type || 'video/mp4' });
    const total = file.size;
    let pos = 0, direct = true, fails = 0;
    const b64 = (blob) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = () => no(fr.error); fr.readAsDataURL(blob); });
    while (pos < total) {
      const end = Math.min(pos + (direct ? 8 : 4) * 1024 * 1024, total);   // כפולות של 256KB (דרישת דרייב)
      try {
        if (direct) {
          let res = null;
          try {
            res = await fetch(s.uri, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + pos + '-' + (end - 1) + '/' + total }, body: file.slice(pos, end) });
          } catch (e) {
            if (pos === 0) { direct = false; continue; }   // הדפדפן חוסם שליחה ישירה – עוברים לשליחה דרך השרת
            throw e;
          }
          if (res.status === 200 || res.status === 201) { const j = await res.json().catch(() => ({})); prog(1); return { uid: s.uid, fileId: j.id || '' }; }
          if (res.status === 308) { const rg = res.headers.get('Range'); pos = rg ? Number(rg.split('-')[1]) + 1 : end; fails = 0; prog(pos / total); continue; }
          if (pos === 0) { direct = false; continue; }
          throw new Error('דרייב החזיר ' + res.status);
        }
        const r = await api('trainerUploadChunk', { uid: s.uid, start: pos, data: await b64(file.slice(pos, end)) });
        if (r.done) { prog(1); return { uid: s.uid, fileId: r.fileId }; }
        pos = r.next != null ? r.next : end; fails = 0; prog(pos / total);
      } catch (e) {
        if (++fails > 3) throw e;
        await new Promise((ok) => setTimeout(ok, 1500 * fails));
      }
    }
    throw new Error('ההעלאה לא הסתיימה');
  }

  /**
   * פידבקים בכתב (23/12/2026): תמונה אחת או כמה → "עדויות בכתב - צוות" בדרייב. בלי תשלום, לא קשור לבונוסים.
   * תמונה שלא עלתה – האחרות ממשיכות, ו"לנסות שוב" שולח רק את מה שחסר (אותו מזהה – בלי כפילויות).
   */
  function openTFeedback() {
    const MAX = 30, MAX_MB = 20;
    const sh = openSheet(`
      <div class="row"><b class="grow">פידבקים בכתב</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="field"><label for="tf-files">התמונות (אפשר לבחור כמה ביחד)</label><input id="tf-files" type="file" accept="image/*" multiple></div>
      <div id="tf-prog" hidden><div class="tprog"><span id="tf-bar" style="width:0%"></span></div><div class="small muted" id="tf-txt"></div></div>
      <div class="muted small">צילומי מסך של עדויות, הודעות ממתאמנים וכדומה. לא לסגור את האפליקציה בזמן ההעלאה.</div>
      <div class="notice small" id="tf-warn" hidden></div>
      <div class="row" style="margin-top:10px"><button class="btn grow" data-ok>העלאה</button><button class="btn ghost" data-x>ביטול</button></div>`);
    const $ = (q) => sh.el.querySelector(q);
    const input = $('#tf-files'), btn = $('[data-ok]');
    const bad = (m) => { const w = $('#tf-warn'); w.hidden = false; w.textContent = m; };
    const imgs = (n) => (n === 1 ? 'תמונה אחת' : n + ' תמונות');
    const EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif' };
    const typeOf = (f) => f.type || EXT[(f.name.split('.').pop() || '').toLowerCase()] || '';
    const b64 = (f) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = () => no(new Error('לא הצלחתי לקרוא את התמונה')); fr.readAsDataURL(f); });
    let batch = '', done = {};
    input.onchange = () => { batch = ''; done = {}; btn.textContent = 'העלאה'; $('#tf-warn').hidden = true; $('#tf-prog').hidden = true; };
    btn.onclick = async () => {
      const files = Array.from(input.files);
      if (!files.length) return bad('בחרו תמונות');
      if (files.length > MAX) return bad('אפשר עד ' + MAX + ' תמונות בפעם אחת');
      if (files.some((f) => !/^image\//.test(typeOf(f)))) return bad('אפשר להעלות רק תמונות');
      if (files.some((f) => f.size > MAX_MB * 1024 * 1024)) return bad('יש תמונה שגדולה מ-' + MAX_MB + 'MB');
      batch = batch || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)).padEnd(10, '0');
      btn.disabled = input.disabled = true; btn.textContent = 'מעלה…'; $('#tf-warn').hidden = true; $('#tf-prog').hidden = false;
      let err = null;
      for (let i = 0; i < files.length; i++) {
        $('#tf-bar').style.width = Math.round(i / files.length * 100) + '%';
        $('#tf-txt').textContent = 'מעלה תמונה ' + (i + 1) + ' מתוך ' + files.length + '…';
        if (done[i]) continue;
        try {
          const p = { batch, i, type: typeOf(files[i]), data: await b64(files[i]) };
          await api('trainerFeedbackAdd', p).catch((e) => { if (e.code && e.code !== 'BUSY') throw e; return new Promise((ok) => setTimeout(ok, 2000)).then(() => api('trainerFeedbackAdd', p)); });
          done[i] = 1;
        } catch (e) { err = e; }
      }
      const n = Object.keys(done).length;
      $('#tf-bar').style.width = Math.round(n / files.length * 100) + '%';
      $('#tf-txt').textContent = 'עלו ' + n + ' מתוך ' + files.length;
      if (n) await api('trainerFeedbackDone', { batch }).catch(() => {});   // נכשל → השרת שולח לבד אחרי כמה דקות
      if (!err) { sh.close(); toast('✓ ' + (n === 1 ? 'התמונה עלתה' : imgs(n) + ' עלו')); return; }
      btn.disabled = input.disabled = false; btn.textContent = 'לנסות שוב';
      bad((n ? 'עלו ' + n + ' מתוך ' + files.length + '. ' : '') + 'לא הכל עלה: ' + err.message);
    };
  }

  // ---------- מסך נסתר: בדיקות מערכת ----------
  function viewStatus() {
    if (!isAdmin()) return (location.hash = '#/leads');
    return swr('home', 'home', {}, 'בדיקות מערכת', renderStatus);
  }
  function renderStatus(d) {
    const h = d.health || { issues: [], details: {} };
    const x = h.details || {};
    const ago = (t) => (t ? relTime(t) : 'עוד לא נרשם');
    const z = x.zoomLast;
    const perfLocal = (() => { try { return JSON.parse(LS.get('lf_perf') || '[]').slice().reverse(); } catch (e) { return []; } })();
    const perfRows = perfLocal.map((p) => `<tr><td class="nowrap">${esc(new Date(p.t).toLocaleTimeString('he-IL'))}</td><td>${esc(p.a)}</td><td>${(p.total / 1000).toFixed(1)}</td><td>${(p.server / 1000).toFixed(1)}</td></tr>`).join('');
    shell('בדיקות מערכת', `
      ${h.issues.length ? h.issues.map((i) => `<div class="health-warn">⚠️ ${esc(i)}</div>`).join('') : '<div class="notice info">✅ הכל תקין</div>'}
      <div class="section-title">טריגרים היום</div>
      <div class="card small">
        ${(x.runs || []).map((r) => `<div><b>${esc(r.label)}:</b> ${r.runs} הרצות · ממוצע ${(r.avgMs / 1000).toFixed(1)} שנ׳ · ${r.totalMin} דק׳ · אחרונה ${esc(ago(r.last))}</div>`).join('')}
        <div style="margin-top:6px"><b>סה״כ היום:</b> ${x.usedMin != null ? x.usedMin : '—'} מתוך 90 דק׳${x.prevDay ? ` · אתמול: ${Math.round(x.prevDay.ms / 6000) / 10} דק׳` : ''}</div>
        <div class="muted">בדיקת לידים חדשים: כל ${x.watchMinutes || 1} דק׳ · טריגרים מותקנים: ${esc((x.triggers || []).join(', '))}</div>
      </div>
      <div class="section-title">זומים</div>
      <div class="card small">
        <div>טריגר שינוי ביומן: ${x.calTrigger === 'ok' ? '⚡ פעיל (+ גיבוי כל 30 דק׳)' : esc(x.calTrigger || '')}</div>
        <div>הרשאת כתיבה ליומן: ${x.calendarWrite ? '✅' : '❌'}</div>
        ${z ? `<div>אחרון: ${esc(z.name)}${z.seconds != null ? ` - עודכן תוך ${z.seconds < 120 ? z.seconds + ' שניות' : Math.round(z.seconds / 60) + ' דקות'}` : ''} (${esc(z.via || '')}, התאמה לפי ${esc(z.how || '')})</div>` : ''}
      </div>
      <div class="section-title">זמני שמירה במכשיר הזה (גרסה ${esc(APP_VERSION || '?')})</div>
      <div class="card small">${perfRows ? `<table class="mtable"><thead><tr><th>מתי</th><th>פעולה</th><th>סה״כ שנ׳</th><th>בשרת שנ׳</th></tr></thead><tbody>${perfRows}</tbody></table>` : 'עוד אין מדידות - שמרו משהו בכרטיס ליד וחזרו לכאן'}</div>
      <div class="section-title">Push</div>
      <div class="card small">${x.push ? 'Firebase מוגדר ✅' : 'Firebase לא מוגדר'}</div>`, { back: true });
  }

  // ---------- מרכז התראות ----------
  function applyNotifs(d) {
    state.unread = d.badge != null ? d.badge : (d.unread || 0);   // המונה על הפעמון: מה שהגיע מאז שנפתח מסך ההתראות
    updateBadges();
    showOnbPopup(d.onbPopups);
  }
  // ---------- פופ-אפ קליטה (20/11/2026): מאמן נקלט → סיכום + "שליחת הלינקים בווטסאפ". נשאר עד שסוגרים. ----------
  // נסגר במכשיר הזה – נשמר גם אחרי רענון (הרשימה השמורה במכשיר יכולה להיות ישנה עד שהשרת עונה)
  const onbPopClosed = new Set((() => { try { return JSON.parse(LS.get('lf_onbpop_closed') || '[]'); } catch (e) { return []; } })());
  let onbPopOpen = '', onbPopPending = false, onbPopEl = null;
  // כשהאפליקציה פתוחה ומוצגת: בדיקה מהירה לקליטות חדשות כל 3 שניות (ליאל בלבד). זו קריאה רגילה לשרת –
  // לא טריגר, ולכן לא נספרת במכסת הטריגרים היומית (27/11/2026)
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !state.session || !isAdmin() || state.viewAs) return;
    if (onbPopOpen && !onbPopPending) return;   // פופ-אפ פתוח וסופי – אין מה לבדוק
    api('onbPopups').then((r) => (onbPopOpen ? updateOnbPopup(r.popups) : showOnbPopup(r.popups))).catch(() => {});
  }, 3000);
  function showOnbPopup(list) {
    if (!isAdmin() || state.viewAs || onbPopOpen) return;
    const p = (list || []).find((x) => x && x.rid && !onbPopClosed.has(x.rid));
    if (!p) return;
    onbPopOpen = p.rid;
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop onb-pop';
    onbPopEl = wrap; fillOnbPopup(p);
    document.body.appendChild(wrap);
    api('onbPopupShown', { rid: p.rid }).catch(() => {});   // מדידת הזמן עד שהפופ-אפ על המסך
    const close = () => {
      onbPopClosed.add(p.rid); onbPopOpen = ''; onbPopPending = false; onbPopEl = null; wrap.remove();
      try { LS.set('lf_onbpop_closed', JSON.stringify([...onbPopClosed].slice(-50))); } catch (e) { /* */ }
      const cached = store.get('notifs');
      if (cached && cached.onbPopups) { cached.onbPopups = cached.onbPopups.filter((x) => x.rid !== p.rid); store.set('notifs', cached); }
      api('onbPopupClose', { rid: p.rid }).catch(() => {});
      setTimeout(() => showOnbPopup(list), 300);   // עוד מאמן שנקלט – הפופ-אפ הבא
    };
    // לחיצה מחוץ לחלון לא סוגרת – רק ✕ או הכפתור
    wrap._close = close;
    bindOnbPopup();
  }
  /** תוכן הפופ-אפ; "בתהליך..." כל עוד השלבים לא נכתבו, ומתעדכן במקום כשהם מסתיימים */
  function fillOnbPopup(p) {
    const failed = p.failed && p.failed.length;
    onbPopPending = !!p.pending;
    onbPopEl.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="קליטת מאמן">
      <div class="row"><b class="grow">${p.pending ? '⏳' : failed ? '⚠️' : '✅'} ${esc(p.name)} ${p.pending ? '- קליטה בתהליך...' : 'נקלט/ה'}${p.track ? ' · ' + esc(p.track) : ''}</b><button class="icon-btn" data-x aria-label="סגירה">✕</button></div>
      <div class="pre onb-pop-text">${esc(p.summary || '')}</div>
      ${p.wa ? `<a class="btn green" data-wa href="${esc(p.wa)}" target="_blank" rel="noopener">📲 שליחת הלינקים בווטסאפ</a>` : p.nadav ? '<div class="small">💬 נדב שולח את ההודעה בווטסאפ</div>' : `<div class="muted small">${p.pending ? 'קישור הווטסאפ יופיע כשהקליטה תסתיים' : 'אין קישור ווטסאפ (הקליטה לא הושלמה)'}</div>`}
    </div>`;
  }
  function bindOnbPopup() {
    const w = onbPopEl; if (!w || !w._close) return;
    w.querySelector('[data-x]').onclick = w._close;
    const wa = w.querySelector('[data-wa]');
    if (wa) wa.addEventListener('click', () => setTimeout(w._close, 0));
  }
  function updateOnbPopup(list) {
    const p = (list || []).find((x) => x && x.rid === onbPopOpen);
    if (!p || !onbPopEl) return;
    if (p.pending && onbPopEl.querySelector('.onb-pop-text').textContent === (p.summary || '')) return;
    fillOnbPopup(p); bindOnbPopup();
  }
  /** נפתח מסך ההתראות → המונה על הפעמון מתאפס (לכל משתמש בנפרד). "לא נקראה" ברשימה נשאר. */
  function markNotifsSeen() {
    const d = store.get('notifs');
    if (d) { d.badge = 0; store.set('notifs', d); }
    state.unread = 0; updateBadges();
    api('notifSeen').catch(() => {});
  }
  let notifsFetch = null;
  function refreshNotifs() {
    if (isTrainer()) return Promise.resolve();
    if (notifsFetch || !state.session) return notifsFetch;
    notifsFetch = api('notifications').then((d) => {
      const before = JSON.stringify(store.get('notifs'));
      store.set('notifs', d); applyNotifs(d);
      if (before !== JSON.stringify(d) && !isEditing()) rerenderNotifPages();
    }).catch(() => {}).finally(() => { notifsFetch = null; });
    return notifsFetch;
  }
  function markNotifsRead(ids, all) {
    const d = store.get('notifs');
    if (d) {
      d.items.forEach((n) => { if (all || ids.includes(n.id)) n.read = true; });
      d.unread = d.items.filter((n) => !n.read).length;
      store.set('notifs', d); applyNotifs(d);
    }
    api('notifRead', all ? { all: true } : { ids }).catch(() => {});
  }
  function relTime(ms) {
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'עכשיו';
    if (m < 60) return `לפני ${m} דק׳`;
    if (m < 24 * 60) return `לפני ${Math.round(m / 60)} שע׳`;
    return fmtTs(ms);
  }

  function viewNotifs() {
    markNotifsSeen();
    return swr('notifs', 'notifications', {}, 'התראות', (d) => { if (d.badge) markNotifsSeen(); else applyNotifs(d); renderNotifs(d); });
  }

  function renderNotifs(d) {
    const items = d.items || [];
    shell('התראות', `
      <div class="row" style="margin:4px 0 6px">
        <div class="section-title grow" style="margin:0">התראות אחרונות</div>
        ${d.unread ? '<button class="btn small secondary" data-act="read-all">סימון הכל כנקרא</button>' : ''}
      </div>
      ${items.length ? `<div class="mlist">${items.map((n) => n.type === 'onboard' ? onbNotifHtml(n) : n.type === 'meetings_run' ? meetingsNotifHtml(n) : `
        <a class="card mrow notif ${n.read ? '' : 'unread'}" href="${esc(n.link || '#/notifs')}" ${/^https:\/\/drive\.google\.com\//.test(n.link || '') ? 'target="_blank" rel="noopener"' : ''} data-nid="${esc(n.id)}">
          <div class="grow"><b>${esc(n.title)}</b><div>${esc(n.body)}</div></div>
          <span class="muted small">${esc(relTime(n.at))}</span>
        </a>`).join('')}</div>` : '<div class="empty">אין התראות עדיין</div>'}
      <a class="card mrow more-row" href="#/settings" style="margin-top:14px"><span class="ico">⚙️</span><div class="grow"><b>הגדרות התראות</b><div class="muted small">התראות לטלפון ואילו סוגים לקבל</div></div></a>`);
    $app.querySelectorAll('[data-nid]').forEach((a) => {
      a.addEventListener('click', () => { const n = items.find((x) => x.id === a.dataset.nid); if (n && !n.read) markNotifsRead([n.id]); });
    });
    // דוח הורדת פגישות: פתיחת הדוח = נקרא
    $app.querySelectorAll('details[data-mrun]').forEach((d) => {
      d.addEventListener('toggle', () => {
        if (d.open) mrunOpen.add(d.dataset.mrun); else mrunOpen.delete(d.dataset.mrun);
        const n = items.find((x) => x.id === d.dataset.mrun); if (d.open && n && !n.read) markNotifsRead([n.id]);
      });
    });
    $app.querySelectorAll('[data-onb-rerun]').forEach((b) => {
      const n = items.find((x) => x.onb && x.onb.rid === b.dataset.onbRerun);
      b.onclick = (ev) => {
        ev.stopPropagation();
        const o = n.onb;
        confirmSheet('הרצה חוזרת', `<div>להריץ שוב את הקליטה של <b>${esc(o.name)}</b>?</div><div class="muted small">מה שכבר נוצר (חבר באתר, תכניות, קובץ, שורה בתפעול) לא ייווצר שוב.</div>`,
          'להריץ שוב', () => submitOnboard({ name: o.name }, { rerun: o.rid, test: o.test }));
      };
    });
    if (items.some((n) => n.onb && n.onb.pending) && !onbNotifPoll) pollOnboardNotifs(0);
    const ra = $app.querySelector('[data-act="read-all"]');
    if (ra) ra.onclick = () => { markNotifsRead([], true); renderNotifs(store.get('notifs')); };
  }

  /** הורדת פגישות בפעמון: הכותרת (כמו בפוש), ובלחיצה – הדוח המלא כמו בטלגרם */
  const mrunOpen = new Set();   // דוחות שפתוחים – נשארים פתוחים כשהפעמון מתרענן ברקע
  function meetingsNotifHtml(n) {
    return `<div class="card notif ${n.read ? '' : 'unread'}">
      <div class="row" style="align-items:flex-start"><div class="grow"><b>${esc(n.title)}</b></div>
        <span class="muted small">${esc(relTime(n.at))}</span></div>
      ${n.body ? `<details class="mrun-report" data-mrun="${esc(n.id)}" ${mrunOpen.has(n.id) ? 'open' : ''}><summary>הדוח המלא ▾</summary><div class="mrun-text">${esc(n.body)}</div></details>` : ''}
    </div>`;
  }
  /** קליטה בפעמון: הצלחה – ווטסאפ + קובץ; כישלון – השגיאה + הרצה חוזרת; בתהליך – ⏳ */
  function onbNotifHtml(n) {
    const o = n.onb;
    const failed = o && o.failed && o.failed.length;
    return `<div class="card notif notif-onb ${n.read ? '' : 'unread'}" data-nid="${esc(n.id)}">
      <div class="row" style="align-items:flex-start"><div class="grow"><b>${esc(n.title)}</b>${n.body ? `<div>${esc(n.body)}</div>` : ''}</div>
        <span class="muted small">${esc(relTime(n.at))}</span></div>
      ${o && failed && o.errors ? `<div class="notice small">${esc(o.errors)}</div>` : ''}
      ${o && !o.pending && !o.test ? `<div class="onb-actions">
        ${!failed && o.wa ? `<a class="btn green small" href="${esc(o.wa)}" target="_blank" rel="noopener">📲 שליחה בווטסאפ</a>` : !failed && o.nadav ? '<span class="muted small">💬 נדב שולח את ההודעה</span>' : ''}
        ${!failed && o.fileUrl ? `<a class="btn secondary small" href="${esc(o.fileUrl)}" target="_blank" rel="noopener">📄 הקובץ</a>` : ''}
        ${failed ? `<button class="btn small" data-onb-rerun="${esc(o.rid)}">🔁 הרץ שוב</button>` : ''}
      </div>` : ''}
    </div>`;
  }

  function viewSettings() {
    return swr('notifs', 'notifications', {}, 'הגדרות', (d) => { applyNotifs(d); renderSettings(d); });
  }
  function renderSettings(d) {
    shell('הגדרות', `
      ${pushCardHtml(d)}
      <div class="section-title">אילו התראות לקבל</div>
      <div class="card">
        ${(d.types || []).map((t) => `<label class="toggle-row"><input type="checkbox" data-type="${esc(t.k)}" ${d.settings[t.k] ? 'checked' : ''}> ${esc(t.icon)} ${esc(t.label)}</label>`).join('')}
        <div class="muted small">מה שמכובה - לא יופיע בפעמון ולא יגיע לטלפון.</div>
        ${isAdmin() && !state.viewAs ? '<div class="muted small" style="margin-top:6px">💳 📊 🏁 בשעות 23:00-07:00 נשמרים בפעמון ונשלחים לטלפון ב-07:00 (מאוחד). ⚠️ ביטול מאוחר - תמיד מיד.</div>' : ''}
      </div>
      ${isAdmin() && !state.viewAs ? '<button class="btn secondary" data-act="notify-test" style="margin-top:12px;width:100%">🧪 שליחת התראות בדיקה (4 הסוגים)</button>' : ''}
      ${isAdmin() && !state.viewAs ? '<button class="btn secondary" data-act="onboard-test" style="margin-top:8px;width:100%">🧪 בדיקת קליטה (בלי Wix ובלי קבצים)</button>' : ''}`, { back: true });
    const ot = $app.querySelector('[data-act="onboard-test"]');
    if (ot) ot.onclick = () => confirmSheet('בדיקת קליטה',
      '<div class="small">שולח לטופס קליטה של "בדיקת אפליקציה". הסקריפט מזהה שזו בדיקה: <b>לא נוגע ב-Wix, לא יוצר קבצים, לא כותב לתפעול ולא שולח טלגרם</b> - רק מחזיר סטטוס. המצב מופיע בפעמון 🔔, והתגובה נמחקת מהטופס (בגיליון התשובות תישאר שורת בדיקה).</div>',
      'לשלוח בדיקה', () => submitOnboard({ name: 'בדיקת אפליקציה', track: 'בייסיק', email: 'app-test@example.com' }, { test: true }));
    const nt = $app.querySelector('[data-act="notify-test"]');
    if (nt) nt.onclick = () => {
      nt.disabled = true;
      api('notifyTest').then((r) => { toast('✅ ' + r.message); refreshNotifs(); })
        .catch((e) => toast(e.message, true)).finally(() => { nt.disabled = false; });
    };
    $app.querySelectorAll('[data-type]').forEach((c) => {
      c.onchange = () => {
        const cur = store.get('notifs');
        if (cur) { cur.settings[c.dataset.type] = c.checked; store.set('notifs', cur); }
        api('notifSettings', { settings: { [c.dataset.type]: c.checked } })
          .then(() => toast('נשמר ✓'))
          .catch((e) => { c.checked = !c.checked; toast('לא נשמר: ' + e.message, true); });
      };
    });
    bindPushCard(d);
  }
  function rerenderNotifPages() {
    const d = store.get('notifs') || { items: [], types: [], settings: {} };
    if (location.hash === '#/settings') renderSettings(d);
    else if (location.hash === '#/notifs') renderNotifs(d);
    else if (isTrainer() && /^#\/tcoach\/?$/.test(location.hash) && store.get('trainer')) renderTCoach(store.get('trainer'));   // כרטיס ההתראות של נדב
  }

  // ---------- Push לטלפון (Firebase Cloud Messaging) ----------
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => !!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches));
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const firebaseReady = () => !!(CFG.firebase && CFG.firebase.projectId && CFG.vapidKey);

  function pushState() {
    if (!firebaseReady()) return 'not-configured';
    if (isIOS && !isStandalone()) return 'ios-home';
    if (!pushSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission === 'granted' && LS.get('lf_push_token')) return 'on';
    return 'off';
  }

  function pushCardHtml(d) {
    const st = pushState();
    const iosHelp = `<ol class="small steps">
        <li>פתחו את האפליקציה ב-<b>Safari</b> (לא בכרום ולא מתוך וואטסאפ).</li>
        <li>לחצו על כפתור השיתוף <b>⬆️</b> בתחתית המסך.</li>
        <li>גללו ובחרו <b>"הוספה למסך הבית"</b> ← <b>"הוספה"</b>.</li>
        <li>סגרו את Safari, פתחו את האפליקציה <b>מהאייקון במסך הבית</b>, וחזרו למסך הזה.</li>
      </ol><div class="muted small">באייפון אפל מאפשרת התראות לאתר רק כשהוא מותקן במסך הבית (iOS 16.4 ומעלה).</div>`;
    const body = {
      'not-configured': `<div class="muted small">ההתראות לטלפון עוד לא הוגדרו (Firebase). בינתיים ההתראות מופיעות כאן, בפעמון 🔔.</div>`,
      'ios-home': `<div>כדי לקבל התראות באייפון צריך קודם להוסיף את האפליקציה למסך הבית:</div>${iosHelp}`,
      unsupported: `<div class="muted small">הדפדפן הזה לא תומך בהתראות. ההתראות יופיעו כאן, בפעמון 🔔.</div>`,
      denied: `<div>ההתראות חסומות בטלפון הזה.</div><div class="muted small">${isIOS ? 'כדי לפתוח: הגדרות האייפון ← התראות ← "צוות ליאל פיטנס" ← לאפשר התראות.' : 'כדי לפתוח: לחצו על סמל המנעול ליד הכתובת ← התראות ← לאפשר, ורעננו.'}</div>`,
      on: `<div>✅ התראות פעילות בטלפון הזה</div>
        <div class="row" style="margin-top:8px"><button class="btn small secondary" data-act="push-test">שליחת התראת בדיקה</button><button class="btn small ghost" data-act="push-off">כיבוי בטלפון הזה</button></div>`,
      off: `<div class="muted small">קבלו התראה לטלפון גם כשהאפליקציה סגורה.</div>
        <button class="btn" data-act="push-on" style="margin-top:8px">🔔 הפעלת התראות בטלפון הזה</button>
        ${isIOS ? '' : '<div class="muted small" style="margin-top:6px">באייפון: צריך קודם להוסיף את האפליקציה למסך הבית מ-Safari.</div>'}`,
    }[st];
    return `<div class="card push-card"><b>התראות לטלפון</b>${body}</div>`;
  }

  function bindPushCard() {
    const on = $app.querySelector('[data-act="push-on"]');
    if (on) on.onclick = () => enablePush(on);
    const t = $app.querySelector('[data-act="push-test"]');
    if (t) t.onclick = () => {
      t.disabled = true;
      api('pushTest').then((r) => toast(r.sent ? 'נשלחה התראת בדיקה ✓' : (r.message || 'לא נשלח'), !r.sent))
        .catch((e) => toast(e.message, true)).finally(() => { t.disabled = false; });
    };
    const off = $app.querySelector('[data-act="push-off"]');
    if (off) off.onclick = () => {
      const token = LS.get('lf_push_token');
      LS.del('lf_push_token');
      if (token) api('pushUnregister', { token }).catch(() => {});
      toast('ההתראות לטלפון הזה כובו');
      rerenderNotifPages();
    };
  }

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('טעינה נכשלה'));
      document.head.appendChild(s);
    });
  }
  const FB_VER = '10.12.2';
  async function fcmToken() {
    await loadScript(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app-compat.js`);
    await loadScript(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-messaging-compat.js`);
    if (!window.firebase.apps.length) window.firebase.initializeApp(CFG.firebase);
    const reg = await navigator.serviceWorker.ready;
    return window.firebase.messaging().getToken({ vapidKey: CFG.vapidKey, serviceWorkerRegistration: reg });
  }
  function deviceName() {
    const ua = navigator.userAgent;
    return (isIOS ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'דפדפן') + (isStandalone() ? ' (מסך הבית)' : '');
  }

  async function enablePush(btn) {
    if (state.viewAs) return toast('חזרו לתצוגה שלכם כדי להפעיל התראות', true);
    btn.disabled = true; btn.textContent = 'מפעיל…';
    try {
      // חייב להיות ישר מהלחיצה (באייפון אחרת החלון לא נפתח)
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('לא אושרו התראות', true); rerenderNotifPages(); return; }
      const token = await fcmToken();
      if (!token) throw new Error('לא התקבל מזהה מכשיר');
      await api('pushRegister', { token, device: deviceName(), oldToken: LS.get('lf_push_token') || '' });
      LS.set('lf_push_token', token); LS.set('lf_push_checked', String(Date.now()));
      toast('✅ ההתראות הופעלו');
      api('pushTest').catch(() => {});
    } catch (e) {
      toast('לא הצלחתי להפעיל התראות: ' + e.message, true);
    }
    rerenderNotifPages();
  }

  /** פעם ביום: מוודא שהמזהה של הטלפון עדיין בתוקף (גוגל מחליפה אותו מדי פעם) */
  function refreshPushToken() {
    if (pushState() !== 'on' || state.viewAs) return;   // גם לנדב (14/12/2026) – המזהה של הטלפון שלו נשאר בתוקף
    if (Date.now() - Number(LS.get('lf_push_checked') || 0) < 864e5) return;
    fcmToken().then((token) => {
      LS.set('lf_push_checked', String(Date.now()));
      if (token && token !== LS.get('lf_push_token')) {
        return api('pushRegister', { token, device: deviceName(), oldToken: LS.get('lf_push_token') || '' }).then(() => LS.set('lf_push_token', token));
      }
    }).catch(() => {});
  }

  // לחיצה על התראה: ה-service worker מבקש לפתוח מסך / ההתראות התעדכנו
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const m = e.data || {};
      if (m.type === 'notif') refreshNotifs();
      if (m.type === 'open') { if (m.id) markNotifsRead([m.id]); if (m.link) location.hash = m.link.replace(/^.*#/, '#'); }
    });
  }

  // ---------- נתב ----------
  let lastRoutePage = null;
  function route() {
    navSeq++;
    if (!state.session) return renderLogin();
    tabTrack();
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    const page = parts[0];
    // נדב: רק 4 המסכים שלו
    if (isTrainer()) return ['tpay', 'tcoach', 'tbonus'].includes(page) ? viewTrainer(page) : location.replace('#/tcoach');
    const fromPage = lastRoutePage; lastRoutePage = page;
    if (page === 'home' && isAdmin()) return viewHome();
    // כניסה למסך הלידים ממסך אחר / פתיחת האפליקציה (לא חזרה מכרטיס ליד) → ברירת המחדל (ליאל)
    if (page === 'leads' && isAdmin() && fromPage !== 'leads' && fromPage !== 'lead') resetLeadsScope();
    if (page === 'leads') return viewLeads();
    if (page === 'lead' && parts[1]) return viewLead(decodeURIComponent(parts[1]));
    if (page === 'untreated') return viewUntreated();
    if (page === 'ghosting') return viewGhosting();
    if (page === 'month') return viewMonth();
    if (page === 'zooms') return viewZooms();
    if (page === 'notifs') return viewNotifs();
    if (page === 'status') return viewStatus();
    if (page === 'settings') return viewSettings();
    if (isAdmin()) {
      if (page === 'coaches') { coachFilter = parts[1] === 'low' || parts[1] === 'done' ? parts[1] : 'active'; return viewCoaches(); }
      if (page === 'coach' && parts[1]) return viewCoach(decodeURIComponent(parts[1]));
      if (page === 'finance') {
        if (parts[1] === 'debts') { finView = 'cur'; finSel = null; finYear = null; const go = () => { const el = $app.querySelector('.debts'); if (el) el.scrollIntoView({ block: 'start' }); }; const r = viewFinance(); setTimeout(go, 60); return r; }
        return viewFinance();
      }
      if (page === 'more') return viewMore();
      if (page === 'tpay') return viewTrainer('tpay');   // שכר נדב
      if (page === 'onboard') return viewOnboard();
      if (page === 'onb') { refreshNotifs(); return viewNotifs(); }   // לחיצה על Push של קליטה → האפליקציה נפתחת והפופ-אפ קופץ
    }
    location.replace(homeHash());
  }

  function applyMe(me) {
    state.role = me.role; state.realRole = me.realRole || me.role;
    state.email = me.email; state.bookingUrl = me.bookingUrl; state.bookingEmbedUrl = me.bookingEmbedUrl || '';
    if (me.undoCount != null) state.undoCount = me.undoCount;
    if (me.redoCount != null) state.redoCount = me.redoCount;
    updateUndoBtn();
    LS.set('lf_role', state.realRole);
    if (state.viewAs && state.realRole !== 'admin') { state.viewAs = ''; LS.del('lf_viewas'); }
  }

  async function boot() {
    if (!state.session) return renderLogin();
    // אם כבר נכנסו בעבר – מציגים מיד, ובודקים את החיבור ברקע
    const cachedMe = store.get('me');
    const checkMe = api('me').then((me) => {
      const changed = !cachedMe || cachedMe.role !== me.role || cachedMe.realRole !== me.realRole;
      applyMe(me); store.set('me', me);
      return changed;
    });
    if (cachedMe) {
      applyMe(cachedMe);
      checkMe.then((changed) => { if (changed) route(); })
        .catch((e) => { if (e.code === 'FORBIDDEN') renderLogin(e.message); });
    } else {
      try { await checkMe; } catch (e) {
        if (e.code === 'AUTH' || e.code === 'FORBIDDEN') return renderLogin(e.code === 'FORBIDDEN' ? e.message : '');
        return errorView('Liel Fitness', e);
      }
    }
    window.onhashchange = route;
    if (!location.hash || location.hash === '#/' ) location.replace(homeHash());
    const openedFrom = new URLSearchParams(location.search).get('n');
    if (openedFrom) history.replaceState(null, '', location.pathname + location.hash);
    route();
    setTimeout(replayOutbox, 300);   // שינויים שלא אושרו מהפעם הקודמת
    refreshAlerts();
    const nc = store.get('notifs'); if (nc) applyNotifs(nc);
    refreshNotifs().then(() => { if (openedFrom && openedFrom !== 'test') markNotifsRead([openedFrom]); });
    setInterval(() => { if (document.visibilityState === 'visible') refreshNotifs(); }, 60000);
    setTimeout(refreshPushToken, 5000);
    setTimeout(() => prefetchAll(false), 400);
    // רענון ברקע כשחוזרים לאפליקציה
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.session) {
        if (pendingBooking && Date.now() - pendingBooking.at < 30 * 60000) { watchBooking(pendingBooking.lead); pendingBooking = null; }
        refreshAlerts(); refreshNotifs(); softRefresh();
        if (obAll().length && !syncN) replayOutbox();
        setTimeout(() => prefetchAll(false), 1500);
      }
    });
    // Ctrl+Z / Ctrl+Y (כשלא מקלידים בשדה)
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || isEditing()) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoLast(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redoLast(); }
    });
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  boot();
})();
