/**
 * הסקשן של נדב (ליאל, 13/12/2026) – תפקיד trainer.
 * נדב מקבל מהשרת רק את המאמנים שבתפעול "מלווה: נדב", את הפגישות שלו (עמודה L "מלווה" = נדב ב"יומן פגישות"),
 * את סרטוני העדות שסימן ואת ההפניות שלו (שם + תאריך בלבד). בלי סכומים/מחירים של מאמנים, בלי לידים, בלי שום דבר של שי.
 * תשלום: פגישה שחויבה · סרטון עדות · הפנייה שנקלטה (בחודש הקליטה). הסכומים: LocalConfig.gs → pay.trainer (לא בריפו).
 */
const TRAINER_NAME_ = 'נדב';
/** תנאי השכר של נדב מההגדרות הפרטיות. חסר → שגיאה, לא סכום בניחוש. */
function payTrainer_() {
  const p = (getConfig_().pay || {}).trainer;
  if (!p || !(p.meeting > 0 && p.video > 0 && p.referral > 0 && p.refOld > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(p.refFrom || '')) {
    throw apiError_('CONFIG', 'חסרים תנאי השכר בהגדרות (LocalConfig.gs → pay.trainer)');
  }
  return p;
}
// 28/12/2026 (ליאל): סכום ההפנייה השתנה, רק למאמנים שנקלטים מהתאריך הזה. קודם לכן – הסכום הישן, בלי חישוב מחדש.
/** הסכום להפנייה לפי יום הקליטה (yyyy-MM-dd) */
function trainerRefRate_(day) { const p = payTrainer_(); return day < p.refFrom ? p.refOld : p.referral; }
const TRAINER_CACHE_ = 'trainer_files_v1';
const TRAINER_TOTAL_ = { 'פרימיום': 12, 'בייסיק': 6 };
const HE_MONTHS_ = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

function trainerMonthKey_(d) { return Utilities.formatDate(d, TZ_, 'yyyy-MM'); }
function trainerMonthLabel_(k) { const p = k.split('-'); return HE_MONTHS_[Number(p[1]) - 1] + ' ' + p[0]; }

/** 12 הנושאים מתוך "תכנית לימוד" בטמפלט (שורות 9-20: B נושא, C מספר פגישה). נשמר 6 שעות. */
function trainerTopics_() {
  const c = CacheService.getScriptCache();
  const hit = c.get('trainer_topics_v1');
  if (hit) return JSON.parse(hit);
  const out = [];
  try {
    const id = getConfig_().curriculumId;
    if (id) SpreadsheetApp.openById(id).getSheetByName('תכנית לימוד').getRange('B9:C20').getDisplayValues().forEach(function (r) {
      const n = Number(r[1]);
      if (n >= 1 && n <= 12 && String(r[0]).trim()) out[n - 1] = String(r[0]).trim();
    });
  } catch (e) { console.error('trainerTopics_: ' + e); }
  if (out.length) c.put('trainer_topics_v1', JSON.stringify(out), 21600);
  return out;
}

/** הפניות של נדב: תשובות בטופס הקליטה עם "מקור" = "הפנייה נדב" (בלי קליטות בדיקה, מייל כפול – פעם אחת, לפי הראשונה) */
function trainerReferrals_() {
  const out = [];
  try {
    const sh = onbResponsesSheet_(onbSs_());
    if (sh.getLastRow() < 2) return out;
    const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    const h = vals[0].map(function (x) { return String(x).trim(); });
    const cs = h.indexOf('מקור'), cn = h.indexOf('שם מלא'), ce = h.indexOf('מייל');
    if (cs < 0 || cn < 0) return out;
    const seen = {};
    vals.slice(1).forEach(function (r) {
      if (String(r[cs]).trim() !== 'הפנייה נדב' || !(r[0] instanceof Date)) return;
      const name = String(r[cn]).trim();
      if (!name || /^בדיקת אפליקציה/.test(name)) return;
      const key = ce >= 0 ? String(r[ce]).trim().toLowerCase() || name : name;
      if (seen[key]) return;
      seen[key] = 1;
      out.push({ name: name, at: r[0].getTime(), date: Utilities.formatDate(r[0], TZ_, 'dd/MM/yyyy'),
        rate: trainerRefRate_(Utilities.formatDate(r[0], TZ_, 'yyyy-MM-dd')) });
    });
  } catch (e) { console.error('trainerReferrals_: ' + e); }
  return out;
}

function trainerVideos_() {
  return sysRows_('trainerBonus').rows.filter(function (r) { return r[0]; }).map(function (r) {
    const p = String(r[1]).split('-');
    const at = p.length === 3 ? new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12).getTime() : 0;
    return { id: r[0], at: at, date: p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : r[1], coach: r[3], cancelled: !!r[6], url: r[7] || '' };
  });
}

/** קישור לקובץ "ליווי מקצועי - <שם>" (רק אם נמצא ומשותף עם המאמן). נשמר 6 שעות. */
function trainerFileUrl_(c) {
  const cache = CacheService.getScriptCache();
  const all = JSON.parse(cache.get(TRAINER_CACHE_) || '{}');
  if (all[c.name] !== undefined) return all[c.name];
  let url = '';
  try {
    const emails = c.email.toLowerCase().split(/[,;\s]+/).filter(function (e) { return e.indexOf('@') > 0; });
    const r = coachFileFind_(c.name, emails);
    if (r.state === 'found' && r.files.length) url = 'https://docs.google.com/spreadsheets/d/' + r.files[0].f.getId() + '/edit';
  } catch (e) { console.error('trainerFileUrl_: ' + e); }
  all[c.name] = url;
  try { cache.put(TRAINER_CACHE_, JSON.stringify(all), url ? 21600 : 1800); } catch (e) { /* */ }
  return url;
}

function trainerMine_(d) {
  return d.coaches.filter(function (c) { return c.mentor === TRAINER_NAME_; });
}

function actionTrainer_(req, ctx) {
  const d = coachesData_(!!req.fresh);
  const cleared = clearedLateIds_();          // "נקה" של ליאל – החלטה: לא חויבה
  const hidden = trainerHidden_();            // "נקה" של נדב – מוסתר רק אצלו (14/12/2026)
  const tracks = onbTracks_();
  const topics = trainerTopics_();
  const mine = trainerMine_(d);
  const byName = {};
  d.coaches.forEach(function (c) { byName[c.name] = c; });
  const trackOf = function (c) {
    let t = '';
    c.email.toLowerCase().split(/[,;\s]+/).some(function (e) { if (tracks[e]) { t = tracks[e]; return true; } return false; });
    return t || (c.pkg != null && c.pkg <= 6 ? 'בייסיק' : 'פרימיום');
  };

  // הפגישות שלו: רק שורות שמסומנות "נדב" בעמודה L
  const meetings = d.meetings.filter(function (m) { return m.mentor === TRAINER_NAME_ && m.coach; }).map(function (m) {
    const c = byName[m.coach];
    const paid = m.charged === 'כן';
    const late = m.status.indexOf('ביטול מאוחר') === 0;
    const total = c ? TRAINER_TOTAL_[trackOf(c)] : 12;
    let num = null;
    if (paid && c && c.pkg != null && m.left != null && m.left !== '') { num = c.pkg - Number(m.left); if (!(num >= 1)) num = null; }
    let state;
    if (paid) state = late ? 'בוטלה - חויבה' : 'התקיימה';
    else if (late) state = m.mark ? '⏳ תחויב בהורדה הבאה' : cleared[m.id] ? 'בוטלה - לא חויבה' : hidden['late|' + m.id] ? 'בוטלה - נוקתה אצלך' : 'בוטלה פחות מ-24 שעות לפני - מחכה להחלטה';
    else if (m.charged === 'הוחזרה') state = 'הוחזרה - לא בתשלום';
    else state = 'לא נספרה (בבדיקה)';
    return { id: m.id, at: m.at, date: m.date, time: m.time, coach: m.coach, num: num, total: total,
      topic: num && num <= total ? (topics[num - 1] || '') : '', state: state, paid: paid, late: late, mark: !!m.mark,
      open: late && !paid && !m.mark && !cleared[m.id] && !hidden['late|' + m.id],
      cleared: late && !paid && !m.mark && !cleared[m.id] && !!hidden['late|' + m.id] };
  }).sort(function (a, b) { return b.at - a.at; });

  // טלפונים – לפי המייל בגיליון הלידים (רק של המאמנים שלו)
  const phones = {};
  try {
    const byEmail = {};
    cachedLeads_(ctx.cfg).leads.forEach(function (l) { const e = String(l.email || '').trim().toLowerCase(); if (e && l.phone) byEmail[e] = l.phone; });
    mine.forEach(function (c) { c.email.toLowerCase().split(/[,;\s]+/).some(function (e) { if (byEmail[e]) { phones[c.name] = byEmail[e]; return true; } return false; }); });
  } catch (e) { /* */ }

  const coaches = mine.map(function (c) {
    const track = trackOf(c), total = TRAINER_TOTAL_[track];
    let done = c.pkg != null && c.left != null ? c.pkg - c.left : 0;
    done = Math.max(0, Math.min(total, done));
    const ems = c.email.toLowerCase().split(/[,;\s]+/).filter(function (e) { return e.indexOf('@') > 0; });
    // היסטוריית הפגישות של המאמן (כל השורות שלו ב"יומן פגישות" – תאריך, שעה, סטטוס; בלי סכומים)
    const history = d.meetings.filter(function (m) { return m.coach === c.name || (m.email && ems.indexOf(m.email) >= 0); })
      .sort(function (a, b) { return b.at - a.at; })
      .map(function (m) { return { date: m.date, time: m.time, status: m.status, charged: m.charged === 'כן' }; });
    return { name: c.name, track: track, done: done, total: total, next: done < total ? (topics[done] || '') : '',
      phone: phones[c.name] || '', fileUrl: trainerFileUrl_(c), left: c.left, pkg: c.pkg, history: history };
  });
  const mineSet = {};
  mine.forEach(function (c) { mineSet[c.name] = 1; });
  // "לא בוצעה פגישה 3 שבועות" – רק המאמנים שלו, בלי מה שליאל ניקתה ובלי מה שהוא ניקה אצלו
  const gv = coachGapView_();
  const gap = gv ? { at: gv.at, rows: gv.rows.filter(function (r) { return mineSet[r.name] && !hidden['gap|' + gapKey_(r.name, r.last)]; }) } : null;
  const calls = trainerCallsOpen_().filter(function (x) { return mineSet[x.name]; });

  const pay = payTrainer_(), rates = { meeting: pay.meeting, video: pay.video, referral: pay.referral };
  const videos = trainerVideos_();
  const referrals = trainerReferrals_();
  const nowKey = trainerMonthKey_(new Date());
  const months = {};
  const mon = function (k) { return months[k] = months[k] || { key: k, label: trainerMonthLabel_(k), meetings: 0, videos: 0, referrals: 0, refLines: [], manual: [] }; };
  mon(nowKey);
  meetings.forEach(function (m) { if (m.paid && m.at) mon(trainerMonthKey_(new Date(m.at))).meetings++; });
  videos.forEach(function (v) { if (!v.cancelled && v.at) mon(trainerMonthKey_(new Date(v.at))).videos++; });
  referrals.forEach(function (r) {
    const m = mon(trainerMonthKey_(new Date(r.at)));
    m.referrals++;
    // שורה לכל סכום – בדצמבר 2026 יכולים להיות שני סכומי הפנייה
    const ln = m.refLines.filter(function (x) { return x.rate === r.rate; })[0];
    if (ln) ln.n++; else m.refLines.push({ rate: r.rate, n: 1 });
  });
  // בונוס ידני של ליאל (14/12/2026) – בלי מה שבוטל
  sysRows_('trainerAdj').rows.forEach(function (r) {
    if (!r[0] || r[6] || !/^\d{4}-\d{2}$/.test(r[1])) return;
    mon(r[1]).manual.push({ id: r[0], amount: Number(r[2]) || 0, note: r[3] });
  });
  const list = Object.keys(months).sort().reverse().map(function (k) {
    const m = months[k];
    if (!m.refLines.length) m.refLines.push({ rate: trainerRefRate_(k + '-31'), n: 0 });   // חודש בלי הפניות – הסכום שהיה בתוקף בו
    m.total = m.meetings * rates.meeting + m.videos * rates.video + m.refLines.reduce(function (s, x) { return s + x.n * x.rate; }, 0) +
      m.manual.reduce(function (s, x) { return s + x.amount; }, 0);
    return m;
  });
  return {
    bonusMonths: salBonusMonths_(),
    rates: rates, months: list, nowKey: nowKey, meetings: meetings, coaches: coaches, gap: gap, calls: calls,
    intakes: trainerIntakes_(mine).filter(function (x) { return !x.sent; }), waFrom: trainerCfg_().waNumber,
    videos: videos.filter(function (v) { return !(v.cancelled && hidden['video|' + v.id]); }).map(function (v) { return Object.assign({}, v, { canUndo: !v.cancelled && v.at && trainerMonthKey_(new Date(v.at)) === nowKey }); })
      .sort(function (a, b) { return b.at - a.at; }),
    referrals: referrals.sort(function (a, b) { return b.at - a.at; }),
    coachNames: mine.map(function (c) { return c.name; }),
  };
}

/** סרטון עדות: הוספה (לחודש הנוכחי, מיד) או ביטול – רק בחודש הנוכחי */
function actionTrainerVideo_(req, ctx) {
  const t = sysRows_('trainerBonus');
  // "נקה" לסרטון שבוטל – מוסתר מהרשימה (14/12/2026). רק סרטון מבוטל.
  if (req.hide) {
    const r = t.rows.filter(function (x) { return x[0] === String(req.hide); })[0];
    if (!r) throw apiError_('NOT_FOUND', 'הסרטון לא נמצא');
    if (!r[6]) throw apiError_('BAD_REQUEST', 'אפשר לנקות רק סרטון שבוטל');
    return trainerHideSet_('video|' + r[0], r[3], !req.unhide);
  }
  if (req.undo) {
    const id = String(req.undo);
    for (let i = 0; i < t.rows.length; i++) {
      const r = t.rows[i];
      if (r[0] !== id) continue;
      if (r[6]) return { ok: true };
      if (String(r[1]).slice(0, 7) !== trainerMonthKey_(new Date())) throw apiError_('BAD_REQUEST', 'אפשר לבטל רק סרטון מהחודש הנוכחי');
      t.sh.getRange(i + 2, 7).setValue(Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm'));
      return { ok: true };
    }
    throw apiError_('NOT_FOUND', 'הסרטון לא נמצא');
  }
  const coach = String(req.coach || '').trim();
  if (coach && !trainerMine_(coachesData_(false)).some(function (c) { return c.name === coach; })) throw apiError_('BAD_REQUEST', 'המאמן לא ברשימה שלך');
  // סרטון נרשם רק אחרי שהקובץ עלה לתיקייה (ליאל, 14/12/2026)
  const up = trainerUploadGet_(req.uid, ctx);
  const fileId = String(req.fileId || up.fileId || '');
  if (!/^[\w-]{10,}$/.test(fileId)) throw apiError_('BAD_REQUEST', 'הסרטון עוד לא עלה עד הסוף');
  const f = trainerDrive_('get', 'https://www.googleapis.com/drive/v3/files/' + fileId + '?fields=id,name,size,parents,trashed');
  if (!f || f.trashed || (f.parents || []).indexOf(trainerVideoFolder_()) < 0) throw apiError_('BAD_REQUEST', 'הסרטון לא נמצא בתיקיית העדויות - נסו להעלות שוב');
  const link = 'https://drive.google.com/file/d/' + fileId + '/view';
  const id = 'v' + Date.now().toString(36);
  if (t.rows.some(function (r) { return r[7] === link; })) return { ok: true, duplicate: true };
  if (!String(t.sh.getRange(1, 8).getValue()).trim()) t.sh.getRange(1, 8).setValue('קובץ').setFontWeight('bold');
  t.sh.appendRow([id, Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd'), 'סרטון עדות', coach, Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm'), ctx.email, '', link]);
  CacheService.getScriptCache().remove('tvup:' + up.uid);
  notify_('video_new', { title: '🎬 סרטון עדות חדש - נדב' + (coach ? ' (' + coach + ')' : ''), text: 'נשמר בתיקייה "' + TRAINER_VIDEO_FOLDER_ + '"', link: '#/tpay' });
  return { ok: true, id: id };
}

/**
 * ביטול מאוחר של מאמן שלו: חויבה (= "לחייב" של ליאל: יורדת בהורדה הבאה, נכנסת לתשלום) / לבטל סימון /
 * לא חויבה (= "נקה") / לבטל "לא חויבה". נבדק כאן שהפגישה באמת שלו.
 */
function actionTrainerLate_(req, ctx) {
  const id = String(req.id || '');
  const d = coachesData_(true);
  const m = d.meetings.filter(function (x) { return x.id === id; })[0];
  const mineNames = {};
  trainerMine_(d).forEach(function (c) { mineNames[c.name] = 1; });
  if (!m || m.mentor !== TRAINER_NAME_ || !mineNames[m.coach] || m.status.indexOf('ביטול מאוחר') !== 0) throw apiError_('NOT_FOUND', 'הביטול לא נמצא ברשימה שלך');
  if (m.charged === 'כן') throw apiError_('BAD_REQUEST', 'הפגישה כבר חויבה בהורדה');
  if (req.do === 'charge' || req.do === 'uncharge') {
    if (req.do === 'charge') trainerHideSet_('late|' + id, m.coach, false);
    return actionLateCharge_({ id: id, want: req.do === 'charge' }, ctx);
  }
  // "נקה" של נדב – מסתיר רק אצלו; אצל ליאל השורה נשארת עד שהיא מנקה (14/12/2026)
  if (req.do === 'nocharge') return trainerHideSet_('late|' + id, m.coach, true);
  if (req.do === 'undoNocharge') return trainerHideSet_('late|' + id, m.coach, false);
  throw apiError_('BAD_REQUEST', 'פעולה לא מוכרת');
}

// ---------- "נקה" של נדב – מוסתר רק אצלו (ליאל, 14/12/2026) ----------
// מפתחות: 'late|<מזהה פגישה>' (ביטול מאוחר), 'gap|<מאמן>|<פגישה אחרונה>' (לא בוצעה פגישה 3 שבועות)
function trainerHidden_() {
  const out = {};
  sysRows_('trainerHide').rows.forEach(function (r) { if (r[0]) out[r[0]] = 1; });
  return out;
}
function trainerHideSet_(key, coach, on) {
  const t = sysRows_('trainerHide');
  if (!on) { for (let i = t.rows.length - 1; i >= 0; i--) if (t.rows[i][0] === key) t.sh.deleteRow(i + 2); return { ok: true }; }
  if (!t.rows.some(function (r) { return r[0] === key; })) t.sh.appendRow([key, Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm'), String(coach || '')]);
  return { ok: true };
}
function trainerMineNames_() {
  const out = {};
  trainerMine_(coachesData_(false)).forEach(function (c) { out[c.name] = 1; });
  return out;
}
/** "נקה" / ↶ על "לא בוצעה פגישה 3 שבועות" – רק למאמן שלו */
function actionTrainerGapHide_(req, ctx) {
  const name = String(req.name || '').trim();
  if (!trainerMineNames_()[name]) throw apiError_('NOT_FOUND', 'המאמן לא ברשימה שלך');
  return trainerHideSet_('gap|' + gapKey_(name, req.last || null), name, !req.undo);
}

// ---------- שיחות פתיחה (ליאל, 14/12/2026) ----------
// שורה נוצרת כשמאמן משויך לנדב: בקליטה (מלווה נדב) או כשליאל משנה מלווה לנדב בכרטיס המאמן. נדב מסמן "בוצע" / "נקה".
function trainerCallsOpen_() {
  return sysRows_('trainerCalls').rows.filter(function (r) { return r[0] && !r[3]; })
    .map(function (r) { return { name: r[0], date: r[1], via: r[2] }; });
}
function trainerCallAdd_(name, via) {
  try {
    name = String(name || '').trim();
    if (!name) return;
    const t = sysRows_('trainerCalls');
    if (t.rows.some(function (r) { return r[0] === name && !r[3]; })) return;   // כבר יש שיחה פתוחה
    t.sh.appendRow([name, Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy'), via, '', '']);
  } catch (e) { console.warn('trainerCallAdd_: ' + e); }
}
function actionTrainerCall_(req, ctx) {
  const name = String(req.name || '').trim();
  if (!trainerMineNames_()[name]) throw apiError_('NOT_FOUND', 'המאמן לא ברשימה שלך');
  const t = sysRows_('trainerCalls');
  const stamp = Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm');
  for (let i = t.rows.length - 1; i >= 0; i--) {
    const r = t.rows[i];
    if (r[0] !== name) continue;
    if (req.do === 'undo') { if (r[3]) { t.sh.getRange(i + 2, 4, 1, 2).setValues([['', stamp]]); return { ok: true }; } continue; }
    if (r[3]) continue;
    t.sh.getRange(i + 2, 4, 1, 2).setValues([[req.do === 'done' ? 'בוצע' : 'נוקה', stamp]]);
    return { ok: true };
  }
  if (req.do === 'undo') return { ok: true };
  throw apiError_('NOT_FOUND', 'שיחת הפתיחה לא נמצאה');
}

// ---------- הודעת הקליטה של מאמן של נדב – "קלוט אותו" (ליאל, 29/12/2026) ----------
const TRAINER_CFG_BOOKING_ = 'קישור לקביעת פגישות';
const TRAINER_CFG_WA_ = 'מספר עסקי (ווטסאפ)';
/** ההגדרות של נדב: הלשונית "הגדרות נדב" בגיליון המערכת. נוצרת בפעם הראשונה עם הקישור מ-LocalConfig; אחר כך רק הלשונית קובעת. */
function trainerCfg_() {
  const t = sysRows_('trainerCfg');
  if (!t.rows.length) {
    const url = String(getConfig_().nadavBookingSeed || '');
    t.sh.getRange(2, 1, 2, 2).setValues([[TRAINER_CFG_BOOKING_, url], [TRAINER_CFG_WA_, '']]);
    return { bookingUrl: url, waNumber: '' };
  }
  const val = function (k) { const r = t.rows.filter(function (x) { return x[0] === k; })[0]; return r ? String(r[1]).trim() : ''; };
  return { bookingUrl: val(TRAINER_CFG_BOOKING_), waNumber: val(TRAINER_CFG_WA_) };
}
/**
 * הקליטות של המאמנים שלו: { rid, name, phone, date, ready, wa, sent }. כמה הרצות של אותה קליטה (הרצה חוזרת) = פריט אחד.
 * ready רק כשקובץ הלימוד נוצר. מאמן שליאל העביר לנדב מכרטיס המאמן לא נמצא כאן (אין בשורה שלו סימון).
 */
function trainerIntakes_(mine) {
  const out = [];
  try {
    const emails = {};
    mine.forEach(function (c) { c.email.toLowerCase().split(/[,;\s]+/).forEach(function (e) { if (e) emails[e] = c.name; }); });
    const groups = {}, order = [];
    onbRows_(true).forEach(function (r) {   // מהחדשה לישנה
      const e = String(r.email).trim().toLowerCase();
      if (r.test || !emails[e]) return;
      if (!groups[e]) { groups[e] = { rows: [], closed: false }; order.push(e); }
      const g = groups[e];
      if (g.closed) return;
      g.rows.push(r);
      if (/^נוסף/.test(r.steps[4].value)) g.closed = true;   // השורה שבה נוסף לתפעול = תחילת הקליטה הזו
    });
    if (!order.some(function (e) { return groups[e].rows[0].nadav; })) return out;
    const sent = {};
    sysRows_('trainerIntake').rows.forEach(function (r) { if (r[0]) sent[r[0]] = 1; });
    const url = trainerCfg_().bookingUrl;
    order.forEach(function (e) {
      const rows = groups[e].rows;
      if (!rows[0].nadav) return;
      const good = rows.filter(function (r) { return r.nadav && String(r.fileUrl).trim(); })[0];
      const link = /^https:\/\/\S+$/.test(url);
      out.push({ rid: (good || rows[0]).rid, rids: rows.map(function (r) { return r.rid; }), name: emails[e], phone: rows[0].phone, date: String(rows[rows.length - 1].at).slice(0, 10),
        ready: !!good && link, noLink: !!good && !link,
        wa: good && link ? good.wa.split(ONB_NADAV_MARK_).join(encodeURIComponent(url)) : '',
        sent: rows.some(function (r) { return sent[r.rid]; }) });
    });
  } catch (err) { console.error('trainerIntakes_: ' + err); }
  return out;
}
/** "כן, נשלח" / ↶. רק נדב עצמו (לא ב"תצוגה כמו נדב") */
function actionTrainerIntake_(req, ctx) {
  if (ctx.realRole !== 'trainer') throw apiError_('FORBIDDEN', 'רק נדב יכול לסמן שההודעה נשלחה');
  const rid = String(req.rid || '');
  const it = trainerIntakes_(trainerMine_(coachesData_(false))).filter(function (x) { return rid && x.rids.indexOf(rid) >= 0; })[0];
  if (!it) throw apiError_('NOT_FOUND', 'הקליטה לא נמצאה ברשימה שלך');
  const t = sysRows_('trainerIntake');
  if (req.do === 'undo') {
    for (let i = t.rows.length - 1; i >= 0; i--) if (it.rids.indexOf(t.rows[i][0]) >= 0) t.sh.deleteRow(i + 2);
    return { ok: true };
  }
  if (req.do !== 'sent') throw apiError_('BAD_REQUEST', 'פעולה לא מוכרת');
  if (!it.ready) throw apiError_('BAD_REQUEST', 'הקליטה עוד לא הושלמה');
  if (!it.sent) t.sh.appendRow([rid, it.name, Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm')]);
  return { ok: true };
}

// ---------- הפניית מאמן (ליאל, 14/12/2026) ----------
// נדב מוסיף ליד: שם "<שם> (דרך נדב)", מקור "הפנייה נדב". ליאל ושי מקבלים "ליד חדש" כמו לידים מהאתר.
// נדב לא רואה לידים: אם הטלפון כבר קיים – רק "כבר במערכת", בלי שום פרט של הליד הקיים.
const TRAINER_REF_SUFFIX_ = ' (דרך נדב)';
function actionTrainerRefer_(req, ctx) {
  const name = String(req.name || '').trim().replace(/\s*\(דרך נדב\)\s*$/, '').slice(0, 80);
  if (!name) throw apiError_('BAD_REQUEST', 'חסר שם');
  const out = actionAddLead_({ name: name + TRAINER_REF_SUFFIX_, phone: String(req.phone || '').trim(), email: String(req.email || '').trim().toLowerCase(),
    source: 'הפנייה נדב' }, ctx, { who: TRAINER_NAME_ });
  if (out && out.duplicate) return { exists: true };
  return { ok: true };
}

// ---------- סרטוני עדות: העלאה לתיקייה "עדויות מאמנים - צוות" (ליאל, 14/12/2026) ----------
// הרשאה מצומצמת drive.file: השרת נוגע רק בתיקייה ובקבצים שהוא עצמו יצר. בשאר הדרייב – קריאה בלבד, כמו קודם.
// ההעלאה: השרת פותח "סשן העלאה" בדרייב; הטלפון שולח את הקובץ בחלקים – ישר לדרייב, ואם הדפדפן חוסם – דרך השרת.
const TRAINER_VIDEO_FOLDER_ = 'עדויות מאמנים - צוות';
const TRAINER_VIDEO_MAX_ = 2 * 1024 * 1024 * 1024;   // 2GB
function trainerDrive_(method, url, body) {
  const opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  const r = UrlFetchApp.fetch(url, opt);
  const code = r.getResponseCode();
  if (code === 404) return null;
  if (code >= 300) throw apiError_('ERROR', 'דרייב: ' + code + ' ' + String(r.getContentText()).slice(0, 200));
  try { return JSON.parse(r.getContentText() || '{}'); } catch (e) { return {}; }
}
/** מזהה התיקייה (נוצרת בפעם הראשונה בדרייב של ליאל) */
function trainerVideoFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('TESTIMONIAL_FOLDER_ID');
  if (id) {
    const f = trainerDrive_('get', 'https://www.googleapis.com/drive/v3/files/' + id + '?fields=id,trashed');
    if (f && !f.trashed) return id;
  }
  const lock = LockService.getScriptLock();
  const got = lock.tryLock(15000);
  try {
    const again = props.getProperty('TESTIMONIAL_FOLDER_ID');
    if (again && again !== id) return again;
    const f = trainerDrive_('post', 'https://www.googleapis.com/drive/v3/files?fields=id', { name: TRAINER_VIDEO_FOLDER_, mimeType: 'application/vnd.google-apps.folder' });
    props.setProperty('TESTIMONIAL_FOLDER_ID', f.id);
    return f.id;
  } finally { if (got) lock.releaseLock(); }
}
function trainerUploadGet_(uid, ctx) {
  const raw = uid ? CacheService.getScriptCache().get('tvup:' + String(uid)) : null;
  if (!raw) throw apiError_('BAD_REQUEST', 'ההעלאה פגה - נסו להעלות שוב');
  const up = JSON.parse(raw);
  if (up.by !== ctx.email) throw apiError_('FORBIDDEN', 'ההעלאה לא שלך');
  up.uid = String(uid);
  return up;
}
function trainerUploadPut_(up) { CacheService.getScriptCache().put('tvup:' + up.uid, JSON.stringify(up), 21600); }

/** פותח סשן העלאה בדרייב. מחזיר מזהה + כתובת הסשן (כתובת חד-פעמית שמאפשרת רק את העלאת הקובץ הזה) */
function actionTrainerUploadStart_(req, ctx) {
  const size = Number(req.size), type = String(req.type || '');
  if (!/^video\//.test(type)) throw apiError_('BAD_REQUEST', 'אפשר להעלות רק סרטון');
  if (!(size > 0) || size > TRAINER_VIDEO_MAX_) throw apiError_('BAD_REQUEST', 'הסרטון גדול מ-2GB');
  const coach = String(req.coach || '').trim();
  if (coach && !trainerMineNames_()[coach]) throw apiError_('BAD_REQUEST', 'המאמן לא ברשימה שלך');
  const ext = (String(req.name || '').match(/\.[A-Za-z0-9]{2,5}$/) || [''])[0];
  const fname = 'עדות' + (coach ? ' - ' + coach : '') + ' - ' + Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH-mm') + ext;
  const origin = String(getConfig_().appUrl || '').replace(/^(https?:\/\/[^\/]+).*$/, '$1');
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,parents', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size), Origin: origin },
    payload: JSON.stringify({ name: fname, parents: [trainerVideoFolder_()], description: 'סרטון עדות - הועלה ע"י נדב מהאפליקציה' + (coach ? ' · מאמן: ' + coach : '') }),
  });
  const loc = r.getHeaders().Location || r.getHeaders().location;
  if (r.getResponseCode() !== 200 || !loc) throw apiError_('ERROR', 'דרייב לא פתח העלאה (' + r.getResponseCode() + ')');
  const up = { uid: Utilities.getUuid().replace(/-/g, '').slice(0, 16), uri: loc, size: size, coach: coach, by: ctx.email, fileId: '' };
  trainerUploadPut_(up);
  return { uid: up.uid, uri: loc };
}
/** חלק של הסרטון דרך השרת (כשהדפדפן לא מצליח לשלוח ישר לדרייב). data = base64 */
function actionTrainerUploadChunk_(req, ctx) {
  const up = trainerUploadGet_(req.uid, ctx);
  const start = Number(req.start);
  const bytes = Utilities.base64Decode(String(req.data || ''));
  if (!(start >= 0) || !bytes.length || start + bytes.length > up.size) throw apiError_('BAD_REQUEST', 'חלק לא תקין');
  const r = UrlFetchApp.fetch(up.uri, { method: 'put', contentType: 'application/octet-stream', payload: bytes, muteHttpExceptions: true, followRedirects: false,
    headers: { 'Content-Range': 'bytes ' + start + '-' + (start + bytes.length - 1) + '/' + up.size } });
  const code = r.getResponseCode();
  if (code === 200 || code === 201) {
    const j = JSON.parse(r.getContentText() || '{}');
    up.fileId = j.id || '';
    trainerUploadPut_(up);
    return { done: true, fileId: up.fileId };
  }
  if (code === 308) {
    const range = String(r.getHeaders().Range || r.getHeaders().range || '');
    const m = range.match(/-(\d+)$/);
    return { next: m ? Number(m[1]) + 1 : 0 };   // בלי Range = דרייב עוד לא שמר כלום → מתחילים מההתחלה
  }
  throw apiError_('ERROR', 'דרייב: ' + code);
}

/** להרצה פעם אחת מהעורך אחרי ההעלאה: מאשר את ההרשאה החדשה (drive.file) ויוצר את התיקייה */
function authorizeVideoUpload() {
  const id = trainerVideoFolder_();
  console.log('✅ התיקייה "' + TRAINER_VIDEO_FOLDER_ + '" מוכנה: https://drive.google.com/drive/folders/' + id);
}
