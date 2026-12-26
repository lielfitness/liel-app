/**
 * טופס הפניות שותפים (26/12/2026) – פעולה ציבורית "affiliateRefer" (בלי התחברות), מהדף באתר.
 * כל הפניה: שורה בלשונית "הפניות שותפים (מערכת)" בגיליון הלידים + ליד רגיל דרך actionAddLead_
 * (טלגרם, התראה באפליקציה ושכר – כמו כל ליד). מקור: "הפנייה מספר <N> - <שם המפנה>".
 */
const AFF_TAB_ = 'הפניות שותפים (מערכת)';
const AFF_HEAD_ = ['תאריך ושעה', 'שם המפנה', 'טלפון המפנה', 'שם החבר', 'טלפון החבר', 'מספר הפנייה של המפנה'];
const AFF_MAX_REFERRER_ = 10;   // הפניות בשעה לכל טלפון מפנה
const AFF_MAX_TOTAL_ = 60;      // הפניות בשעה בסך הכל

function actionAffiliateRefer_(req, cfg) {
  if (String(req.website || '').trim()) return { ok: true };   // שדה מלכודת – בוט
  const referrerName = affName_(req.referrerName, 'השם שלך');
  const referrerPhone = affPhone_(req.referrerPhone, 'מספר הטלפון שלך');
  const friendName = affName_(req.friendName, 'שם החבר/ה');
  const friendPhone = affPhone_(req.friendPhone, 'מספר הטלפון של החבר/ה');
  const key = phoneKey_(referrerPhone);
  affLimit_(key, false);   // לפני הנעילה – כדי שהצפה לא תתפוס את הנעילה של האפליקציה

  try {
    let n = 0;
    withLock_(function () {
      affLimit_(key, true);
      const sh = affSheet_(cfg);
      const last = sh.getLastRow();
      const phones = last > 1 ? sh.getRange(2, 3, last - 1, 1).getDisplayValues() : [];
      n = phones.filter(function (r) { return phoneKey_(r[0]) === key; }).length + 1;
      const rng = sh.getRange(last + 1, 1, 1, AFF_HEAD_.length);
      rng.setNumberFormat('@');   // טקסט – ה-0 בהתחלת הטלפון נשמר
      rng.setValues([[nowStamp_(), referrerName, referrerPhone, friendName, friendPhone, String(n)]]);
    });
    actionAddLead_({ name: friendName, phone: friendPhone, email: '', source: 'הפנייה מספר ' + n + ' - ' + referrerName, force: true },
      { cfg: cfg, email: 'affiliate-form', realRole: 'admin' }, { who: 'טופס הפניות' });
    return { ok: true, n: n };
  } catch (e) {
    if (e.code === 'BAD_REQUEST') throw e;
    // פונה לגולש באתר – בלי פרטים טכניים. הפירוט רק ביומן של השרת (בלי פרטי ליד)
    console.error('affiliateRefer: ' + (e && e.stack || e));
    throw apiError_(e.code || 'ERROR', e.code === 'BUSY' ? 'השרת עסוק, נסו שוב בעוד רגע' : 'משהו השתבש, נסו שוב מאוחר יותר');
  }
}

function affName_(v, label) {
  // בלי ירידות שורה, ובלי = בהתחלה (שלא יהפוך לנוסחה בגיליון)
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/^[\s=]+/, '').trim();
  if (!s) throw apiError_('BAD_REQUEST', 'חסר: ' + label);
  if (s.length > 80) throw apiError_('BAD_REQUEST', label + ' ארוך מדי (עד 80 תווים)');
  return s;
}

function affPhone_(v, label) {
  const s = String(v == null ? '' : v).replace(/[^\d+\-() ]/g, '').trim();
  const d = digits_(s).length;
  if (d < 9 || d > 12 || s.length > 25) throw apiError_('BAD_REQUEST', label + ' לא תקין');
  return s;
}

/** שעה אחורה (חלון זז): זמני ההפניות נשמרים ב-cache. add = גם לרשום את ההפניה הזו. */
function affLimit_(key, add) {
  const c = CacheService.getScriptCache();
  const now = Date.now();
  const kA = 'aff_all', kR = 'aff_r_' + key;
  const v = c.getAll([kA, kR]);
  const times = function (k) { return (v[k] ? JSON.parse(v[k]) : []).filter(function (t) { return t > now - 3600000; }); };
  const all = times(kA), mine = times(kR);
  if (mine.length >= AFF_MAX_REFERRER_ || all.length >= AFF_MAX_TOTAL_) throw apiError_('BAD_REQUEST', 'יותר מדי הפניות, נסו שוב מאוחר יותר');
  if (!add) return;
  const put = {};
  put[kA] = JSON.stringify(all.concat(now));
  put[kR] = JSON.stringify(mine.concat(now));
  c.putAll(put, 3600);
}

function affSheet_(cfg) {
  const ss = SpreadsheetApp.openById(cfg.leadsSheetId);
  let sh = ss.getSheetByName(AFF_TAB_);
  if (!sh) {
    sh = ss.insertSheet(AFF_TAB_, ss.getSheets().length);   // בסוף, אחרי הלשוניות הקיימות
    sh.getRange(1, 1, 1, AFF_HEAD_.length).setValues([AFF_HEAD_]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setRightToLeft(true);
  }
  return sh;
}
