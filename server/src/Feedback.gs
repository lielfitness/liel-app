/**
 * פידבקים בכתב של נדב (ליאל, 23/12/2026): צילומי מסך של עדויות → דרייב, "עדויות מאמנים - צוות" ← "עדויות בכתב - צוות".
 * בלי תשלום: לא נרשם ב"בונוסים נדב" ולא נכנס לשום חישוב. נפרד לגמרי מסרטוני העדות (משתמש רק בתיקיית האב שלהם).
 * כל תמונה עולה בקריאה אחת דרך השרת. בסוף – התראה אחת לליאל על כל הקבוצה.
 * הקבוצות נשמרות ב-FEEDBACK_BATCHES: { מזהה: { at, ids: { מספר תמונה: מזהה קובץ }, sent } } – יממה.
 */
const FEEDBACK_FOLDER_ = 'עדויות בכתב - צוות';
const FEEDBACK_MAX_ = 20 * 1024 * 1024;   // 20MB לתמונה
const FEEDBACK_MAX_N_ = 30;               // תמונות בהעלאה אחת
const FEEDBACK_PROP_ = 'FEEDBACK_BATCHES';

/** התיקייה בתוך "עדויות מאמנים - צוות" (נוצרת בהעלאה הראשונה) */
function feedbackFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FEEDBACK_FOLDER_ID');
  if (id) {
    const f = trainerDrive_('get', 'https://www.googleapis.com/drive/v3/files/' + id + '?fields=id,trashed');
    if (f && !f.trashed) return id;
  }
  const parent = trainerVideoFolder_();
  const lock = LockService.getScriptLock();
  const got = lock.tryLock(15000);
  try {
    const again = props.getProperty('FEEDBACK_FOLDER_ID');
    if (again && again !== id) return again;
    const f = trainerDrive_('post', 'https://www.googleapis.com/drive/v3/files?fields=id', { name: FEEDBACK_FOLDER_, parents: [parent], mimeType: 'application/vnd.google-apps.folder' });
    props.setProperty('FEEDBACK_FOLDER_ID', f.id);
    return f.id;
  } finally { if (got) lock.releaseLock(); }
}

/** שינוי ברשימת הקבוצות, בנעילה קצרה (נעילת המשתמש – לא מחכה לשמירות של לידים). קבוצות מעל יממה נמחקות. */
function feedbackEdit_(fn) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(10000)) throw apiError_('BUSY', 'השרת עסוק, נסו שוב בעוד רגע');
  try {
    const all = readJsonProp_(FEEDBACK_PROP_, {});
    Object.keys(all).forEach(function (k) { if (Date.now() - all[k].at > DAY_MS_) delete all[k]; });
    const out = fn(all);
    writeJsonProp_(FEEDBACK_PROP_, all);
    return out;
  } finally { lock.releaseLock(); }
}

function feedbackBatchId_(req) {
  const b = String(req.batch || '');
  if (!/^[a-z0-9]{8,24}$/.test(b)) throw apiError_('BAD_REQUEST', 'העלאה לא תקינה');
  return b;
}

/** תמונה אחת. { batch, i, type, data: base64 }. אותה תמונה שנשלחה שוב (רשת חלשה) – לא נשמרת פעמיים. */
function actionTrainerFeedbackAdd_(req, ctx) {
  const batch = feedbackBatchId_(req), i = Number(req.i), type = String(req.type || '').toLowerCase();
  if (!(Number.isInteger(i) && i >= 0 && i < FEEDBACK_MAX_N_)) throw apiError_('BAD_REQUEST', 'אפשר עד ' + FEEDBACK_MAX_N_ + ' תמונות בפעם אחת');
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif' }[type];
  if (!ext) throw apiError_('BAD_REQUEST', 'אפשר להעלות רק תמונות');
  const b = readJsonProp_(FEEDBACK_PROP_, {})[batch];
  if (b && b.ids[i]) return { ok: true, duplicate: true };
  const data = String(req.data || '');
  if (!data) throw apiError_('BAD_REQUEST', 'התמונה ריקה');
  if (data.length * 0.75 > FEEDBACK_MAX_ + 3) throw apiError_('BAD_REQUEST', 'התמונה גדולה מ-20MB');
  const name = 'פידבק בכתב - ' + Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH-mm') + ' (' + (i + 1) + ').' + ext;
  // העלאה אחת עם שם + תוכן (multipart); התוכן נשלח כ-base64, דרייב מפענח
  const mark = 'lf' + Utilities.getUuid().replace(/-/g, '');
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'post', contentType: 'multipart/related; boundary=' + mark, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: '--' + mark + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({ name: name, parents: [feedbackFolder_()], description: 'פידבק בכתב - הועלה ע"י נדב מהאפליקציה' }) +
      '\r\n--' + mark + '\r\nContent-Type: ' + type + '\r\nContent-Transfer-Encoding: base64\r\n\r\n' + data + '\r\n--' + mark + '--',
  });
  const id = r.getResponseCode() === 200 ? JSON.parse(r.getContentText() || '{}').id : '';
  if (!id) throw apiError_('ERROR', 'דרייב לא שמר את התמונה (' + r.getResponseCode() + ')');
  feedbackEdit_(function (all) {
    const x = all[batch] = all[batch] || { at: 0, ids: {}, sent: 0 };
    x.at = Date.now();
    x.ids[i] = id;
  });
  return { ok: true };
}

/** סוף ההעלאה: התראה אחת לליאל, עם מספר התמונות שבאמת נשמרו */
function actionTrainerFeedbackDone_(req, ctx) {
  return { ok: true, count: feedbackNotify_(feedbackBatchId_(req)) };
}

/** שולח פעם אחת לכל תמונה: מסמן קודם, ואז שולח. מחזיר כמה תמונות יש בקבוצה. */
function feedbackNotify_(batch) {
  let total = 0;
  const fresh = feedbackEdit_(function (all) {
    const x = all[batch];
    if (!x) return 0;
    total = Object.keys(x.ids).length;
    const n = total - x.sent;
    x.sent = total;
    return n;
  });
  if (fresh > 0) {
    notify_('written_feedback', { title: '💬 נדב העלה פידבקים בכתב - ' + (fresh === 1 ? 'תמונה אחת' : fresh + ' תמונות'),
      text: 'לחיצה - התיקייה בדרייב', link: 'https://drive.google.com/drive/folders/' + feedbackFolder_() });
  }
  return total;
}

/** גיבוי (כל 5 דקות): האפליקציה של נדב נסגרה באמצע – ההתראה על מה שכבר עלה יוצאת אחרי 5 דקות */
function feedbackSweep_() {
  const all = readJsonProp_(FEEDBACK_PROP_, {});
  Object.keys(all).forEach(function (k) {
    if (Object.keys(all[k].ids).length > all[k].sent && Date.now() - all[k].at > 5 * 60000) feedbackNotify_(k);
  });
}
