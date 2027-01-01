#!/usr/bin/env python3
"""בונה את הרשימה הפרטית מייצוא xlsx של הגיליונות: refresh.py a.xlsx b.xlsx …
נשמרות רק טביעות (HMAC עם מפתח אקראי מקומי) ב-.git/guard/known.json, שלא יכול להיכנס ל-commit."""
import html, json, os, re, secrets, sys, time, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check import gdir, mac, norm

NAME_HEAD = re.compile(r'^(שם|שם מלא|שם ושם משפחה|מאמן|שם המאמן|שם מאמן|מתאמן|שם לקוח|לקוח|שם החבר|שם המפנה|מפנה|name)\b')
NOT_NAME = re.compile(r'\d|@|סה|ללא|בלי|הוראת|קבע|תשלום|העבר|פגישה|הכנס|הוצא|ידני|ליווי|חודש|בדיק|דוגמה|אפליקצי|תקין|מאמנ|כושר|^(לא|מאמן|מתאמן|ליד|שם|אין|עוד|כל) ')


def cells(path):
    z = zipfile.ZipFile(path)
    txt = lambda x: html.unescape(''.join(re.findall(r'<t[^>]*>([^<]*)</t>', x))).strip()
    ss = [txt(x) for x in re.findall(r'<si>(.*?)</si>', z.read('xl/sharedStrings.xml').decode(), re.S)]
    for n in z.namelist():
        if not re.match(r'xl/worksheets/sheet\d+\.xml', n): continue
        rows = {}
        for r, c, attr, body in re.findall(r'<c r="([A-Z]+)(\d+)"([^>/]*)>(.*?)</c>', z.read(n).decode(), re.S):
            v = re.search(r'<v>([^<]*)</v>', body)
            s = ss[int(v[1])] if 't="s"' in attr and v else txt(body) if 'inlineStr' in attr else v[1] if v else ''
            rows.setdefault(int(c), {})[r] = s
        yield rows


def main():
    N, M, P, A = set(), set(), set(), set()
    for f in sys.argv[1:]:
        for rows in cells(f):
            col = {}
            for i in sorted(rows):
                for c, s in rows[i].items():
                    if NAME_HEAD.search(s.strip()) and len(s) < 30: col[c] = i
                for c, s in rows[i].items():
                    for e in re.findall(r'[\w.+-]+@[\w-]+\.[\w.]+', s): M.add(e.lower())
                    for d in re.findall(r'(?:972|0)?5\d[\d -]{7,10}', s):
                        d = re.sub(r'\D', '', d)
                        if len(d) >= 9: P.add(d[-9:])
                    for d in re.findall(r'(?:חשבון|עו"ש|עו״ש|כרטיס|ויזה|כאל|מסתיים ב)\D{0,12}(\d{4,9})(?!\d)', s): A.add(d)
                    if c in col and i > col[c]:
                        for part in re.split(r'[|/,•·+]| [-–] ', re.sub(r'\(.*?\)', '', s)):   # "תפקיד | שם" - כל חלק בנפרד
                            g = norm(part)
                            if NOT_NAME.search(part) or not 2 <= len(g.split()) <= 3: continue
                            N.add(g)
                            if len(g.split()) == 3: N.add(' '.join(g.split()[:2])); N.add(' '.join(g.split()[1:]))
    if len(N) < 50 or len(M) < 50 or len(P) < 50: sys.exit('🛑 נמצאו מעט מדי נתונים (%d שמות, %d מיילים, %d טלפונים). הרשימה הישנה נשארת.' % (len(N), len(M), len(P)))
    salt = secrets.token_hex(24); d = os.path.join(gdir(), 'guard'); os.makedirs(d, mode=0o700, exist_ok=True)
    out = {'at': int(time.time()), 'salt': salt}
    for key, kind, S in (('names', 'm', N), ('mails', 'e', M), ('phones', 'p', P), ('nums', 'n', A)): out[key] = sorted(mac(salt, kind, x) for x in S)
    p = os.path.join(d, 'known.json'); tmp = p + '.tmp'
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as h: json.dump(out, h)
    os.replace(tmp, p)
    print('✓ הרשימה עודכנה: %d שמות, %d מיילים, %d טלפונים, %d מספרי חשבון/כרטיס' % (len(N), len(M), len(P), len(A)))


main()
