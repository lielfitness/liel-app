/**
 * "החודש שלי" – שכר שי לפי הכלל של ליאל:
 *  - סכום קבוע לכל ליד שנכנס בחודש (לפי עמודה A).
 *  - פגישה נספרת לבונוס רק כשיש תאריך זום (R) ותוצאת זום (P) = נסגר / לא נסגר / ממתין.
 *    "לא הגיע" = בלי בונוס. P ריק (עוד לא התקיימה / בוטלה) = לא נספרת.
 *  - הבונוס שייך לחודש של תאריך הזום. מדרגות לפי סדר הפגישות בחודש. הסכומים: LocalConfig.gs → pay.leads (לא בריפו).
 *    באותו תאריך: קודם לפי המדרגה שכבר רשומה ב-S (כדי לא לשנות נתונים קיימים), ואז לפי סדר השורות.
 */

const COUNTED_RESULTS_ = ['נסגר', 'לא נסגר', 'ממתין'];
const NO_SHOW_ = 'לא הגיע';

/** תנאי השכר מההגדרות הפרטיות. חסר / לא תקין → שגיאה (לא כותבים ל-S ולא מציגים סכום בניחוש). */
function payLeads_() {
  const p = (getConfig_().pay || {}).leads;
  const ok = p && p.lead > 0 && Array.isArray(p.tiers) && p.tiers.length && p.tiers[0][0] === 1 &&
    p.tiers.every(function (t, i) { return t[1] > 0 && (!i || t[0] > p.tiers[i - 1][0]); });
  if (!ok) throw apiError_('CONFIG', 'חסרים תנאי השכר בהגדרות (LocalConfig.gs → pay.leads)');
  return p;
}
/** מספר המדרגה (1, 2, 3…) של הפגישה ה-n בחודש; 0 = עוד אין פגישות */
function tierNo_(n) { return payLeads_().tiers.filter(function (t) { return n >= t[0]; }).length; }
function tierAmount_(n) { return payLeads_().tiers[Math.max(0, tierNo_(n) - 1)][1]; }
/** המדרגה לפי סכום שכבר רשום ב-S (חודש נעול) */
function tierOfAmount_(amt) { return Math.max(1, payLeads_().tiers.filter(function (t) { return amt >= t[1]; }).length); }

function rewardFromS_(s) {
  const t = String(s || '').trim();
  if (!t) return { kind: 'empty', amount: null };
  if (/^לא/.test(t)) return { kind: 'no', amount: 0 };
  const m = t.match(/(\d+)/);
  return { kind: 'yes', amount: m ? Number(m[1]) : null };
}

/** 25/12/2026: סטטוס "פגישה בוטלה" בלי תוצאת זום – לא ממתינה לתוצאה (תאריך הזום נשאר בגיליון כהיסטוריה). */
function isCancelledMeeting_(l) {
  return canonicalStatus_(l.status) === 'פגישה בוטלה';
}

/** הפגישות שנספרות בחודש, ממוינות ועם מדרגה. */
function monthMeetings_(leads, month) {
  const inMonth = leads.filter(function (l) { return l.zoomDate && l.zoomDate.slice(0, 7) === month; });
  const noResult = inMonth.filter(function (l) {
    const p = String(l.zoomResult).trim();
    return COUNTED_RESULTS_.indexOf(p) < 0 && p !== NO_SHOW_;
  });
  const counted = inMonth.filter(function (l) { return COUNTED_RESULTS_.indexOf(String(l.zoomResult).trim()) >= 0; })
    .sort(function (a, b) {
      if (a.zoomDate !== b.zoomDate) return a.zoomDate < b.zoomDate ? -1 : 1;
      const sa = rewardFromS_(a.reward).amount || 999, sb = rewardFromS_(b.reward).amount || 999;
      if (sa !== sb) return sa - sb;
      return a.row - b.row;
    });
  return {
    counted: counted.map(function (l, i) {
      const n = i + 1;
      return { lead: l, n: n, tier: tierNo_(n), amount: tierAmount_(n) };
    }),
    noShow: inMonth.filter(function (l) { return String(l.zoomResult).trim() === NO_SHOW_; }),
    pending: noResult.filter(function (l) { return !isCancelledMeeting_(l); }),
    cancelled: noResult.filter(isCancelledMeeting_),
  };
}

/** חודש נעול: הסכומים לפי מה שרשום ב-S (מה ששולם), לא לפי חישוב מחדש. */
function lockedMonthMeetings_(leads, month) {
  const inMonth = leads.filter(function (l) { return l.zoomDate && l.zoomDate.slice(0, 7) === month; });
  const yes = inMonth.filter(function (l) { return rewardFromS_(l.reward).kind === 'yes'; })
    .sort(function (a, b) {
      if (a.zoomDate !== b.zoomDate) return a.zoomDate < b.zoomDate ? -1 : 1;
      return (rewardFromS_(a.reward).amount || 0) - (rewardFromS_(b.reward).amount || 0) || a.row - b.row;
    });
  return {
    counted: yes.map(function (l, i) {
      const amt = rewardFromS_(l.reward).amount || 0;
      return { lead: l, n: i + 1, tier: tierOfAmount_(amt), amount: amt };
    }),
    noShow: inMonth.filter(function (l) { return rewardFromS_(l.reward).kind === 'no'; }),
    // פגישה שבוטלה בלי תוצאה – לא מוצגת כממתינה (תצוגה בלבד, הסכומים לפי S)
    pending: inMonth.filter(function (l) {
      return rewardFromS_(l.reward).kind === 'empty' && !(isCancelledMeeting_(l) && !String(l.zoomResult || '').trim());
    }),
  };
}

// ---------- השלמות שכר: לשונית מוסתרת בגיליון המערכת (חודש yyyy-MM | סכום | הסבר | נוסף | על ידי) ----------
// מתווספות לסה"כ של החודש בלבד – לא נספרות כפגישה, לא משנות מדרגות / "עוד X למדרגה" / סטטיסטיקות / חודשים אחרים.
const SAL_ADJ_TAB_ = 'השלמות שכר (מערכת)';
function salaryAdjustments_(month) {
  const c = CacheService.getScriptCache();
  let all = null;
  try { all = JSON.parse(c.get('saladj_v1') || 'null'); } catch (e) { all = null; }
  if (!all) {
    all = [];
    try {
      const sh = systemSs_().getSheetByName(SAL_ADJ_TAB_);
      if (sh && sh.getLastRow() > 1) {
        // F "מזהה" – רק בשורות שהאפליקציה הוסיפה (בונוס ידני, 14/12/2026). שורות בלי מזהה – אי אפשר למחוק מהאפליקציה
        all = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getDisplayValues()
          .map(function (r) { return { month: String(r[0]).trim(), amount: Number(String(r[1]).replace(/[^\d.\-]/g, '')) || 0, note: String(r[2]).trim(), id: String(r[5]).trim() }; })
          .filter(function (x) { return /^\d{4}-\d{2}$/.test(x.month) && x.amount; });
      }
      c.put('saladj_v1', JSON.stringify(all), 600);
    } catch (e) { console.warn('salary adjustments: ' + e); }
  }
  return all.filter(function (x) { return x.month === month; }).map(function (x) { return { amount: x.amount, note: x.note, id: x.id || '' }; });
}

// ---------- בונוס ידני (ליאל בלבד, 14/12/2026) – לשי או לנדב, רק לחודש הנוכחי או הקודם ----------
// שי: שורה חדשה ב"השלמות שכר (מערכת)" (עם מזהה ב-F). נדב: "בונוסים ידניים נדב". ✕ – שי: מוחק רק שורה עם המזהה; נדב: מסמן "בוטל".
function salBonusMonths_() {
  const n = new Date();
  return [monthKey_(n), monthKey_(new Date(n.getFullYear(), n.getMonth() - 1, 1))];
}
function actionSalaryBonus_(req, ctx) {
  const who = req.who === 'nadav' ? 'nadav' : req.who === 'shai' ? 'shai' : '';
  if (!who) throw apiError_('BAD_REQUEST', 'למי הבונוס?');
  const stamp = Utilities.formatDate(new Date(), TZ_, 'dd/MM/yyyy HH:mm');
  if (req.undo) {
    const id = String(req.undo);
    if (!/^b[0-9a-z]+$/.test(id)) throw apiError_('BAD_REQUEST', 'מזהה לא תקין');
    if (who === 'nadav') {
      const t = sysRows_('trainerAdj');
      for (let i = 0; i < t.rows.length; i++) if (t.rows[i][0] === id) { if (!t.rows[i][6]) t.sh.getRange(i + 2, 7).setValue(stamp); return { ok: true }; }
      throw apiError_('NOT_FOUND', 'הבונוס לא נמצא');
    }
    const sh = systemSs_().getSheetByName(SAL_ADJ_TAB_);
    const n = sh ? sh.getLastRow() - 1 : 0;
    const ids = n > 0 ? sh.getRange(2, 6, n, 1).getDisplayValues() : [];
    for (let i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]).trim() === id) { sh.deleteRow(i + 2); CacheService.getScriptCache().remove('saladj_v1'); return { ok: true }; }
    throw apiError_('NOT_FOUND', 'הבונוס לא נמצא');
  }
  const month = String(req.month || '');
  if (salBonusMonths_().indexOf(month) < 0) throw apiError_('BAD_REQUEST', 'בונוס ידני - רק לחודש הנוכחי או הקודם');
  const amount = Math.round(Number(req.amount));
  if (!(amount >= 1 && amount <= 100000)) throw apiError_('BAD_REQUEST', 'סכום לא תקין');
  const note = String(req.note || '').trim().slice(0, 200);
  if (!note) throw apiError_('BAD_REQUEST', 'חסרה סיבה');
  const id = 'b' + Date.now().toString(36) + ('00' + Math.floor(Math.random() * 1296).toString(36)).slice(-2);   // ייחודי גם באותה אלפית שנייה
  if (who === 'nadav') {
    sysTab_('trainerAdj').appendRow([id, month, String(amount), note, stamp, ctx.email, '']);
  } else {
    const ss = systemSs_();
    let sh = ss.getSheetByName(SAL_ADJ_TAB_);
    if (!sh) { sh = ss.insertSheet(SAL_ADJ_TAB_); sh.getRange(1, 1, 1, 5).setValues([['חודש', 'סכום', 'הסבר', 'נוסף', 'על ידי']]).setFontWeight('bold'); sh.getRange('A:F').setNumberFormat('@'); }
    if (!String(sh.getRange(1, 6).getValue()).trim()) sh.getRange(1, 6).setValue('מזהה').setFontWeight('bold');
    sh.appendRow([month, String(amount), 'בונוס - ' + note, stamp.slice(0, 10), 'ליאל (בונוס ידני מהאפליקציה)', id]);
    CacheService.getScriptCache().remove('saladj_v1');
  }
  return { ok: true, id: id };
}

function actionMonth_(req, ctx) {
  const now = new Date();
  const month = /^\d{4}-\d{2}$/.test(req.month || '') ? req.month : monthKey_(now);
  const leads = cachedLeads_(ctx.cfg).leads;
  const locked = isLockedMonth_(month);

  const entered = leads.filter(function (l) { return l.entry && l.entry.slice(0, 7) === month; });
  const mm = locked ? lockedMonthMeetings_(leads, month) : monthMeetings_(leads, month);
  // בחודש נעול: שינויים ב-R/P אחרי הנעילה שלא השתקפו ב-S
  const lockedDiffs = locked ? desiredRewards_(leads, month)
    .filter(function (d) { return String(d.lead.reward || '').trim() !== d.value; })
    .map(function (d) { return { id: d.lead.id, name: d.lead.name, date: d.lead.zoomDate, sheet: d.lead.reward, rule: d.value }; }) : [];

  const list = mm.counted.map(function (m) {
    const s = rewardFromS_(m.lead.reward);
    return {
      n: m.n, row: m.lead.row, id: m.lead.id, name: m.lead.name, date: m.lead.zoomDate,
      tier: m.tier, amount: m.amount, sheetReward: m.lead.reward,
      mismatch: s.amount == null || s.amount !== m.amount,
      zoomResult: m.lead.zoomResult,
    };
  });
  const brief = function (l) { return { id: l.id, name: l.name, date: l.zoomDate, zoomResult: l.zoomResult, sheetReward: l.reward }; };

  const bonus = list.reduce(function (s, m) { return s + m.amount; }, 0);
  const count = list.length;
  const adjustments = salaryAdjustments_(month);
  const adjustTotal = adjustments.reduce(function (s, a) { return s + a.amount; }, 0);
  const pay = payLeads_();
  const conv = convForMonth_(leads, month);
  const nextTier = pay.tiers.filter(function (t) { return t[0] > Math.max(count, 1); })[0];

  return {
    month: month,
    locked: locked,
    lockedDiffs: lockedDiffs,
    leadsCount: entered.length,
    pay: pay,   // לחישוב המיידי במסך – רק למי שמותר לו לראות את השכר הזה (admin / leads)
    basePerLead: pay.lead,
    baseTotal: entered.length * pay.lead,
    meetings: list,
    noShow: mm.noShow.map(brief),
    pending: mm.pending.map(brief).sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
    bonusTotal: bonus,
    adjustments: adjustments,
    adjustTotal: adjustTotal,
    conv: conv,   // בונוס המרה (Conv.gs)
    irrelevant: ctx.role === 'admin' ? irrList_(leads, month) : undefined,
    total: entered.length * pay.lead + bonus + adjustTotal + (conv ? conv.amount : 0),
    currentTier: tierNo_(count),
    toNextTier: nextTier ? nextTier[0] - count : 0,
    nextTierAmount: nextTier ? nextTier[1] : null,
  };
}

// ---------- כתיבה ל-S (תגמול מגיע?) ----------
// חלה רק על החודש הנוכחי והקודם (וחודשים עתידיים). חודשים ישנים יותר נעולים – S שלהם לא משתנה.

function prevMonthKey_() {
  const n = new Date();
  return monthKey_(new Date(n.getFullYear(), n.getMonth() - 1, 1));
}

function isLockedMonth_(month) {
  return !!month && month < prevMonthKey_();
}

function rewardText_(amount) {
  return 'כן — ' + amount + '₪';
}

/** הערך הנכון ל-S לכל ליד שיש לו זום בחודש. */
function desiredRewards_(leads, month) {
  const mm = monthMeetings_(leads, month);
  const out = [];
  mm.counted.forEach(function (m) { out.push({ lead: m.lead, value: rewardText_(m.amount) }); });
  mm.noShow.forEach(function (l) { out.push({ lead: l, value: 'לא' }); });
  mm.pending.concat(mm.cancelled).forEach(function (l) { out.push({ lead: l, value: '' }); });   // גם פגישה שבוטלה – S ריק
  return out;
}

/**
 * מחשב מחדש את S לחודשים הפתוחים מתוך months. dry=true → רק מחזיר מה היה משתנה.
 * @return {{changes: Array, locked: Array<string>}}
 */
function syncRewards_(sh, leads, months, dry) {
  const uniq = months.filter(function (m, i) { return m && months.indexOf(m) === i; });
  const locked = uniq.filter(isLockedMonth_);
  const changes = [];
  uniq.filter(function (m) { return !isLockedMonth_(m); }).forEach(function (m) {
    desiredRewards_(leads, m).forEach(function (d) {
      const cur = String(d.lead.reward || '').trim();
      if (cur === d.value) return;
      changes.push({ row: d.lead.row, name: d.lead.name, month: m, from: cur, to: d.value });
      if (!dry) sh.getRange(d.lead.row, COL_.reward).setValue(d.value);
    });
  });
  // S בלי תאריך זום = שארית (למשל ↶ על הוספת זום – ה-↶ לא שלח ניקוי). ליד בלי זום לא נספר באף חודש,
  // לכן S שלו תמיד ריק. רק לידים שנכנסו בחודש פתוח – היסטוריה של חודשים נעולים לא נוגעים.
  leads.forEach(function (l) {
    const cur = String(l.reward || '').trim();
    if (l.zoomDate || !cur || !l.entry || isLockedMonth_(l.entry.slice(0, 7))) return;
    changes.push({ row: l.row, name: l.name, month: '', from: cur, to: '' });
    if (!dry) sh.getRange(l.row, COL_.reward).setValue('');
  });
  return { changes: changes, locked: locked };
}

function openMonths_() {
  return [prevMonthKey_(), monthKey_(new Date())];
}

function lockedWarning_(locked) {
  return locked.length
    ? 'החודש ' + locked.join(', ') + ' נעול (כבר שולם) - התגמול ב-S לא שונה. אם צריך תיקון, עדכנו ידנית.'
    : '';
}

/** הרצה ידנית מהעורך: מה היה משתנה ב-S (בלי לכתוב). */
function syncRewardsDryRun() {
  const r = readLeads_(getConfig_());
  const res = syncRewards_(r.sh, r.leads, openMonths_(), true);
  console.log('חודשים: ' + openMonths_().join(', ') + ' | תאים שהיו משתנים ב-S: ' + res.changes.length +
    (res.changes.length ? '\n' + res.changes.map(function (c) { return 'שורה ' + c.row + ' ' + c.name + ': "' + c.from + '" → "' + c.to + '"'; }).join('\n') : ''));
}

/** הרצה ידנית מהעורך: כותב את S לחודשים הפתוחים. */
function syncRewardsNow() {
  const cfg = getConfig_();
  withLock_(function () {
    const r = readLeads_(cfg);
    const res = syncRewards_(r.sh, r.leads, openMonths_(), false);
    console.log('חודשים: ' + openMonths_().join(', ') + ' | תאים שנכתבו ב-S: ' + res.changes.length);
  });
}
