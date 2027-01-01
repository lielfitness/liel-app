#!/usr/bin/env python3
"""עוצר commit / push שיש בו שמות, מיילים, טלפונים, מספרי חשבון, סכומים אמיתיים או מפתחות.
הרשימה הפרטית (.git/guard/known.json) נשמרת רק במחשב, כטביעות מוצפנות (HMAC) ולא כטקסט. ריענון: tools/guard/refresh.py
שימוש: check.py staged | msg <file> | push | tree <dir>"""
import hashlib, hmac, json, os, re, subprocess, sys, time

MAX_AGE_DAYS = 14
OK_PHONES = {'501234567', '500000000'}
OK_MAIL = re.compile(r'@(example\.com|users\.noreply\.github\.com)$|^noreply@anthropic\.com$', re.I)
OK_AMOUNTS = {'0', '00', '1000', '100000'}            # סכומי דוגמה מומצאים בלבד
PAY_WORDS = re.compile(r'tier|rate|salary|bonus|referral|\bpay|שכר|תעריף|לפגישה|הפני|מדרג|בונוס|תגמול', re.I)
PUBLIC_KEYS = {'docs/config.js'}                       # מפתחות שהדפדפן חייב: רק כאן
BLOCKED_FILES = re.compile(r'(^|/)(LocalConfig\.\w+|\.env[^/]*|\.clasp(rc)?\.json|known\.json|.*\.(xlsx|csv|pem|p12))$|^(backups|finance-script|onboarding-script|nadav-script|leads-sheet-script)/')
SKIP_TEXT = re.compile(r'\.(png|jpe?g|gif|ico|webp|woff2?)$|package-lock\.json$')
WORD = re.compile(r"[א-תA-Za-z][א-תA-Za-z'׳״\"-]*")
MSG_OK = set('Apps Script Properties Property Google Client Claude Opus Sonnet Fable Haiku Code Co Authored By Stage Add App Web Push Firebase Hosting Pages GitHub Telegram Drive Sheets Calendar Financy Cardcom Liel Shai Nadav Wix Make The Finance Home Health Main Ghosting'.split())


def git(*a, **k):
    return subprocess.run(('git',) + a, capture_output=True, check=k.get('check', True)).stdout


def norm(s):
    return ' '.join(w.strip("'\"׳״-").lower() for w in WORD.findall(s)).strip()


def gdir():
    return git('rev-parse', '--git-common-dir').decode().strip()


def load():
    p = os.path.join(gdir(), 'guard', 'known.json')
    if not os.path.exists(p):
        stop('חסרה הרשימה הפרטית. להריץ tools/guard/refresh.py')
    k = json.load(open(p))
    if time.time() - k['at'] > MAX_AGE_DAYS * 86400:
        stop('הרשימה הפרטית בת יותר מ-%d ימים (מאמנים ולידים חדשים לא בה). להריץ tools/guard/refresh.py' % MAX_AGE_DAYS)
    return k


def stop(t):
    print('🛑 הבדיקה עצרה: ' + t, file=sys.stderr); sys.exit(1)


def mac(salt, kind, v):
    return hmac.new(salt.encode(), (kind + ':' + v).encode(), hashlib.sha256).hexdigest()[:20]


def private_config():
    """ערכים מ-LocalConfig.gs (מזהים, מיילים, חשבון, תעריפים) - נקראים בכל בדיקה, כך שתמיד מעודכנים"""
    top = git('rev-parse', '--show-toplevel').decode().strip()
    p = os.path.join(top, 'server/src/LocalConfig.gs')
    if not os.path.exists(p):
        stop('חסר server/src/LocalConfig.gs, אי אפשר לבדוק מול הערכים הפרטיים')
    t = open(p, encoding='utf-8').read()
    pub = set(re.findall(r"(?:clientId|appUrl):\s*'([^']+)'", t))
    vals = {v for v in re.findall(r"'([^'\n]{6,})'", t) if re.search(r'\d|@|://', v) and v not in pub and not re.match(r'^\d{4}-\d\d(-\d\d)?$', v)}
    m = re.search(r'\bpay:\s*\{(.*?)\n  \}', t, re.S)
    body = re.sub(r"'[^']*'", '', m[1]) if m else ''
    tiers = [int(x) for x in re.findall(r'\[\s*\d+\s*,\s*(\d+)\s*\]', body)]
    rates = set(tiers) | {int(x) for x in re.findall(r':\s*(\d+)', body)}
    if not rates:
        stop('חסרים תנאי השכר ב-LocalConfig.gs (pay), אי אפשר לבדוק שהם לא בקוד')
    return vals, rates


def mask(v):
    return v[:2] + '…' + v[-1:] if len(v) > 3 else '…'


def scan(path, text, K, cfg, msg=False):
    out, salt = [], K['salt']
    names, mails, phones, nums = (set(K[x]) for x in ('names', 'mails', 'phones', 'nums'))
    vals, rates = cfg
    for i, l in enumerate(text.split('\n'), 1):
        hit = lambda kind, v: out.append((path, i, kind, mask(v)))
        for v in vals:
            if v in l: hit('ערך פרטי מההגדרות', v)
        for m in re.finditer(r'[\w.+-]+@[\w-]+\.[A-Za-z][\w.]*\w', l):
            if not OK_MAIL.search(m[0]): hit('מייל', m[0])
        for m in re.finditer(r'(?<![\w.])\+?\d[\d \-]{7,15}\d(?![\w])', l):
            d = re.sub(r'\D', '', m[0])[-9:]
            if d in OK_PHONES: continue
            if mac(salt, 'p', d) in phones or re.match(r'^(\+?972[ -]?|0)5\d[ -]?\d{3}[ -]?\d{4}$', m[0].strip()): hit('טלפון', m[0])
        for m in re.finditer(r'(?<![\w.#-])\d{4,}(?![\w-])', l):
            if mac(salt, 'n', m[0]) in nums: hit('מספר חשבון / כרטיס', m[0])
        for m in re.finditer(r'(?:₪|ש"ח|ש״ח)\s?(\d[\d,.]*)|(\d[\d,.]*)\s?(?:₪|ש"ח|ש״ח)|(?<![\d,(\[.])(\d{1,3}(?:,\d{3})+)(?![\d,)])', l):
            a = re.sub(r'\D', '', re.sub(r'\.\d+$', '', (m[1] or m[2] or m[3]).rstrip('.,')))
            if len(a) > 1 and a not in OK_AMOUNTS: hit('סכום', m[0])
        if PAY_WORDS.search(l):
            for m in re.finditer(r'(?<![\w.#-])\d{2,4}(?![\w%.]|-\d)', l):
                if int(m[0]) in rates and not (m[0] == '100' and re.search(r'\* 100\b|/ 100\b|100%', l)) and not re.search(r'(/|\*|slice\(0, ?|\|) ?$', l[:m.start()]): hit('תעריף שכר', m[0])
        if re.search(r'\bAKfyc[\w-]{30,}|\bAIza[\w-]{30,}', l) and path not in PUBLIC_KEYS: hit('מפתח / כתובת שרת', 'AK…')
        if re.search(r'\b\d{8,10}:[\w-]{30,}|\bgh[pousr]_\w{30,}|\bsk-[\w-]{20,}|\bAKIA\w{16}|\bGOCSPX-|-----BEGIN [A-Z ]*KEY|\bya29\.', l): hit('טוקן סודי', 'xx…')
        ws = [w.strip("'\"׳״-").lower() for w in WORD.findall(l)]
        for n in (2, 3):
            for q in range(len(ws) - n + 1):
                g = ' '.join(ws[q:q + n])
                if mac(salt, 'm', g) in names: hit('שם', g)
        if msg:
            for m in re.finditer(r'\b([A-Z][a-z]+) ([A-Z][a-z]+)\b', l):
                if m[1] not in MSG_OK and m[2] not in MSG_OK: hit('שם באנגלית בהודעה (אולי)', m[0])
    return out


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'staged'
    K, cfg, bad = load(), private_config(), []

    def file(path, raw):
        if BLOCKED_FILES.search(path): bad.append((path, 0, 'קובץ פרטי', path)); return
        if SKIP_TEXT.search(path): return
        bad.extend(scan(path, raw.decode('utf-8', 'replace'), K, cfg))

    def message(label, t):
        bad.extend(scan(label, '\n'.join(x for x in t.split('\n') if not x.startswith('#')), K, cfg, True))

    if mode == 'staged':
        for p in git('diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT').decode().split('\0'):
            if p: file(p, git('show', ':' + p))
        for who in ('GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'):
            m = re.search(r'<([^>]*)>', git('var', who).decode())
            if m and not OK_MAIL.search(m[1]): bad.append(('git config', 0, 'מייל אישי כמחבר', mask(m[1])))
    elif mode == 'msg':
        message('הודעת ה-commit', open(sys.argv[2], encoding='utf-8').read())
    elif mode == 'push':
        for line in sys.stdin.read().splitlines():
            _, new, _, old = line.split()
            if not new.strip('0'): continue
            rng = [new] if not old.strip('0') else [old + '..' + new]
            for c in git('rev-list', *rng).decode().split():
                message('commit ' + c[:7], git('log', '-1', '--format=%B', c).decode())
                for p in git('diff-tree', '--root', '--no-commit-id', '-r', '-z', '--name-only', '--diff-filter=ACMRT', c).decode().split('\0'):
                    if p: file(p, git('show', c + ':' + p))
    elif mode == 'tree':
        for r, ds, fs in os.walk(sys.argv[2]):
            ds[:] = [d for d in ds if d not in ('node_modules', '.git')]
            for f in fs:
                p = os.path.join(r, f); file(os.path.relpath(p, sys.argv[2]), open(p, 'rb').read())
    else:
        stop('מצב לא מוכר: ' + mode)
    if bad:
        seen = sorted(set(bad))
        for p, i, k, v in seen[:40]: print('  ✗ %s%s: %s (%s)' % (p, ':%d' % i if i else '', k, v), file=sys.stderr)
        stop('נמצאו %d פריטים. שום דבר לא נשמר ולא עלה.' % len(seen))
    print('✓ אין שמות, מיילים, טלפונים, חשבונות, סכומים או מפתחות')


if __name__ == '__main__':
    try: main()
    except SystemExit: raise
    except BaseException as e: stop('תקלה בבדיקה עצמה (%s). לא ממשיכים בלי בדיקה.' % type(e).__name__)
