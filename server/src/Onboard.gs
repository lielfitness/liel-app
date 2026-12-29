/**
 * שלב 3 – קליטת מאמן מתוך האפליקציה (ליאל בלבד).
 * לא משכפלים את הקליטה: האפליקציה שולחת תגובה לטופס "קליטת מאמן חדש לליווי",
 * והסקריפט המוצמד לטופס (onFormSubmit) עושה הכל כמו היום – Wix, קובץ, שיתוף, תפעול, טלגרם.
 * בסוף הוא כותב סטטוס ללשונית "קליטות (מערכת)" בגיליון התשובות, והבדיקה של כל דקה כאן קוראת אותו,
 * שולחת Push ומעדכנת את מספר הפגישות בתפעול אם ליאל בחר מספר אחר מברירת המחדל.
 */

const ONB_DEFAULT_ = { 'פרימיום': 12, 'בייסיק': 6 };
const ONB_TAB_ = 'קליטות (מערכת)';
const ONB_COLS_ = { at: 0, rid: 1, test: 2, name: 3, email: 4, phone: 5, track: 6, wix: 7, prog: 8, file: 9, share: 10, ops: 11, fileUrl: 12, wa: 13, errors: 14, summary: 15 };
const ONB_STEPS_ = [['wix', 'Wix'], ['prog', 'תכניות'], ['file', 'קובץ'], ['share', 'שיתוף'], ['ops', 'תפעול']];

function onbPhoneOk_(p) {
  const d = String(p || '').replace(/\D/g, '');
  const local = d.indexOf('972') === 0 ? '0' + d.slice(3) : d;
  return /^05\d{8}$/.test(local) || /^0[2-9]\d{7}$/.test(local);
}

/** שולח תגובה לטופס – כמו מישהו שמילא אותו. מחזיר את מזהה התגובה. */
function onbSubmit_(v) {
  const form = FormApp.openById(getConfig_().onboardFormId);
  const resp = form.createResponse();
  const byTitle = { 'מסלול': v.track, 'שם מלא': v.name, 'מייל': v.email, 'טלפון': v.phone };
  // נדב (13/12/2026): "מלווה" ו"מקור" – רק אם השאלות כבר בטופס. בחירה שאינה ברירת המחדל בלי השאלה בטופס = שגיאה (לא נבלעת)
  const titles = form.getItems().map(function (it) { return it.getTitle().trim(); });
  if (v.mentor) { if (titles.indexOf('מלווה') >= 0) byTitle['מלווה'] = v.mentor; else if (v.mentor === 'נדב') throw apiError_('CONFIG', 'השאלה "מלווה" עוד לא נוספה לטופס - להריץ את addNadavQuestions בסקריפט הטופס'); }
  if (v.source) { if (titles.indexOf('מקור') >= 0) byTitle['מקור'] = v.source; else if (v.source === 'הפנייה נדב') throw apiError_('CONFIG', 'השאלה "מקור" עוד לא נוספה לטופס - להריץ את addNadavQuestions בסקריפט הטופס'); }
  let filled = 0;
  form.getItems().forEach(function (it) {
    const val = byTitle[it.getTitle().trim()];
    if (val == null) return;
    const T = FormApp.ItemType;
    const t = it.getType();
    if (t === T.MULTIPLE_CHOICE) resp.withItemResponse(it.asMultipleChoiceItem().createResponse(val));
    else if (t === T.LIST) resp.withItemResponse(it.asListItem().createResponse(val));
    else if (t === T.TEXT) resp.withItemResponse(it.asTextItem().createResponse(val));
    else if (t === T.PARAGRAPH_TEXT) resp.withItemResponse(it.asParagraphTextItem().createResponse(val));
    else return;
    filled++;
  });
  if (filled < 4 + (byTitle['מלווה'] ? 1 : 0) + (byTitle['מקור'] ? 1 : 0)) throw apiError_('CONFIG', 'לא מצאתי בטופס את כל השדות (מסלול, שם מלא, מייל, טלפון) - אולי שמות השאלות השתנו');
  return resp.submit().getId();
}

function onbPending_() { return readJsonProp_('ONB_PENDING', []); }
function onbSavePending_(list) { writeJsonProp_('ONB_PENDING', list.slice(-20)); }

function actionOnboard_(req, ctx) {
  let v;
  if (req.test) {
    v = { track: 'בייסיק', name: 'בדיקת אפליקציה', email: 'app-test@example.com', phone: '0500000000', n: 6, test: true };
  } else {
    v = { track: String(req.track || ''), name: String(req.name || '').trim(), email: String(req.email || '').trim().toLowerCase(),
      phone: String(req.phone || '').trim(), n: Number(req.n),
      mentor: req.mentor === 'נדב' ? 'נדב' : 'ליאל', source: req.source === 'הפנייה נדב' ? 'הפנייה נדב' : 'ליד שלי' };
    if (!ONB_DEFAULT_[v.track]) throw apiError_('BAD_REQUEST', 'מסלול לא תקין');
    if (v.name.length < 2) throw apiError_('BAD_REQUEST', 'חסר שם מלא');
    if (/^בדיקת אפליקציה/.test(v.name)) throw apiError_('BAD_REQUEST', 'השם הזה שמור לבדיקה');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) throw apiError_('BAD_REQUEST', 'מייל לא תקין');
    if (!onbPhoneOk_(v.phone)) throw apiError_('BAD_REQUEST', 'טלפון ישראלי לא תקין');
    if (!(Number.isInteger(v.n) && v.n >= 1 && v.n <= 50)) throw apiError_('BAD_REQUEST', 'מספר פגישות צריך להיות שלם בין 1 ל-50');
    if (!req.rerun) {
      const exists = coachesData_(true).coaches.some(function (c) { return c.email.toLowerCase().split(/[,;\s]+/).indexOf(v.email) >= 0; });
      if (exists) return { exists: true, message: v.name + ' כבר ברשימת המאמנים (לפי המייל) - לא נקלט שוב' };
    }
  }
  const rid = onbSubmit_(v);
  const pend = onbPending_();
  pend.push(Object.assign({ rid: rid, at: Date.now(), rerun: !!req.rerun }, v));
  onbSavePending_(pend);
  notify_('onboard', { title: '⏳ קליטה של ' + v.name + ' בתהליך' + (v.test ? ' (בדיקה)' : ''), text: v.test ? 'מצב בדיקה - בלי Wix ובלי קבצים' : v.track, link: onbLink_(rid) },
    { noQuiet: true, noPush: true, replaceLink: true });
  CacheService.getScriptCache().remove(ONB_INFO_CACHE_);
  CacheService.getScriptCache().put('onb_hot', '1', 1800);   // בזמן שהקליטה רצה – הבדיקה של כל דקה מושכת את הסטטוס כל דקה
  return { rid: rid };
}

/** הרצה חוזרת של קליטה שנכשלה: אותם פרטים שוב. הסקריפט של הטופס מדלג על מה שכבר קיים (חבר באתר, תכניות, קובץ, תפעול). */
function actionOnboardRerun_(req, ctx) {
  const row = onbRows_().filter(function (r) { return r.rid === req.rid; })[0];
  if (!row) throw apiError_('NOT_FOUND', 'הקליטה לא נמצאה');
  if (row.test) return actionOnboard_({ test: true }, ctx);
  // מלווה ומקור – מהתשובה המקורית בטופס (13/12/2026)
  const orig = { mentor: '', source: '' };
  try {
    FormApp.openById(getConfig_().onboardFormId).getResponse(req.rid).getItemResponses().forEach(function (ir) {
      const t = ir.getItem().getTitle().trim();
      if (t === 'מלווה') orig.mentor = String(ir.getResponse());
      if (t === 'מקור') orig.source = String(ir.getResponse());
    });
  } catch (e) { console.warn('rerun orig: ' + e); }
  return actionOnboard_({ rerun: true, track: row.track, name: row.name, email: row.email, phone: row.phone, n: ONB_DEFAULT_[row.track] || 6, mentor: orig.mentor, source: orig.source }, ctx);
}

// ---------- גיליון התשובות של טופס הקליטה: תמיד לפי הטופס, לא לפי ההגדרות (17/11/2026 – הגיליון הקודם נעלם) ----------
function onbSheetId_() {
  const c = CacheService.getScriptCache();
  const hit = c.get('onb_dest1');
  if (hit) return hit;
  let id = '';
  try { id = FormApp.openById(getConfig_().onboardFormId).getDestinationId(); } catch (e) { console.warn('form dest: ' + e); }
  id = id || getConfig_().onboardSheetId;
  c.put('onb_dest1', id, 3600);
  return id;
}
/** הגיליון עצמו. נכשל → שגיאה ברורה (לא מסתירים) */
function onbSs_() {
  try { return SpreadsheetApp.openById(onbSheetId_()); }
  catch (e) {
    CacheService.getScriptCache().remove('onb_dest1');
    throw apiError_('CONFIG', 'לא הצלחתי לפתוח את גיליון התשובות של טופס הקליטה (' + (e.message || e) + '). צריך לקשר את הטופס לגיליון: בטופס ← תשובות ← קישור ל-Sheets.');
  }
}
/** לשונית התשובות (זו שמקושרת לטופס), לא לשונית ריקה או "קליטות (מערכת)" */
function onbResponsesSheet_(ss) {
  return ss.getSheets().filter(function (x) { return x.getFormUrl && x.getFormUrl(); })[0] || ss.getSheets()[0];
}

// מאמן של נדב (29/12/2026): סקריפט הקליטה כותב בקישור הווטסאפ סימון במקום הקישור ליומן של נדב → נדב שולח, וליאל לא מקבל קישור
const ONB_NADAV_MARK_ = encodeURIComponent('{{NADAV_BOOKING}}');
function onbNadavWa_(wa) { return String(wa || '').indexOf(ONB_NADAV_MARK_) >= 0; }

/** raw = עם הקישור כמו שנכתב (רק לשימוש פנימי של Trainer.gs) */
function onbRows_(raw) {
  const ss = onbSs_();
  const sh = ss.getSheetByName(ONB_TAB_);
  if (!sh || sh.getLastRow() < 2) return [];
  const n = Math.min(sh.getLastRow() - 1, 40);
  return sh.getRange(sh.getLastRow() - n + 1, 1, n, 15).getDisplayValues().map(function (r) {
    const steps = ONB_STEPS_.map(function (s) { return { k: s[0], label: s[1], value: r[ONB_COLS_[s[0]]] }; });
    const failed = steps.filter(function (s) { return /נכשל/.test(s.value); }).map(function (s) { return s.label; });
    return { at: r[0], rid: r[1], test: r[2] === 'כן', name: r[3], email: r[4], phone: r[5], track: r[6],
      steps: steps, failed: failed, fileUrl: r[12], wa: !raw && onbNadavWa_(r[13]) ? '' : r[13], nadav: onbNadavWa_(r[13]), errors: r[14] };
  }).reverse();
}

function actionOnboardList_(req, ctx) {
  const rows = onbRows_();
  const pend = onbPending_().filter(function (p) { return !rows.some(function (r) { return r.rid === p.rid; }); })
    .map(function (p) { return { rid: p.rid, name: p.name, email: p.email, track: p.track, test: !!p.test, pending: true, at: Utilities.formatDate(new Date(p.at), TZ_, 'dd/MM/yyyy HH:mm') }; });
  return { items: pend.concat(rows).slice(0, 25) };
}

/** מתוך הבדיקה של כל דקה: קליטות שנשלחו מהאפליקציה ומחכות לסטטוס */
function pollOnboard_() {
  const pend = onbPending_();
  if (!pend.length) return;
  const rows = onbRows_();
  const keep = [];
  pend.forEach(function (p) {
    const r = rows.filter(function (x) { return x.rid === p.rid; })[0];
    if (!r) {
      if (Date.now() - p.at < 15 * 60000) { keep.push(p); return; }
      notify_('onboard', { title: '⚠️ קליטה של ' + p.name + ' - לא התקבלה תשובה מהטופס', text: 'בדקו בטלגרם / בגיליון התשובות', link: onbLink_(p.rid) }, { noQuiet: true, replaceLink: true });   // עם Push (23/12/2026)
      return;
    }
    // מספר פגישות שונה מברירת המחדל של המסלול → מעדכנים C ו-D בתפעול (רק אם הסקריפט הוסיף עכשיו שורה חדשה)
    let note = '';
    if (!r.test && !r.failed.length && p.n && p.n !== ONB_DEFAULT_[p.track] && /^נוסף/.test(r.steps[4].value)) {
      try { note = onbSetPackage_(p.email, p.n); } catch (e) { note = ' · ⚠️ לא עדכנתי את מספר הפגישות: ' + e.message; }
    }
    // כשלון: Push אחד בדיוק (23/12/2026). בדרך כלל הוא כבר יצא מ-onbPing_; אם לא – הגיבוי רץ עכשיו ושולח (לא מחכים לסיבוב הבא).
    // מי שתופס את הקליטה ראשון (onbClaim_) הוא היחיד ששולח, ולכן השורה למטה מעדכנת רק את הפעמון.
    if (r.failed.length) { try { onbPopupScan_(); } catch (e) { console.warn('onb fail push: ' + e); } }
    const title = r.failed.length ? '⚠️ קליטה של ' + r.name + ' נכשלה בשלב ' + r.failed.join(', ') : '✅ ' + r.name + ' נקלט/ה' + (r.test ? ' (בדיקה)' : '');
    notify_('onboard', { title: title, text: r.test ? 'מצב בדיקה - בלי Wix ובלי קבצים' : (r.track + note), link: onbLink_(p.rid) }, { noQuiet: true, noPush: true, replaceLink: true });
    if (r.test) { try { FormApp.openById(getConfig_().onboardFormId).deleteResponse(p.rid); } catch (e) { /* */ } }
    else if (!r.failed.length) CacheService.getScriptCache().remove(COACH_CNT_CACHE_);   // נקלט – המונה מתעדכן מיד
  });
  onbSavePending_(keep);
  if (!keep.length) CacheService.getScriptCache().remove('onb_hot');
  CacheService.getScriptCache().remove(ONB_INFO_CACHE_);
}

// ---------- קליטות בפעמון (ליאל בלבד): כל קליטה = פריט אחד, עם כפתור ווטסאפ / קובץ / הרצה חוזרת ----------
const ONB_INFO_CACHE_ = 'onb_info_v1';
function onbLink_(rid) { return '#/onb/' + rid; }
/** מוסיף לכל התראת קליטה את מצב הקליטה מגיליון התשובות (נקרא פעם בדקה לכל היותר) */
function onbNotifInfo_(list) {
  if (!list.some(function (n) { return n.type === 'onboard'; })) return list;
  const cache = CacheService.getScriptCache();
  let rows = null;
  const hit = cache.get(ONB_INFO_CACHE_);
  if (hit) rows = JSON.parse(hit);
  else {
    rows = onbRows_().map(function (r) { return { rid: r.rid, name: r.name, email: r.email, track: r.track, test: r.test, failed: r.failed, wa: r.wa, nadav: r.nadav, fileUrl: r.fileUrl, errors: r.errors }; });
    try { cache.put(ONB_INFO_CACHE_, JSON.stringify(rows), 60); } catch (e) { /* */ }
  }
  const pend = onbPending_();
  return list.map(function (n) {
    if (n.type !== 'onboard') return n;
    const m = /^#\/onb\/(.+)$/.exec(n.link || '');
    let r = null, p = null;
    if (m) {
      r = rows.filter(function (x) { return x.rid === m[1]; })[0] || null;
      p = r ? null : pend.filter(function (x) { return x.rid === m[1]; })[0] || null;
    } else {
      // התראות מלפני השינוי (בלי מזהה): לפי השם שבכותרת – הקליטה האחרונה של אותו שם
      r = rows.filter(function (x) { return x.name && String(n.title).indexOf(x.name) >= 0; })[0] || null;
    }
    if (!r && !p) return n;
    const onb = r ? { rid: r.rid, name: r.name, test: r.test, failed: r.failed, wa: r.wa, nadav: r.nadav, fileUrl: r.fileUrl, errors: r.errors }
      : { rid: p.rid, name: p.name, test: !!p.test, pending: true };
    return Object.assign({}, n, { onb: onb });
  });
}

function onbSetPackage_(email, n) {
  return finLock_(function () {
    const sh = finTab_(finSs_(), 'coaches');
    const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
    for (let i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][1]).toLowerCase().split(/[,;\s]+/).indexOf(email) >= 0) {
        sh.getRange(i + 2, 3, 1, 2).setValues([[n, n]]);
        CacheService.getScriptCache().remove('coach_v1');
        return ' · ' + n + ' פגישות בחבילה';
      }
    }
    return ' · ⚠️ לא מצאתי את המאמן בתפעול לעדכון מספר הפגישות';
  });
}

/** מסלול לכל מאמן (לפי המייל בתשובות הטופס) – לברירת המחדל של "חידוש" */
function onbTracks_() {
  const out = {};
  try {
    const sh = onbResponsesSheet_(onbSs_());
    if (sh.getLastRow() < 2) return out;
    const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
    const h = vals[0].map(function (x) { return String(x).trim(); });
    const ct = h.indexOf('מסלול'), ce = h.indexOf('מייל');
    if (ct < 0 || ce < 0) return out;
    vals.slice(1).forEach(function (r) { const e = String(r[ce]).trim().toLowerCase(); if (e && ONB_DEFAULT_[r[ct]]) out[e] = r[ct]; });
  } catch (e) { /* */ }
  return out;
}

/** להרצה פעם אחת מהעורך: מאשר את ההרשאה לטופס (חלון ההרשאות של גוגל) */
function authorizeForms() {
  const f = FormApp.openById(getConfig_().onboardFormId);
  console.log('✅ יש גישה לטופס: ' + f.getTitle() + ' (' + f.getItems().length + ' שאלות)');
}

// ---------- מונה "מאמנים ובוגרי ליווי" ----------
// בסיס: Script Property COACH_COUNT_BASE = {"count":110,"from":"<זמן ISO>"} (24/10/2026, לא משתנה).
// מעליו (17/11/2026): כל מאמן שקובץ "ליווי מקצועי - <שם>" (או "ליווי מקצועי פרימיום - <שם>") שלו נוצר בדרייב אחרי זמן הבסיס –
// קליטה מהטופס/מהאפליקציה וגם קליטה ידנית יוצרות את הקובץ. כל אדם נספר פעם אחת: שם שכבר היה לו קובץ לפני הבסיס,
// או קובץ שני לאותו שם – לא נספרים שוב. לא תלוי בגיליון התשובות.
// נכשל → { error } (האפליקציה מציגה הודעה במקום מספר). שמור 5 דקות, ומתאפס מיד אחרי קליטה מוצלחת.
const COACH_CNT_CACHE_ = 'coach_cnt1';
function coachCount_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(COACH_CNT_CACHE_);
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* */ } }
  const base = readJsonProp_('COACH_COUNT_BASE', null);
  if (!base || !(Number(base.count) > 0) || isNaN(new Date(base.from).getTime())) return { error: 'חסר הבסיס של המונה (COACH_COUNT_BASE) - לא אפשר לספור' };
  const from = new Date(base.from).getTime();
  try {
    const before = {}, after = {};
    const it = DriveApp.searchFiles("title contains 'ליווי מקצועי' and trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet'");
    while (it.hasNext()) {
      const f = it.next();
      const m = String(f.getName()).match(/^ליווי מקצועי(?: פרימיום)?\s*-\s*(.+)$/);
      if (!m || /^(טמפלט|בדיקת)/.test(m[1].trim())) continue;
      const key = gapNorm_(m[1]);
      if (!key) continue;
      if (f.getDateCreated().getTime() <= from) before[key] = 1;
      else if (!after[key]) after[key] = m[1].trim();
    }
    const names = Object.keys(after).filter(function (k) { return !before[k]; }).map(function (k) { return after[k]; });
    const out = { total: Number(base.count) + names.length, base: Number(base.count), added: names.length, names: names };
    cache.put(COACH_CNT_CACHE_, JSON.stringify(out), 300);
    return out;
  } catch (e) {
    return { error: 'לא הצלחתי לספור את קבצי "ליווי מקצועי" בדרייב: ' + String(e.message || e).slice(0, 150) };
  }
}

// ---------- פופ-אפ קליטה (ליאל, 20/11/2026) ----------
// כל דקה: כל השורות החדשות בלשונית "קליטות (מערכת)" (לפי מזהה התגובה – גם כמה קליטות באותה דקה), מהטופס או מהאפליקציה.
// קליטה אמיתית → פופ-אפ פתוח (ONB_POPUPS) + Push לליאל. בדיקות לא. ריצה ראשונה: מה שכבר בלשונית = "נראה" (בלי פופ-אפים).
// התשובות שהועתקו ל-Form Responses 1 לא נקראות כאן בכלל – רק שורות סטטוס שסקריפט הקליטה כותב על קליטה חדשה.
function onbPopupScan_() {
  const props = PropertiesService.getScriptProperties();
  const seenRaw = props.getProperty('ONB_POP_SEEN');
  let sh;
  try { sh = onbSs_().getSheetByName(ONB_TAB_); } catch (e) { console.warn('onbPopupScan: ' + e.message); return; }
  const n = sh ? sh.getLastRow() - 1 : 0;
  const rows = n > 0 ? sh.getRange(2, 1, n, 16).getDisplayValues() : [];
  if (seenRaw === null) { props.setProperty('ONB_POP_SEEN', JSON.stringify(rows.map(function (r) { return r[1]; }).filter(String).slice(-200))); return; }
  const seen = JSON.parse(seenRaw || '[]');
  const fresh = rows.filter(function (r) { return r[1] && seen.indexOf(r[1]) < 0; });
  if (!fresh.length) return;
  fresh.forEach(function (r) {
    if (!onbClaim_(r[1])) return;   // onbPing_ תפס אותה בינתיים – כבר נשלח
    const it = onbItem_(r);
    writeJsonProp_('ONB_POPUPS', readJsonProp_('ONB_POPUPS', []).concat([it.pop]).slice(-10));
    // Push (גם כשהאפליקציה סגורה); לחיצה פותחת את האפליקציה על הפופ-אפ. אותו קישור כמו התראת הקליטה – שורה אחת בפעמון.
    notify_('onboard', { title: it.title, text: onbPushText_(it.pop), link: onbLink_(r[1]) }, { noQuiet: true, replaceLink: true });
    onbTrainerNotify_(r);
    onbTiming_(r[1], { push: Date.now(), name: it.pop.name, via: 'בדיקת גיבוי' });
  });
}
/** תופס קליטה לשליחה: true רק לראשון (onbPing_ או הגיבוי) – כך יוצא Push אחד בלבד גם כששניהם רצים באותו רגע */
function onbClaim_(rid) {
  const lock = LockService.getUserLock();
  const got = lock.tryLock(5000);
  try {
    const props = PropertiesService.getScriptProperties();
    const seen = JSON.parse(props.getProperty('ONB_POP_SEEN') || '[]');
    if (seen.indexOf(rid) >= 0) return false;
    seen.push(rid);
    props.setProperty('ONB_POP_SEEN', JSON.stringify(seen.slice(-200)));
    return true;
  } finally { if (got) lock.releaseLock(); }
}
/** קליטה עם "מלווה: נדב" שנוספה לתפעול → התראה לנדב (14/12/2026). לא בבדיקה, לא כשהמאמן כבר היה קיים.
 *  נקרא פעם אחת לכל שורת סטטוס (מהקריאה המיידית מהטופס או מבדיקת הגיבוי), ובנוסף מוגן מכפילויות לפי מזהה התשובה. */
function onbTrainerNotify_(r) {
  try {
    const ops = String(r[ONB_COLS_.ops] || '');
    if (r[ONB_COLS_.test] === 'כן') return 0;
    const name = String(r[ONB_COLS_.name] || '').trim();
    const intake = onbNadavWa_(r[ONB_COLS_.wa]);   // נדב שולח את הודעת הקליטה (29/12/2026)
    const added = /^נוסף/.test(ops) && ops.indexOf('מלווה: נדב') >= 0;
    if (!added && !(intake && /^כבר קיים/.test(ops))) return 0;   // "כבר קיים" + סימון = הרצה חוזרת של מאמן שלו
    if (added) {
      const k = 'tcoach|' + r[ONB_COLS_.rid];
      if (alreadySent_(k)) return 0;
      markSent_(k);
      CacheService.getScriptCache().remove('coach_v1');
      trainerCallAdd_(name, 'קליטה');   // שיחת פתיחה (14/12/2026)
    }
    if (intake) {
      // בלי קובץ – "קלוט אותו" עוד לא מופיע, וההתראה תצא אחרי הרצה חוזרת שהצליחה. פעם אחת לכל קליטה.
      if (!String(r[ONB_COLS_.fileUrl] || '').trim()) return 0;
      const ki = 'tintake|' + String(r[ONB_COLS_.email] || '').trim().toLowerCase();
      if (!added && alreadySent_(ki)) return 0;
      markSent_(ki);
    }
    return notify_('trainer_coach', { title: '🤝 מאמן חדש שויך אליך - ' + name, text: intake ? 'לשלוח הודעת קליטה - "קלוט אותו" במסך "המאמנים שלי"' : 'נקלט/ה עכשיו. לקבוע שיחת פתיחה - הפרטים ב"המאמנים שלי"', link: '#/tcoach' });
  } catch (e) { console.warn('onbTrainerNotify_: ' + e); return 0; }
}
function onbPushText_(pop) { return pop.nadav ? 'לחיצה - הסיכום. נדב שולח את ההודעה בווטסאפ' : 'לחיצה - הסיכום ושליחת הלינקים בווטסאפ'; }
/** שורת סטטוס → פריט פופ-אפ + כותרת ההתראה */
function onbItem_(r) {
  const test = r[ONB_COLS_.test] === 'כן';   // קליטת בדיקה (🧪) – גם היא מקפיצה פופ-אפ, מסומן "בדיקה"
  const failed = ONB_STEPS_.filter(function (s) { return /נכשל/.test(r[ONB_COLS_[s[0]]]); }).map(function (s) { return s[1]; });
  const name = r[ONB_COLS_.name] + (test ? ' (בדיקה)' : '');
  // שלב שעוד לא נכתב → "בתהליך..." (ומתעדכן כשהשלבים מסתיימים); "נכשל" רק כשזה מה שכתוב בעמודת השלב
  const pending = ONB_STEPS_.some(function (s) { return !String(r[ONB_COLS_[s[0]]] || '').trim(); });
  const st = function (k) { return String(r[ONB_COLS_[k]] || '').trim() || 'בתהליך...'; };
  // סיכום מסקריפט הטופס (קליטה אמיתית שהסתיימה) – כמו שהוא. אחרת (מצב בדיקה / עוד בתהליך) – בונים מעמודות השלבים
  const summary = (!pending && r[ONB_COLS_.summary]) || ['קליטת מאמן: ' + name + ' (' + r[ONB_COLS_.track] + ')', 'מייל: ' + r[ONB_COLS_.email] + ' | טלפון: ' + r[ONB_COLS_.phone],
    'אתר (Wix): ' + st('wix'), 'תכניות: ' + st('prog'), 'קובץ שיטס: ' + (r[ONB_COLS_.fileUrl] || st('file')), 'שיתוף: ' + st('share'), 'גיליון תפעול: ' + st('ops'),
    r[ONB_COLS_.errors] ? 'שגיאות: ' + r[ONB_COLS_.errors] : ''].filter(String).join('\n');
  return { pop: { rid: r[1], name: name, track: r[ONB_COLS_.track], wa: onbNadavWa_(r[ONB_COLS_.wa]) ? '' : r[ONB_COLS_.wa], nadav: onbNadavWa_(r[ONB_COLS_.wa]), fileUrl: r[ONB_COLS_.fileUrl], summary: summary, failed: failed, pending: pending, at: Date.now() },
    title: (pending ? '⏳ ' + name + ' - קליטה בתהליך...' : (failed.length ? '⚠️ ' : '✅ ') + name + ' נקלט/ה' + (failed.length ? ' - נכשל: ' + failed.join(', ') : '')) };
}
/** הפופ-אפים הפתוחים (לאפליקציה, עם ההתראות) */
function onbPopups_() {
  const pops = readJsonProp_('ONB_POPUPS', []);
  // פופ-אפ "בתהליך..." (עד 15 דקות) – קוראים שוב את שורת הסטטוס ומעדכנים כשהשלבים מסתיימים
  const wait = pops.filter(function (p) { return p.pending && Date.now() - (p.at || 0) < 15 * 60000; });
  if (!wait.length) return pops;
  try {
    const sh = onbSs_().getSheetByName(ONB_TAB_);
    const last = sh.getLastRow(), from = Math.max(2, last - 19);
    const rows = last > 1 ? sh.getRange(from, 1, last - from + 1, 16).getDisplayValues() : [];
    let changed = false;
    wait.forEach(function (p) {
      const r = rows.filter(function (x) { return x[1] === p.rid; }).pop();
      if (!r) return;
      const it = onbItem_(r);
      if (it.pop.pending && it.pop.summary === p.summary) return;
      it.pop.at = p.at;
      pops[pops.indexOf(p)] = it.pop; changed = true;
      if (!it.pop.pending) notify_('onboard', { title: it.title, text: onbPushText_(it.pop), link: onbLink_(p.rid) }, { noPush: true, noQuiet: true, replaceLink: true });
    });
    if (changed) writeJsonProp_('ONB_POPUPS', pops);
  } catch (e) { console.warn('onbPopups refresh: ' + e); }
  return pops;
}
/** סגירה (✕ או "שליחת הלינקים בווטסאפ") – לא יקפוץ שוב על אותו מאמן, בשום מכשיר */
function actionOnbPopupClose_(req, ctx) {
  const rid = String(req.rid || '');
  withLock_(function () { writeJsonProp_('ONB_POPUPS', onbPopups_().filter(function (p) { return p.rid !== rid; })); });
  return { ok: true };
}
