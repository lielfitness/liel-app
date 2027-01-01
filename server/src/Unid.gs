/**
 * פגישות לא מזוהות (ליאל, 01/01/2027) – ליאל בלבד. השורות ב"יומן פגישות" עם "ירדה פגישה?" = לבדיקה, וההצעה למאמן הכי קרוב.
 * האישור עצמו (שמירת הכינוי + הורדת הפגישה) נעשה בסקריפט הפגישות (AppUnid.js), בנעילה שלו.
 */
const ALIAS_COL_ = 8, ALIAS_HEAD_ = 'כינויים';   // תפעול H

function unidNorm_(t) {
  return String(t || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/[׳'"״()\-]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
function unidList_(d) {
  const open = d.meetings.filter(function (m) { return m.charged === 'לבדיקה' && m.id; });
  if (!open.length) return [];
  const coaches = d.coaches.map(function (c) {
    const al = String(c.alias || '').split(/[,;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    return { name: c.name, key: unidNorm_(c.name), mentor: c.mentor, emails: c.email.toLowerCase().split(/[,;\s]+/).filter(function (e) { return e.indexOf('@') > 0; }),
      aliasEmails: al.filter(function (x) { return x.indexOf('@') > 0; }).map(function (x) { return x.toLowerCase(); }),
      aliasNames: al.filter(function (x) { return x.indexOf('@') < 0 && /[^\d\s+()\-]/.test(x); }).map(unidNorm_) };
  });
  return open.sort(function (a, b) { return b.at - a.at; }).map(function (m) {
    const pool = m.mentor ? coaches.filter(function (c) { return c.mentor === m.mentor; }) : coaches;
    return { id: m.id, at: m.at, date: m.date, time: m.time, name: m.calName, email: m.email, status: m.status, mentor: m.mentor,
      suggest: unidSuggest_(m.calName, m.email, pool).map(function (s) { return { name: s.name, why: s.why }; }) };
  });
}
/** אותה פונקציה בסקריפט הפגישות (AppUnid.js) – לשנות בשניהם */
function unidSuggest_(name, email, coaches) {
  const words = unidNorm_(name).split(' ').filter(w => w.length > 1);
  const local = e => String(e || '').split('@')[0].toLowerCase().replace(/[^a-z]/g, '');
  const pre = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const latin = [local(email)].concat(words.filter(w => /^[a-z]+$/.test(w))).filter(x => x.length >= 4);
  return coaches.map(c => {
    let score = 0, why = '';
    const hit = (s, w) => { if (s > score) { score = s; why = w; } };
    [c.key].concat(c.aliasNames).forEach(k => {
      const cw = k.split(' ');
      if (words.length && cw[0] === words[0]) hit(3, 'אותו שם פרטי');
      if (words.length > 1 && cw.length > 1 && cw[cw.length - 1] === words[words.length - 1]) hit(3, 'אותו שם משפחה');
      if (words.length && unidSimilar_(k, words.join(' '))) hit(4, 'שם כמעט זהה');
    });
    c.emails.concat(c.aliasEmails).map(local).forEach(l => { if (latin.some(x => pre(x, l) >= 5)) hit(score + 1, why || 'מייל דומה'); });
    return { name: c.name, why: why, score: score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
}
function unidSimilar_(a, b) {
  const x = unidNorm_(a), y = unidNorm_(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const wa = x.split(' '), wb = y.split(' ');
  const sh = wa.length <= wb.length ? wa : wb, lg = sh === wa ? wb : wa;
  if (sh.length < lg.length && sh.every(w => lg.indexOf(w) >= 0)) return true;
  if (Math.min(x.length, y.length) < 4 || Math.abs(x.length - y.length) > 1) return false;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length] <= 1;
}

function actionUnidAssign_(req, ctx) {
  const id = String(req.id || ''), name = String(req.name || '').trim();
  if (!id || !name) throw apiError_('BAD_REQUEST', 'חסר מזהה או מאמן');
  try { return finCall_('unidAssign', { id: id, name: name }); }
  finally { CacheService.getScriptCache().remove('coach_v1'); }
}
function actionUnidDismiss_(req, ctx) {
  const id = String(req.id || '');
  if (!id) throw apiError_('BAD_REQUEST', 'חסר מזהה');
  try { return finCall_('unidDismiss', { id: id, undo: req.undo === true }); }
  finally { CacheService.getScriptCache().remove('coach_v1'); }
}
