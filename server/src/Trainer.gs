/**
 * הסקשן של נדב (ליאל, 13/12/2026) – תפקיד trainer.
 * נדב מקבל מהשרת רק את המאמנים שבתפעול "מלווה: נדב", את הפגישות שלו (עמודה L "מלווה" = נדב ב"יומן פגישות"),
 * את סרטוני העדות שסימן ואת ההפניות שלו (שם + תאריך בלבד). בלי סכומים/מחירים של מאמנים, בלי לידים, בלי שום דבר של שי.
 * תשלום: פגישה שחויבה 140 · סרטון עדות 100 · הפנייה שנקלטה 500 (בחודש הקליטה).
 */
const TRAINER_NAME_ = 'נדב';
const TRAINER_RATES_ = { meeting: 140, video: 100, referral: 500 };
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
      out.push({ name: name, at: r[0].getTime(), date: Utilities.formatDate(r[0], TZ_, 'dd/MM/yyyy') });
    });
  } catch (e) { console.error('trainerReferrals_: ' + e); }
  return out;
}

function trainerVideos_() {
  return sysRows_('trainerBonus').rows.filter(function (r) { return r[0]; }).map(function (r) {
    const p = String(r[1]).split('-');
    const at = p.length === 3 ? new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12).getTime() : 0;
    return { id: r[0], at: at, date: p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : r[1], coach: r[3], cancelled: !!r[6] };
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
  const cleared = clearedLateIds_();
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
    else if (late) state = m.mark ? '⏳ תחויב בהורדה הבאה' : cleared[m.id] ? 'בוטלה - לא חויבה' : 'בוטלה פחות מ-24 שעות לפני - מחכה להחלטה שלך';
    else if (m.charged === 'הוחזרה') state = 'הוחזרה - לא בתשלום';
    else state = 'לא נספרה (בבדיקה)';
    return { id: m.id, at: m.at, date: m.date, time: m.time, coach: m.coach, num: num, total: total,
      topic: num && num <= total ? (topics[num - 1] || '') : '', state: state, paid: paid, late: late, mark: !!m.mark,
      open: late && !paid && !m.mark && !cleared[m.id], cleared: late && !paid && !m.mark && !!cleared[m.id] };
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
    return { name: c.name, track: track, done: done, total: total, next: done < total ? (topics[done] || '') : '',
      phone: phones[c.name] || '', fileUrl: trainerFileUrl_(c) };
  });

  const videos = trainerVideos_();
  const referrals = trainerReferrals_();
  const nowKey = trainerMonthKey_(new Date());
  const months = {};
  const mon = function (k) { return months[k] = months[k] || { key: k, label: trainerMonthLabel_(k), meetings: 0, videos: 0, referrals: 0 }; };
  mon(nowKey);
  meetings.forEach(function (m) { if (m.paid && m.at) mon(trainerMonthKey_(new Date(m.at))).meetings++; });
  videos.forEach(function (v) { if (!v.cancelled && v.at) mon(trainerMonthKey_(new Date(v.at))).videos++; });
  referrals.forEach(function (r) { mon(trainerMonthKey_(new Date(r.at))).referrals++; });
  const list = Object.keys(months).sort().reverse().map(function (k) {
    const m = months[k];
    m.total = m.meetings * TRAINER_RATES_.meeting + m.videos * TRAINER_RATES_.video + m.referrals * TRAINER_RATES_.referral;
    return m;
  });
  return {
    rates: TRAINER_RATES_, months: list, nowKey: nowKey, meetings: meetings, coaches: coaches,
    videos: videos.map(function (v) { return Object.assign({}, v, { canUndo: !v.cancelled && v.at && trainerMonthKey_(new Date(v.at)) === nowKey }); })
      .sort(function (a, b) { return b.at - a.at; }),
    referrals: referrals.sort(function (a, b) { return b.at - a.at; }),
    coachNames: mine.map(function (c) { return c.name; }),
  };
}

/** סרטון עדות: הוספה (100 לחודש הנוכחי, מיד) או ביטול – רק בחודש הנוכחי */
function actionTrainerVideo_(req, ctx) {
  const t = sysRows_('trainerBonus');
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
  const id = 'v' + Date.now().toString(36);
  t.sh.appendRow([id, Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd'), 'סרטון עדות', coach, Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm'), ctx.email, '']);
  return { ok: true, id: id };
}

/**
 * ביטול מאוחר של מאמן שלו: חויבה (= "לחייב" של ליאל: יורדת בהורדה הבאה, נכנסת ל-140) / לבטל סימון /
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
    if (req.do === 'charge') actionLateClear_({ id: id, undo: true }, ctx);
    return actionLateCharge_({ id: id, want: req.do === 'charge' }, ctx);
  }
  if (req.do === 'nocharge') return actionLateClear_({ id: id, coach: m.coach, date: m.date }, ctx);
  if (req.do === 'undoNocharge') return actionLateClear_({ id: id, undo: true }, ctx);
  throw apiError_('BAD_REQUEST', 'פעולה לא מוכרת');
}
