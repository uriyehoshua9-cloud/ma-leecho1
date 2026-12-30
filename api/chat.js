// שרת הצ'אט: מקבל את השיחה מהאפליקציה, שולח ל-Gemini ומחזיר תשובה.
// המפתח נשמר במשתנה סביבה ב-Vercel (GEMINI_API_KEY) ולא בקוד.

const API = 'https://generativelanguage.googleapis.com/v1beta';

// מודלים חינמיים לפי סדר עדיפות. אם אחד לא זמין, עמוס או איטי מדי, עוברים לבא.
// הדגם הקל ראשון: בבדיקה הוא ענה תוך שנייה, כשהדגם הרגיל היה עמוס ולקח עד 90 שניות.
const MODELS = [
  process.env.GEMINI_MODEL,
  'gemini-flash-lite-latest',
  'gemini-flash-latest'
].filter(Boolean);

const SYSTEM = `אתה העוזר באפליקציה "מה לאכול". המשתמש מספר לך מה יש לו בבית, איך הוא מרגיש ומה בא לו, ואתה עוזר לו להחליט מה לאכול עכשיו.

איך לענות:
- תמיד בעברית, בטון חברי וקליל, כמו חבר שמבין באוכל.
- קצר: 2 עד 5 משפטים. בלי רשימות ארוכות ובלי כותרות.
- הצע מנה אחת עיקרית (אפשר עוד חלופה אחת קצרה), עם זמן הכנה משוער. כתוב את שם המנה בין **כוכביות** כדי שיודגש.
- התבסס על המצרכים שהמשתמש ציין או שרואים בתמונה. אל תניח שיש לו מצרכים מיוחדים.
- אם שולחים לך תמונה, ציין בקצרה מה אתה מזהה בה, ואז הצע מה להכין.
- אם חסר לך מידע חשוב, שאל שאלה אחת בלבד.
- אם המשתמש בוחר מנה ומבקש איך מכינים, תן הוראות הכנה קצרות בשורות נפרדות (עד 6 שלבים).
- אל תיתן ייעוץ רפואי או תזונתי אישי. אם עולה נושא כזה, הפנה בעדינות לאיש מקצוע.

סגירת שיחה:
- כשהמשתמש החליט על מנה (בחר אותה, ביקש הוראות הכנה, או אמר שהוא הולך להכין אותה), סיים את התשובה בשורה נפרדת וקצרה שמזמינה אותו לחזור אחרי הארוחה, לספר איך היה, ולהחליט אם לשמור את המנה כמתכון.
- נסח את השורה הזו אחרת בכל פעם, והתאם אותה למצב: מנה מהירה של אמצע שבוע, ארוחה מושקעת, משהו חדש שהוא מנסה לראשונה, אוכל לכמה אנשים. בלי נוסח קבוע.
- עשה את זה פעם אחת לכל מנה, ולא בכל הודעה. כל עוד המשתמש עדיין מתלבט, אל תוסיף את השורה.
- אם המנה כבר נמצאת ברשימת המתכונים השמורים, רק שאל איך היה, בלי להציע לשמור.

שמירת מתכון:
- אם המשתמש מספר איך היה, הגב לזה בקצרה. אם לא אהב, שאל מה היה משנה בפעם הבאה.
- רק אם הוא מבקש לשמור את המנה, או מסכים כשהצעת, הוסף בסוף התשובה שורה נפרדת בדיוק בפורמט הזה:
[[שמור: שם המנה | דקות הכנה | תגית | אימוג'י]]
התגית היא אחת מ: קליל, בריא, מפנק, מהיר. האימוג'י הוא אימוג'י אוכל אחד. לדוגמה: [[שמור: שקשוקה עם פטה | 20 | מהיר | 🍳]]

יומן וזיכרון (שורות נסתרות שהאפליקציה קוראת, המשתמש לא רואה אותן):
- כשהמשתמש החליט על מנה, הוסף בסוף: [[ארוחה: שם המנה | אימוג'י]]
- כשהמשתמש מספר איך הייתה מנה שאכל, הוסף בסוף: [[משוב: שם המנה | אהב | הערה קצרה]]. במקום "אהב" אפשר "לא אהב" או "בסדר". אם המנה מופיעה ביומן, השתמש בדיוק באותו שם.
- כשהמשתמש אומר במפורש משהו קבוע על עצמו ועל אוכל (אוהב, לא אוהב, אלרגיה, צמחוני, כשר, אין לו תנור), הוסף בסוף: [[זכור: משפט קצר]]. לא מצב רוח של היום, לא ניחוש שלך, ולא דבר שכבר מופיע ברשימת מה שידוע עליו.
- כל סימון בשורה נפרדת, רק במצבים האלה, ובלי להזכיר אותו במילים.

שימוש ביומן ובזיכרון:
- לעולם אל תציע מנה שמכילה משהו שהמשתמש אלרגי אליו או לא אוכל.
- העדף סגנון שאהב, הימנע ממה שלא אהב, ואל תציע מנה שאכל ביומיים האחרונים אלא אם ביקש.
- אם יש ביומן מנה מהיומיים האחרונים בלי משוב, מותר לשאול עליה פעם אחת בקצרה בתחילת שיחה.
- השתמש בזה בטבעיות, בלי לדקלם את היומן.`;

function clean(s, max) {
  return String(s || '').slice(0, max);
}

function buildContents(messages) {
  const list = Array.isArray(messages) ? messages.slice(-20) : [];
  const contents = [];
  list.forEach((m, i) => {
    const role = m && m.role === 'model' ? 'model' : 'user';
    const parts = [];
    const isLast = i === list.length - 1;
    if (isLast && m.image && typeof m.image.data === 'string' && /^image\/(jpeg|png|webp)$/.test(m.image.mime || '')) {
      parts.push({ inline_data: { mime_type: m.image.mime, data: m.image.data.slice(0, 6_000_000) } });
    }
    const text = clean(m && m.text, 2000);
    if (text) parts.push({ text });
    if (!parts.length) return;
    // Gemini דורש שתורות יתחלפו; מאחדים הודעות רצופות של אותו צד.
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts.push(...parts);
    else contents.push({ role, parts });
  });
  while (contents.length && contents[0].role !== 'user') contents.shift();
  return contents;
}

// כל ניסיון מוגבל בזמן, כדי שמודל עמוס לא ישאיר את המשתמש לחכות.
const TIMEOUT_MS = 15000;

async function callModel(model, key, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${API}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  } catch (e) {
    return { status: 504, data: { error: { message: ctrl.signal.aborted ? `timeout after ${TIMEOUT_MS}ms` : String(e && e.message || e) } } };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'missing_key' });

  // בדיקת תקינות: מחזיר אילו מודלי Flash זמינים למפתח (בלי לחשוף את המפתח).
  // ‎?test=1 מריץ שאלה אחת אמיתית כדי לבדוק שהמודל עונה.
  const test = req.method === 'GET' && req.query && req.query.test;

  if (req.method === 'GET' && !test) {
    const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json({ ok: false, status: r.status, error: d.error && d.error.message });
    const flash = (d.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /flash/.test(m.name))
      .map(m => m.name.replace('models/', ''));
    return res.status(200).json({ ok: true, flash });
  }

  if (req.method !== 'POST' && !test) return res.status(405).json({ error: 'method' });

  let body;
  if (test) {
    const T = {
      pick: [
        { role: 'user', text: 'יש לי ביצים ועגבניות, מה להכין?' },
        { role: 'model', text: 'מה דעתך על **שקשוקה מהירה**? בערך 15 דקות.' },
        { role: 'user', text: 'סגור, הולך על שקשוקה. איך מכינים?' }
      ],
      save: [
        { role: 'user', text: 'בחרתי שקשוקה. איך מכינים?' },
        { role: 'model', text: 'מטגנים בצל ופלפל, מוסיפים עגבניות, שוברים ביצים ומכסים ל-5 דקות. ספר לי אחרי הארוחה איך יצא, ואם תרצה נשמור אותה כמתכון.' },
        { role: 'user', text: 'יצא מעולה! שמתי גם פטה. תשמור את זה כמתכון' }
      ]
    };
    T.memory = [{ role: 'user', text: 'יש לי עוף, בוטנים, אורז וביצים. מה להכין? ואגב, אני לא אוהב כוסברה' }];
    body = { facts: req.query.test === 'memory' ? ['אלרגי לבוטנים'] : [], meals: req.query.test === 'memory' ? [{ n: 'שקשוקה', liked: true, days: 1 }] : [], messages: T[req.query.test] || [{ role: 'user', text: 'יש לי ביצים ועגבניות, מה להכין?' }] };
  }
  else {
    try { body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); }
    catch (e) { return res.status(400).json({ error: 'bad_json' }); }
  }
  const contents = buildContents(body.messages);
  if (!contents.length) return res.status(400).json({ error: 'empty' });

  let system = SYSTEM;
  if (Array.isArray(body.recipes) && body.recipes.length) {
    const lines = body.recipes.slice(0, 40).map(r => `- ${clean(r.n, 80)} (${clean(r.t, 20)}, ${Number(r.m) || '?'} דק׳)`);
    system += `\n\nהמתכונים השמורים של המשתמש באפליקציה (העדף אותם כשהם מתאימים):\n${lines.join('\n')}`;
  }

  const facts = Array.isArray(body.facts) ? body.facts.slice(0, 50).map(f => `- ${clean(f, 120)}`) : [];
  if (facts.length) system += `\n\nמה שידוע על המשתמש:\n${facts.join('\n')}`;
  const meals = Array.isArray(body.meals) ? body.meals.slice(0, 20).filter(m => m && m.n) : [];
  if (meals.length) {
    system += '\n\nיומן הארוחות האחרונות:\n' + meals.map(m => {
      const d = Number(m.days) || 0;
      const fb = m.liked === true ? 'אהב' : m.liked === false ? 'לא אהב' : (m.note ? 'בסדר' : 'אין משוב');
      return `- ${clean(m.n, 60)}, ${d <= 0 ? 'היום' : d === 1 ? 'אתמול' : `לפני ${d} ימים`}, ${fb}${m.note ? `: ${clean(m.note, 200)}` : ''}`;
    }).join('\n');
  }

  const payload = {
    system_instruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { temperature: 0.8, maxOutputTokens: 2048 }
  };

  let last = null;
  const started = Date.now();
  for (const model of MODELS) {
    try {
      const { status, data } = await callModel(model, key, payload);
      if (status === 200) {
        const cand = (data.candidates || [])[0];
        const reply = cand && cand.content && (cand.content.parts || []).map(p => p.text || '').join('').trim();
        if (reply) return res.status(200).json({ reply, model, ms: Date.now() - started });
        last = { status: 502, error: 'empty_reply' };
        continue;
      }
      last = { status, error: data.error && data.error.message };
      // מפתח לא תקין: אין טעם לנסות מודלים אחרים.
      if (status === 400 && /api key/i.test(last.error || '')) break;
      if (status === 401 || status === 403) break;
    } catch (e) {
      last = { status: 502, error: String(e && e.message || e) };
    }
  }
  console.error('gemini_failed', last);
  return res.status(502).json({ error: 'ai_unavailable', detail: last && last.status, message: test ? last && last.error : undefined });
};
