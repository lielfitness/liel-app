/**
 * מונה פגישות ליווי (ליאל, 22/12/2026) – במסך המאמנים, מתחת ל"מאמנים ובוגרי ליווי". ליאל בלבד.
 *   mine = "פגישות ליווי" (ליאל) · team = "פגישות צוות" (נדב). כל פגישה נכנסת רק לאחד מהם.
 * שני חלקים, שנחתכים בנקודת המעבר (from) לפי שעת ההתחלה של הפגישה:
 *   1. התחילה לפני from: נספר פעם אחת מהיומן אחרי שליאל אישר את הכללים, ושמור כמספר קבוע ב-LocalConfig.meetCount.
 *   2. התחילה מ-from והלאה: שורות ב"יומן פגישות" עם סטטוס "התקיימה" ו"ירדה פגישה?" = כן – בדיוק מה שהסקריפט הוריד למאמן מהחבילה.
 *      לא נספרים: ביטול מאוחר (גם אם חויב), כפולה, נוסף בדיעבד, הוחזרה, הורדה ידנית (תיקון חבילה – התאריך שלה הוא רגע הלחיצה, לא פגישה).
 * נדב: לפי עמודת "מלווה" בשורה עצמה, כך ששינוי מלווה של מאמן לא מזיז פגישות שכבר נספרו.
 */
function meetCount_(meetings, conf) {
  const from = conf ? new Date(conf.from).getTime() : NaN;
  if (isNaN(from) || !(Number(conf.mine) >= 0) || !(Number(conf.team) >= 0)) return { error: 'חסר הבסיס של מונה הפגישות (meetCount)' };
  const out = { mine: Number(conf.mine), team: Number(conf.team) }, seen = {};
  meetings.forEach(function (m) {
    if (m.status !== 'התקיימה' || m.charged !== 'כן' || seen[m.id]) return;
    const at = Number(m.id.split('|')[1]);   // המזהה = <אירוע>|<שעת ההתחלה>. ל"הורדה ידנית" אין שעת התחלה
    if (!(at >= from)) return;
    seen[m.id] = 1;
    out[m.mentor === 'נדב' ? 'team' : 'mine']++;
  });
  return out;
}
