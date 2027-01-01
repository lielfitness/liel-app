/**
 * בונוס המרה חודשי לשי (01/01/2027) + סיבה ותיעוד לסימון "לא רלוונטי".
 * אחוז המרה של חודש = זומים שהתקיימו בחודש (לפי תאריך הזום, לא משנה מתי הליד נכנס) ÷ לידים רלוונטיים שנכנסו באותו חודש.
 * החודש ננעל ב-1 לחודש שאחריו ב-12:00 (זמן למלא תוצאות של זומים מהיום האחרון; זום נספר לפי התאריך שלו).
 * האחוז והסכום נשמרים אז בלשונית "בונוס המרה" בגיליון המערכת ולא משתנים יותר.
 * המדרגות והסכומים: LocalConfig.gs → pay.leads.conv (לא בריפו). התגמול הקיים (ליד + מדרגות פגישות) לא משתנה.
 */
const CONV_LOCK_HOUR_ = 12;
const IRR_ = 'לא רלוונטי';
const IRR_OTHER_ = 'אחר';
const IRR_REASONS_ = ['לא מאמן/ת ולא בהסמכה', 'מספר שגוי או לא קיים', 'ליד כפול', 'ביקש/ה להסיר', IRR_OTHER_];
const IRR_FROM_V_ = 110;   // מגרסה זו האפליקציה תמיד שולחת סיבה. גרסה ישנה שעוד פתוחה במכשיר: נשמר, ומתועד "בלי סיבה"

function payConv_() {
  const p = payLeads_().conv;
  const ok = p && /^\d{4}-\d{2}$/.test(p.from || '') && Array.isArray(p.tiers) && p.tiers.length &&
    p.tiers.every(function (t, i) { return t[0] > 0 && t[1] > 0 && (!i || t[0] > p.tiers[i - 1][0]); });
  if (!ok) throw apiError_('CONFIG', 'חסרות מדרגות בונוס ההמרה בהגדרות (LocalConfig.gs → pay.leads.conv)');
  return p;
}

/** החישוב עצמו. המדרגה לפי היחס המדויק, בלי עיגול (39.9% הוא לא 40%). */
function convCalc_(leads, month, tiers) {
  const isIrr = function (l) { return canonicalStatus_(l.status) === IRR_; };
  const relevant = leads.filter(function (l) { return l.entry && l.entry.slice(0, 7) === month && !isIrr(l); }).length;
  const held = leads.filter(function (l) {
    return l.zoomDate && l.zoomDate.slice(0, 7) === month && COUNTED_RESULTS_.indexOf(String(l.zoomResult).trim()) >= 0 && !isIrr(l);
  }).length;
  const reach = function (t) { return relevant > 0 && held * 100 >= t[0] * relevant; };
  const tier = tiers.filter(reach).length, next = tiers[tier] || null;
  return {
    month: month, held: held, relevant: relevant, pct: relevant ? held / relevant * 100 : null,
    tier: tier, amount: tier ? tiers[tier - 1][1] : 0,
    next: next ? { pct: next[0], amount: next[1], zooms: relevant ? Math.ceil(next[0] * relevant / 100 - 1e-9) - held : null } : null,
  };
}

/** הגיע זמן הנעילה של החודש: 1 לחודש שאחריו, 12:00 */
function convClosed_(month) {
  const p = month.split('-').map(Number);
  return Date.now() >= new Date(p[0], p[1], 1, CONV_LOCK_HOUR_, 0, 0).getTime();
}

function convLockedRow_(month) {
  const r = sysRows_('convLock').rows.filter(function (x) { return x[0] === month; })[0];
  if (!r) return null;
  const held = Number(r[1]), relevant = Number(r[2]);
  return { month: month, held: held, relevant: relevant, pct: relevant ? held / relevant * 100 : null, tier: Number(r[4]), amount: Number(r[5]), next: null, locked: true, lockedAt: r[6] };
}

/** נועל חודש שהסתיים (פעם אחת). קריאה טרייה של הגיליון, בנעילה – שתי הרצות במקביל לא כותבות פעמיים. */
function convLock_(month) {
  let out = null;
  withLock_(function () {
    CACHE_PATCH_ = 'skip';   // גיליון הלידים לא משתנה כאן
    out = convLockedRow_(month);
    if (out) return;
    const p = payConv_();
    const c = convCalc_(readLeads_(getConfig_()).leads, month, p.tiers);
    const at = Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm');
    sysTab_('convLock').appendRow([month, String(c.held), String(c.relevant), c.pct == null ? '' : c.pct.toFixed(2), String(c.tier), String(c.amount), at, JSON.stringify(p.tiers)]);
    SpreadsheetApp.flush();
    out = Object.assign({}, c, { next: null, locked: true, lockedAt: at });
  });
  return out;
}

/** נקרא מהבדיקה של כל דקה (גם בלילה), ולפני שמירה ב-1 לחודש. אחרי שננעל – רק בדיקה מהזיכרון. */
function convLockDue_() {
  const month = prevMonthKey_();
  if (!convClosed_(month) || month < payConv_().from) return;
  const c = CacheService.getScriptCache();
  if (c.get('conv_locked') === month) return;
  if (!convLockedRow_(month)) convLock_(month);
  c.put('conv_locked', month, 21600);
}

/** למסך השכר. חודש לפני ההתחלה → null. חודש שננעל → מה שנשמר. החודש הנוכחי, והקודם עד 1 לחודש ב-12:00 → משוער. */
function convForMonth_(leads, month) {
  const p = payConv_();
  const now = monthKey_(new Date());
  if (month < p.from || month > now) return null;
  if (convClosed_(month)) return convLockedRow_(month) || convLock_(month);
  return Object.assign(convCalc_(leads, month, p.tiers), { locked: false });
}

// ---------- "לא רלוונטי": סיבה ותיעוד ----------
/** בודק את הסיבה לפני הכתיבה. מחזיר {reason, note}. */
function irrReason_(req) {
  const reason = String(req.reason || '').trim(), note = String(req.reasonNote || '').trim().slice(0, 300);
  if (!reason) {
    if (Number(req.v) >= IRR_FROM_V_) throw apiError_('BAD_REQUEST', 'צריך לבחור סיבה ל"לא רלוונטי"');
    return { reason: '', note: '' };
  }
  if (IRR_REASONS_.indexOf(reason) < 0) throw apiError_('BAD_REQUEST', 'סיבה לא מוכרת');
  if (reason === IRR_OTHER_ && note.length < 2) throw apiError_('BAD_REQUEST', 'בסיבה "אחר" חובה לכתוב הסבר');
  return { reason: reason, note: note };
}

/** השורה האחרונה ביומן לכל ליד: {id: {at, action, who, reason, note, prev, src}} */
function irrLast_() {
  const out = {};
  sysRows_('irrLog').rows.forEach(function (r) {
    const on = r[2] === 'סומן', old = out[r[1]] || {};   // אחרי "הוחזר" זוכרים את הסיבה האחרונה – בשביל ↶ / ↷
    out[r[1]] = { at: r[0], on: on, who: r[3], reason: on ? r[4] : old.reason || '', note: on ? r[5] : old.note || '', prev: on ? r[6] : old.prev || '', src: r[7] };
  });
  return out;
}

/**
 * רושם ביומן כניסה ל"לא רלוונטי" או יציאה ממנו. לא זורק: הסטטוס כבר נשמר, ובלי רישום הליד יופיע אצל ליאל כ"בלי סיבה".
 * ↶ / ↷ ועריכה בגיליון: משווים למצב האחרון ביומן. ב-↷ חוזרת הסיבה שכבר נבחרה.
 */
function irrLog_(id, before, after, who, src, why) {
  const a = canonicalStatus_(before) === IRR_, b = canonicalStatus_(after) === IRR_;
  if (a === b) return;
  try {
    let w = why || { reason: '', note: '' };
    if (b && !why) { const last = irrLast_()[id]; if (last && src !== 'בגיליון') w = last; }
    sysTab_('irrLog').appendRow([Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm'), id, b ? 'סומן' : 'הוחזר', who, b ? w.reason || '' : '', b ? w.note || '' : '', String(before || ''), src]);
  } catch (e) { console.warn('irrLog: ' + e); }
}

/** עריכה ישירה בגיליון: אין סטטוס קודם אמין (הדבקה של כמה שורות), לכן לפי היומן. */
function irrSheetEdit_(leads, e) {
  const last = irrLast_();
  const one = leads.length === 1 && e && e.oldValue != null ? String(e.oldValue) : '';
  let who = '';
  try { const m = e && e.user ? String(e.user.getEmail() || '').toLowerCase() : ''; if (m) who = (getConfig_().names || {})[m] || USER_NAMES_BY_ROLE_[getConfig_().users[m]] || ''; } catch (x) { /* אין הרשאה לזהות */ }
  leads.forEach(function (l) {
    const now = canonicalStatus_(l.status) === IRR_, was = !!(last[l.id] && last[l.id].on);
    if (now && (!was || (one && canonicalStatus_(one) !== IRR_))) irrLog_(l.id, one, IRR_, who || 'לא ידוע', 'בגיליון', { reason: '', note: '' });
    else if (!now && (was || canonicalStatus_(one) === IRR_)) irrLog_(l.id, IRR_, l.status, who || 'לא ידוע', 'בגיליון');
  });
}

/** הרשימה של ליאל: כל הלא רלוונטיים שנכנסו בחודש, עם מי / מתי / למה */
function irrList_(leads, month) {
  const mine = leads.filter(function (l) { return l.entry && l.entry.slice(0, 7) === month && canonicalStatus_(l.status) === IRR_; });
  if (!mine.length) return [];
  const last = irrLast_();
  return mine.map(function (l) {
    const x = last[l.id] && last[l.id].on ? last[l.id] : {};
    return { id: l.id, name: l.name, entry: l.entry, at: x.at || '', who: x.who || '', reason: x.reason || '', note: x.note || '', prev: x.prev || '', src: x.src || '' };
  }).sort(function (a, b) { return a.entry < b.entry ? 1 : -1; });
}
