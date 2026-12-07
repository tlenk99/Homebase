/* Homebase quick add: turns a typed sentence into a task, event, bill, work shift or groceries.
 * Runs entirely on the phone (no AI, no cost). Exposes window.parseQuick(text, ctx) and window.grocerySection(name).
 *   ctx = { today: 'YYYY-MM-DD', people: [{ id, first, me }] }
 */
(function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
  const dn = s => { const { y, m, d } = parse(s); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
  const fromDn = n => { const t = new Date(n * 864e5); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
  const addDays = (s, n) => fromDn(dn(s) + n);
  const wday = s => (((dn(s) + 4) % 7) + 7) % 7;
  const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /* ---------- grocery store sections ---------- */
  const SECTIONS = [
    ['produce', 'Produce'], ['bakery', 'Bakery'], ['meat', 'Meat & seafood'], ['dairy', 'Dairy & eggs'], ['deli', 'Deli'],
    ['frozen', 'Frozen'], ['pantry', 'Pantry'], ['snacks', 'Snacks'], ['drinks', 'Drinks'], ['household', 'Household'],
    ['personal', 'Health & beauty'], ['pets', 'Pets'], ['baby', 'Baby'], ['other', 'Other'],
  ];
  // Checked in order, so specific phrases ("dog food", "ice cream", "black pepper") win over single words.
  const RULES = [
    ['pets', 'dog food|cat food|dog treats?|cat treats?|treats|mallie|poop bags?|cat litter|litter|kibble|bully sticks?|chews?|flea|heartworm|puppy pads?'],
    ['baby', 'diapers?|formula|baby wipes|baby food|pacifiers?'],
    ['frozen', 'frozen \\w+|ice cream|popsicles?|ice|frozen pizza|waffles|tater tots|fries'],
    ['snacks', 'tortilla chips|potato chips|chips|crackers?|cookies?|candy|chocolate|popcorn|pretzels?|granola bars?|protein bars?|snacks?|trail mix|gummies'],
    ['household', 'paper towels?|toilet paper|tp|napkins?|trash bags?|garbage bags?|aluminum foil|foil|plastic wrap|ziplocs?|zip ?lock bags?|dish soap|dishwasher pods?|detergent|laundry \\w+|dryer sheets|sponges?|cleaner|bleach|clorox|lysol|disinfecting wipes|batteries|light ?bulbs?|candles?|air filters?'],
    ['personal', 'shampoo|conditioner|toothpaste|toothbrush(es)?|deodorant|lotion|razors?|floss|hand soap|body wash|soap|sunscreen|tylenol|advil|ibuprofen|medicine|vitamins?|tampons|pads|makeup|contact solution|band-?aids?|q-?tips|cotton balls'],
    ['dairy', 'oat milk|almond milk|milk|cheese|cheddar|mozzarella|parmesan|butter|yogh?urt|eggs?|sour cream|heavy cream|whipping cream|cream cheese|half and half|half & half|creamer|cottage cheese|cream'],
    ['meat', 'chicken|beef|ground \\w+|steaks?|pork|bacon|sausages?|ham|turkey|salmon|shrimp|fish|tuna|tilapia|cod|lamb|hot dogs?|meatballs|ribs|brisket|crab|lobster'],
    ['deli', 'deli \\w+|salami|prosciutto|pepperoni|hummus|rotisserie chicken|lunch meat|sliced turkey'],
    ['bakery', 'bread|bagels?|buns?|rolls?|tortillas?|croissants?|muffins?|english muffins|pitas?|baguettes?|cake|donuts?'],
    ['drinks', 'sparkling water|water|seltzer|la ?croix|soda|coke|pepsi|sprite|juice|orange juice|lemonade|beer|wine|kombucha|gatorade|energy drinks?|coffee pods|k-?cups'],
    ['pantry', 'black pepper|peanut butter|olive oil|maple syrup|rice|pasta|spaghetti|noodles|flour|sugar|salt|oil|vinegar|sauce|ketchup|mustard|mayo(nnaise)?|jelly|jam|honey|syrup|cereal|oats|oatmeal|beans|soup|broth|stock|canned \\w+|spices?|cinnamon|vanilla|baking soda|baking powder|coffee|tea|nuts|almonds|peanuts|granola|salsa|dressing|quinoa|breadcrumbs'],
    ['produce', 'sweet potato(es)?|green beans|green onions?|bell peppers?|apples?|bananas?|oranges?|lemons?|limes?|grapes|berries|strawberries|blueberries|raspberries|avocados?|tomato(es)?|potato(es)?|onions?|garlic|lettuce|spinach|kale|carrots?|celery|cucumbers?|peppers?|broccoli|cauliflower|zucchini|squash|mushrooms?|corn|cilantro|parsley|basil|ginger|peach(es)?|pears?|plums?|mangos?|mangoes|pineapples?|melons?|watermelons?|cantaloupe|kiwis?|cherries|salad|herbs|asparagus|cabbage|jalapenos?|scallions?|fruit|veggies|vegetables|produce'],
  ].map(([sec, words]) => [sec, new RegExp(`(^|\\b)(${words})(\\b|$)`, 'i')]);
  function grocerySection(name) {
    const n = String(name || '').toLowerCase();
    for (const [sec, re] of RULES) if (re.test(n)) return sec;
    return 'other';
  }

  /* ---------- dates and times ---------- */
  const WDAYS = [['sunday', 'sun'], ['monday', 'mon'], ['tuesday', 'tues', 'tue'], ['wednesday', 'wed'], ['thursday', 'thurs', 'thur', 'thu'], ['friday', 'fri'], ['saturday', 'sat']];
  const WD_RE = '(' + WDAYS.flat().sort((a, b) => b.length - a.length).join('|') + ')';
  const wdIndex = w => WDAYS.findIndex(names => names.includes(w.toLowerCase()));
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MONTH_RE = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';
  const NUMWORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const EVENING_WORDS = /\b(dinner|tonight|evening|night|date|movie|party|concert|game|drinks|bar|show)\b/i;
  const EVENT_WORDS = /\b(dentist|doctor|dr\.?|appointment|appt|vet|meeting|dinner|lunch|breakfast|brunch|party|flight|concert|game|haircut|hair cut|movie|wedding|class|practice|church|interview|reservation|visit|checkup|check-up|massage|nails|show|trip|recital|game night|playdate|bbq|cookout)\b/i;

  function upcomingWeekday(T, idx, includeToday) {
    let d = (idx - wday(T) + 7) % 7;
    if (d === 0 && !includeToday) d = 7;
    return addDays(T, d);
  }
  function nextDayOfMonth(T, day) {
    const t = parse(T);
    for (let i = 0; i < 14; i++) {
      const m0 = t.m - 1 + i, y = t.y + Math.floor(m0 / 12), m = (m0 % 12) + 1;
      if (day <= dim(y, m)) { const s = ymd(y, m, day); if (s >= T) return s; }
    }
    return '';
  }
  /** 12-hour guess for a bare hour like "at 7": evenings for dinners, otherwise 7-11 is morning, 1-6 is afternoon. */
  function guessHour(h, ctxText) {
    if (h === 12) return 12;
    if (h >= 13) return h;
    if (h >= 1 && h <= 6) return h + 12;
    return EVENING_WORDS.test(ctxText) ? h + 12 : h;
  }
  const hm = (h, m) => `${pad(h)}:${pad(m || 0)}`;
  function to24(h, m, ap) {
    h = Number(h); m = Number(m || 0);
    if (!ap) return null;
    const p = ap[0].toLowerCase();
    if (p === 'p' && h < 12) h += 12;
    if (p === 'a' && h === 12) h = 0;
    return hm(h, m);
  }

  function parseQuick(raw, ctx) {
    const T = ctx.today, people = ctx.people || [];
    const me = people.find(p => p.me), partner = people.find(p => !p.me);
    const original = String(raw || '').trim().replace(/\s+/g, ' ');
    const out = { type: 'task', title: '', date: '', time: '', end: '', repeat: 'none', days: [], amount: null, who: 'both', kind: 'event', items: [], autopay: false };
    if (!original) return null;
    let s = ' ' + original + ' ';
    let forMe = false;
    s = s.replace(/^\s*(remind me to|remind me|remember to|don't forget to|dont forget to|i need to|need to|i have to|have to|gotta|i gotta)\s+/i, (x) => { forMe = /\b(me|i)\b/i.test(x); return ' '; });
    const take = re => { const m = s.match(re); if (m) s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); return m; };

    // ---- groceries ----
    const gPrefix = s.match(/^\s*(buy|get|pick up|grab|groceries:?|grocery list:?|add to groceries:?|add to (the )?grocery list:?)\s+/i);
    const gSuffix = s.match(/\s+(to|on) (the )?(groceries|grocery list|shopping list)\s*$/i);
    const splitItems = txt => txt.split(/\s*,\s*|\s+and\s+|\s*&\s*|\s*\+\s*/i).map(x => x.trim().replace(/^(some|a|an)\s+/i, '')).filter(Boolean);
    const hasTimeOrDate = /\b(today|tonight|tomorrow|tmrw|every|daily|weekly|monthly|\d{1,2}(:\d{2})?\s*(am|pm)|\d{1,2}\/\d{1,2}|\$\d)/i.test(original) || new RegExp('\\b' + WD_RE + '\\b', 'i').test(original) || new RegExp('\\b' + MONTH_RE + '\\.?\\s+\\d', 'i').test(original);
    const explicitG = (gPrefix && /grocer/i.test(gPrefix[0])) || gSuffix;
    const looksLikeGroceries = txt => splitItems(txt).some(x => grocerySection(x) !== 'other');
    if (gPrefix && !explicitG && !looksLikeGroceries(s.slice(gPrefix[0].length))) { /* "pick up dry cleaning" is a task */ }
    else if (gPrefix || gSuffix) {
      let body = s; if (gPrefix) body = body.slice(gPrefix[0].length); if (gSuffix) body = body.slice(0, body.length - gSuffix[0].length + (gPrefix ? 0 : 0));
      body = body.replace(/\s+(to|on) (the )?(groceries|grocery list|shopping list)\s*$/i, '');
      body = body.replace(/^\s*(add|put|please add)\s+/i, '');
      out.type = 'grocery'; out.items = splitItems(body.trim()); out.title = out.items[0] || '';
      return out.items.length ? out : null;
    }
    const VERB = /^(call|pay|clean|fix|email|schedule|book|take|change|wash|mow|text|plan|cancel|return|pick|replace|install|vacuum|sweep|mop|feed|walk|bathe|cook|make|bake|order|renew|file|send|mail|water|trim|organize|empty|charge|move|paint|drop|bring|ask|check|update|finish|start|write|read|watch|visit|meet|see|remind|remember|don't|dont|need|have|go)\b/i;
    if (!hasTimeOrDate && !VERB.test(original)) {
      const parts = splitItems(original);
      const shortParts = parts.every(p => p.split(' ').length <= 3);
      if ((parts.length >= 2 && shortParts)
          || (parts.length === 1 && grocerySection(parts[0]) !== 'other' && parts[0].split(' ').length <= 3)) {
        out.type = 'grocery'; out.items = parts; out.title = parts[0]; return out;
      }
    }

    // ---- money (bills) ----
    const money = take(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|\b(\d+(?:\.\d{1,2})?)\s?(?:dollars|bucks)\b/i);
    if (money) out.amount = Number(((money[1] || money[3] || '0').replace(/,/g, '')) + (money[2] ? '.' + money[2] : ''));
    else { const dec = take(/\b(\d{1,5}\.\d{2})\b/); if (dec) out.amount = Number(dec[1]); }
    if (take(/\b(on |set to )?(auto-?pay|auto pay)\b/i)) out.autopay = true;

    // ---- kind words ----
    const isBirthday = /\b(birthday|bday|b-day)\b/i.test(original);
    const isAnniv = /\banniversary\b/i.test(original);
    const isDateNight = /\bdate night\b|\bdate with\b/i.test(original);
    const isWork = /\b(work|works|working|shift)\b/i.test(original) && !/\b(homework|workout|network|paperwork|artwork|framework)\b/i.test(original);

    // ---- repeating ----
    let repWd = -1;
    let m;
    if ((m = take(new RegExp('\\bevery\\s+other\\s+(week|' + WD_RE + ')\\b', 'i')))) { out.repeat = 'biweekly'; if (m[2]) repWd = wdIndex(m[2]); }
    else if (take(/\b(every\s*day|daily|each day|nightly|every night|every morning|every evening)\b/i)) out.repeat = 'daily';
    else if ((m = take(new RegExp('\\b(?:every|each)\\s+' + WD_RE + 's?\\b', 'i')))) { out.repeat = 'weekly'; repWd = wdIndex(m[1]); }
    if (out.repeat === 'none') {
      if (take(/\b(bi-?weekly|every\s+(2|two)\s+weeks|every other week)\b/i)) out.repeat = 'biweekly';
      else if (take(/\b(weekly|every\s+week|each\s+week|once\s+a\s+week)\b/i)) out.repeat = 'weekly';
      else if (take(/\b(quarterly|every\s+(3|three)\s+months)\b/i)) out.repeat = 'quarterly';
      else if (take(/\b(monthly|every\s+month|each\s+month|once\s+a\s+month)\b/i)) out.repeat = 'monthly';
      else if (take(/\b(yearly|annually|every\s+year|each\s+year|once\s+a\s+year)\b/i)) out.repeat = 'yearly';
      else if ((m = take(new RegExp('\\b' + WD_RE + 's\\b', 'i'))) && wdIndex(m[1]) >= 0) { out.repeat = 'weekly'; repWd = wdIndex(m[1]); }   // "Tuesdays"
    }

    // ---- work days ("mon-fri", "weekdays") ----
    if (isWork) {
      if (take(/\b(mon(day)?\s*(-|–|to|through|thru)\s*fri(day)?|weekdays)\b/i)) out.days = [1, 2, 3, 4, 5];
      else if (take(/\bweekends\b/i)) out.days = [0, 6];
      else {
        const re = new RegExp('\\b' + WD_RE + '\\b', 'ig'); const found = [...s.matchAll(re)].map(x => wdIndex(x[1]));
        if (found.length >= 2) { out.days = [...new Set(found)].sort(); s = s.replace(re, ' '); }
      }
    }

    // ---- time range ("9-5", "3pm to 11pm") ----
    const R = take(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?\s*(?:-|–|to|until|till)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?\b/i);
    if (R && Number(R[1]) <= 24 && Number(R[4]) <= 24 && (R[3] || R[6] || isWork || /\b(from|at)\b/i.test(original))) {
      const h1 = Number(R[1]), m1 = Number(R[2] || 0), h2 = Number(R[4]), m2 = Number(R[5] || 0);
      let start = to24(h1, m1, R[3]);
      if (!start) {
        const end12 = R[6] ? Number(to24(h2, m2, R[6]).slice(0, 2)) : null;
        if (end12 != null) start = hm(end12 >= 12 && h1 % 12 <= h2 % 12 && h1 < 12 ? h1 + 12 : h1 % 24, m1);   // "3-11pm" -> 3 PM, "9-5pm" -> 9 AM
        else start = hm(h1 >= 7 && h1 <= 11 ? h1 : h1 === 12 ? 12 : h1 >= 13 ? h1 : h1 + 12, m1);           // bare "9-5" -> 9 AM, "3-11" -> 3 PM
      }
      let end = to24(h2, m2, R[6]);
      if (!end) {                                    // pick the first matching clock time after the start; past midnight means the next day
        const sh = Number(start.slice(0, 2)) + Number(start.slice(3)) / 60, base = h2 % 12;
        const c = [base, base + 12].find(x => x + m2 / 60 > sh);
        end = hm(c == null ? base : c, m2);
      }
      out.time = start; out.end = end;
    } else if (R) { s = s.replace(/\s+$/, ' ') + R[0] + ' '; }

    // ---- dates (before single times, so "the 12th" isn't read as 12:00) ----
    let date = '';
    if (take(/\bday after tomorrow\b/i)) date = addDays(T, 2);
    else if ((m = take(/\btonight\b/i))) { date = T; if (!out.time && (EVENT_WORDS.test(original) || isDateNight)) out.time = '19:00'; }
    else if (take(/\btoday\b/i)) date = T;
    else if ((m = take(/\b(tomorrow|tmrw|tmr)(\s+(morning|night|evening|afternoon))?\b/i))) {
      date = addDays(T, 1);
      if (!out.time && m[3]) out.time = { morning: '09:00', afternoon: '14:00', evening: '18:00', night: '19:00' }[m[3].toLowerCase()];
    }
    else if ((m = take(/\bin\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(day|days|week|weeks|month|months)\b/i))) {
      const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMWORDS[m[1].toLowerCase()];
      if (/day/i.test(m[2])) date = addDays(T, n); else if (/week/i.test(m[2])) date = addDays(T, 7 * n);
      else { const t = parse(T), mm = t.m - 1 + n, y = t.y + Math.floor(mm / 12), mo = (mm % 12) + 1; date = ymd(y, mo, Math.min(t.d, dim(y, mo))); }
    }
    else if (take(/\bnext\s+week\b/i)) date = upcomingWeekday(T, 1, false);
    else if (take(/\b(this\s+)?weekend\b/i)) date = (wday(T) === 6 || wday(T) === 0) ? T : upcomingWeekday(T, 6, false);
    else if ((m = take(new RegExp('\\b' + MONTH_RE + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b', 'i')))) {
      const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, d = Number(m[2]);
      if (m[3]) date = ymd(Number(m[3]), mo, Math.min(d, dim(Number(m[3]), mo)));
      else { const t = parse(T); let y = t.y; let c = ymd(y, mo, Math.min(d, dim(y, mo))); if (c < T) { y++; c = ymd(y, mo, Math.min(d, dim(y, mo))); } date = c; }
    }
    else if ((m = take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
      const mo = Number(m[1]), d = Number(m[2]);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        if (m[3]) { const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]); date = ymd(y, mo, Math.min(d, dim(y, mo))); }
        else { const t = parse(T); let y = t.y; let c = ymd(y, mo, Math.min(d, dim(y, mo))); if (c < T) { y++; c = ymd(y, mo, Math.min(d, dim(y, mo))); } date = c; }
      }
    }
    else if ((m = take(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)?\b|\b(\d{1,2})(?:st|nd|rd|th)\b/i))) {
      const d = Number(m[1] || m[2]); if (d >= 1 && d <= 31) date = nextDayOfMonth(T, d);
    }
    else if ((m = s.match(new RegExp('\\b(next|this|on|by)?\\s*' + WD_RE + '\\b', 'i'))) && (m[1] || !/^(sun|sat|wed|mon)$/i.test(m[2]) || /^[A-Z]/.test(m[2]))) {
      take(new RegExp(esc(m[0]).replace(/^\\s+/, ''), 'i'));
      const idx = wdIndex(m[2]);
      if (idx >= 0) {
        date = upcomingWeekday(T, idx, !m[1] || /this|on/i.test(m[1]));
        if (m[1] && /next/i.test(m[1]) && dn(date) - dn(T) <= 6 - wday(T)) date = addDays(date, 7);
      }
    }
    if (repWd >= 0 && !date) date = upcomingWeekday(T, repWd, true);
    out.date = date;

    // ---- single time ----
    if (!out.time) {
      let t = null;
      if ((m = take(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=\W|$)/i)) || (m = take(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a|p)\b/i))) t = to24(m[1], m[2], m[3]);
      else if (take(/\b(at\s+)?noon\b/i)) t = '12:00';
      else if (take(/\b(at\s+)?midnight\b/i)) t = '00:00';
      else if ((m = take(/\b(?:at\s+)?(\d{1,2}):(\d{2})\b/))) t = hm(guessHour(Number(m[1]), original), m[2]);
      else if ((m = take(/\bat\s+(\d{1,2})\b/i))) t = hm(guessHour(Number(m[1]), original), 0);
      if (t && /^\d{2}:\d{2}$/.test(t) && Number(t.slice(0, 2)) < 24) out.time = t;
      else if ((m = take(/\b(in the |this )?(morning|afternoon|evening)\b/i)) && (date || isDateNight)) out.time = { morning: '09:00', afternoon: '14:00', evening: '18:00' }[m[2].toLowerCase()];
    }

    // ---- who ----
    let named = null;
    for (const p of people) {
      if (!p.first) continue;
      const re = new RegExp('(^|\\s)(for\\s+)?' + esc(p.first) + '(\'s|’s|s)?(?=\\s|[.,!?]|$)', 'i');
      const hit = s.match(re);
      if (hit) { named = p; if (!isBirthday && !isAnniv) s = s.slice(0, hit.index) + ' ' + s.slice(hit.index + hit[0].length); break; }
    }
    if (named) out.who = named.id;
    else if (forMe && me) out.who = me.id;
    else if (/\b(for me|i|i'm|im|my|me)\b/i.test(s) && !/\bmy\s+(mom|dad|mother|father|sister|brother|grandma|grandpa|friend|boss|aunt|uncle|cousin|niece|nephew|son|daughter)\b/i.test(s) && me) {
      out.who = me.id;
      if (!isBirthday) take(/\b(for me|i have|i've got|i need to|i have to|i|i'm|im|me)\b/i), take(/\bmy\b/i);
    }
    else if (partner && (m = s.match(/\b(for\s+)?(my wife|my husband|my partner|wife|husband|partner|her|him|she|he)\b/i))) {
      out.who = partner.id; if (!isBirthday) take(/\b(for\s+)?(my wife|my husband|my partner|wife|husband|partner|her|him|she|he)\b/i);
    }
    else if (take(/\b(for\s+)?(both of us|us both|both|us|we)\b/i)) out.who = 'both';

    // ---- decide what it is ----
    if (isBirthday || isAnniv) {
      out.type = 'event'; out.kind = isBirthday ? 'birthday' : 'anniversary'; out.repeat = 'yearly';
      if (isBirthday && out.who === (me && me.id) && /\bmy\b/i.test(original)) { s = s.replace(/\bmy\b/i, me.first + '’s'); }
    } else if (isWork && (out.time || out.days.length)) {
      out.type = 'work';
      if (out.days.length && out.repeat === 'none') out.repeat = 'weekly';
      if (out.repeat !== 'none' && !out.days.length) out.days = [wday(out.date || T)];
      take(/\b(i|i'm|im)?\s*(work|works|working|shift)\b/i); take(/\bat\b/i);
    } else if (out.amount != null) {
      out.type = 'bill';
      if (out.repeat === 'none' && !/\b(once|one time|one-time)\b/i.test(original)) out.repeat = 'monthly';
      take(/\b(once|one time|one-time)\b/i);
    } else if (isDateNight) {
      out.type = 'event'; out.kind = 'date'; if (!out.time) out.time = '19:00';
    } else if (out.time || (out.date && EVENT_WORDS.test(original) && out.repeat === 'none')) {
      out.type = 'event';
    } else {
      out.type = 'task';
      if (out.repeat !== 'none' && !out.date) out.date = T;
    }

    // ---- title: what's left, minus loose connecting words ----
    let title = s.replace(/[\s,;]+/g, ' ').trim();
    const FILLER = /^(on|at|for|by|due|the|a|an|to|every|each|next|this|from|in|and|is|are|be|need|needs|of|until|starting|start|@|-|–|:)$/i;
    let words = title.split(' ');
    while (words.length && FILLER.test(words[0])) words.shift();
    while (words.length && FILLER.test(words[words.length - 1])) words.pop();
    title = words.join(' ').replace(/^(remind me to|remember to|don't forget to|dont forget to|need to|have to|gotta)\s+/i, '').trim();
    if (out.type === 'bill') title = title.replace(/^(pay|pay the)\s+/i, '');
    if (!title) title = out.type === 'work' ? 'Work' : out.type === 'bill' ? 'Bill' : out.kind === 'date' ? 'Date night' : 'Task';
    out.title = title.charAt(0).toUpperCase() + title.slice(1);
    if (out.type === 'work' && /^work$/i.test(out.title)) out.title = 'Work';
    return out;
  }

  const api = { parseQuick, grocerySection, SECTIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') Object.assign(window, api);
  if (typeof globalThis !== 'undefined') globalThis.HomebaseQuick = api;   // the Siri function on the server
})();
