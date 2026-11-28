/**
 * Persian-music helpers: script detection, Latin ↔ Persian names of well-known
 * singers (so "googoosh" also finds «گوگوش»), and a ranking boost so Persian
 * and popular results come first.
 */

const PERSIAN_CHARS = /[؀-ۿﮊپچگکی]/;

export const hasPersian = (s: string | undefined) => !!s && PERSIAN_CHARS.test(s);

/** Unifies Arabic/Persian letter variants and strips diacritics / ZWNJ for matching. */
export function normalizePersian(s: string) {
  return s
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[أإٱآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ً-ٰٟـ]/g, '') // harakat, superscript alef, tatweel
    .replace(/[‌‍]/g, ' ');
}

/** Well-known Persian singers: Latin spellings → Persian. */
const ARTISTS: [string[], string][] = [
  [['googoosh', 'gugush'], 'گوگوش'],
  [['ebi', 'ebrahim hamedi'], 'ابی'],
  [['dariush', 'dariush eghbali', 'dariosh'], 'داریوش'],
  [['hayedeh', 'haydeh'], 'هایده'],
  [['mahasti'], 'مهستی'],
  [['moein', 'moin'], 'معین'],
  [['viguen', 'vigen'], 'ویگن'],
  [['sattar'], 'ستار'],
  [['siavash ghomayshi', 'siavash ghomeishi'], 'سیاوش قمیشی'],
  [['shadmehr aghili', 'shadmehr'], 'شادمهر عقیلی'],
  [['mohsen yeganeh', 'yeganeh'], 'محسن یگانه'],
  [['mohsen chavoshi', 'chavoshi'], 'محسن چاوشی'],
  [['homayoun shajarian', 'homayoun'], 'همایون شجریان'],
  [['mohammad reza shajarian', 'mohammadreza shajarian', 'shajarian'], 'محمدرضا شجریان'],
  [['shahram nazeri', 'nazeri'], 'شهرام ناظری'],
  [['alireza assar', 'assar'], 'علیرضا عصار'],
  [['sirvan khosravi', 'sirvan'], 'سیروان خسروی'],
  [['xaniar khosravi', 'xaniar'], 'زانیار خسروی'],
  [['hamed homayoun'], 'حامد همایون'],
  [['reza sadeghi'], 'رضا صادقی'],
  [['benyamin bahadori', 'benyamin'], 'بنیامین بهادری'],
  [['ehsan khajeh amiri', 'ehsan khajehamiri'], 'احسان خواجه امیری'],
  [['morteza pashaei', 'pashaei'], 'مرتضی پاشایی'],
  [['mehdi yarrahi', 'yarrahi'], 'مهدی یراحی'],
  [['babak jahanbakhsh'], 'بابک جهانبخش'],
  [['reza bahram'], 'رضا بهرام'],
  [['mazyar fallahi'], 'مازیار فلاحی'],
  [['ali lohrasbi'], 'علی لهراسبی'],
  [['hamid askari'], 'حمید عسکری'],
  [['macan band', 'macan'], 'ماکان بند'],
  [['faramarz aslani'], 'فرامرز اصلانی'],
  [['kourosh yaghmaei', 'kourosh yaghmaee'], 'کوروش یغمایی'],
  [['farhad mehrad', 'farhad'], 'فرهاد مهراد'],
  [['fereydoun foroughi', 'fereydoon foroughi'], 'فریدون فروغی'],
  [['marzieh'], 'مرضیه'],
  [['delkash'], 'دلکش'],
  [['banan'], 'بنان'],
  [['elahe'], 'الهه'],
  [['pouran'], 'پوران'],
  [['leila forouhar'], 'لیلا فروهر'],
  [['andy madadian', 'andy'], 'اندی'],
  [['shahram shabpareh'], 'شهرام شب پره'],
  [['hassan shamaizadeh'], 'حسن شماعی زاده'],
  [['siavash'], 'سیاوش'],
  [['arash'], 'آرش'],
  [['marjan'], 'مرجان'],
  [['shahin najafi'], 'شاهین نجفی'],
  [['hichkas'], 'هیچکس'],
  [['yas'], 'یاس'],
  [['mohammad esfahani'], 'محمد اصفهانی'],
  [['masoud saeedi'], 'مسعود سعیدی'],
  [['naser abdollahi'], 'ناصر عبداللهی'],
  [['kayhan kalhor', 'kalhor'], 'کیهان کلهر'],
  [['parvaz homay'], 'پرواز همای'],
];

const LATIN_TO_FA = new Map<string, string>();
const FA_TO_LATIN = new Map<string, string>();
for (const [latin, fa] of ARTISTS) {
  for (const l of latin) LATIN_TO_FA.set(l, fa);
  FA_TO_LATIN.set(normalizePersian(fa), latin[0]);
}

/** Popular names for Discover / the Persian archive shelf. */
export const TOP_PERSIAN_ARTISTS = ARTISTS.slice(0, 12).map(([latin, fa]) => ({ latin: latin[0], fa }));

/**
 * The query plus its other-script spelling when it names a known singer:
 * "googoosh do mahi" → ["googoosh do mahi", "گوگوش do mahi"].
 */
export function expandQuery(query: string): string[] {
  const q = query.trim();
  const out = [q];
  const lower = q.toLowerCase();
  // longest names first, so "siavash ghomayshi" wins over "siavash"
  const latinNames = [...LATIN_TO_FA.keys()].sort((a, b) => b.length - a.length);
  for (const name of latinNames) {
    const re = new RegExp(`(^|\\s)${name.replace(/\s+/g, '\\s+')}(?=\\s|$)`, 'i');
    if (re.test(lower)) {
      out.push(lower.replace(re, `$1${LATIN_TO_FA.get(name)}`).trim());
      break;
    }
  }
  const nq = normalizePersian(q);
  for (const [fa, latin] of FA_TO_LATIN) {
    if (nq.includes(fa)) {
      out.push(nq.replace(fa, latin).trim());
      break;
    }
  }
  return [...new Set(out)];
}

const titleCase = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/**
 * Finds a known Persian singer named at the start of an upload title, e.g.
 * "Googoosh-Man Amadeam" → "Googoosh", "گوگوش - بیقرار" → «گوگوش».
 */
export function detectKnownArtist(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const lower = text.toLowerCase().replace(/[_]+/g, ' ').trim();
  const latinNames = [...LATIN_TO_FA.keys()].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
  for (const name of latinNames) {
    if (lower.startsWith(name) && /^[\s\-–—_.,:|]|^$/.test(lower.slice(name.length, name.length + 1))) return titleCase(name);
  }
  const fa = normalizePersian(text).trim();
  for (const [name] of FA_TO_LATIN) {
    if (fa.startsWith(name) && /^[\s\-–—_.,:|،*]|^$/.test(fa.slice(name.length, name.length + 1))) {
      return ARTISTS.find(([, f]) => normalizePersian(f) === name)?.[1];
    }
  }
  return undefined;
}

/** True for Persian-language content:Persian script, or a known Persian singer's Latin name. */
export function isPersianContent(...fields: (string | undefined)[]) {
  const text = fields.filter(Boolean).join(' ');
  if (hasPersian(text)) return true;
  const lower = ` ${text.toLowerCase().replace(/[_\-–]+/g, ' ')} `;
  for (const name of LATIN_TO_FA.keys()) {
    if (name.length >= 4 && lower.includes(` ${name} `)) return true;
  }
  return false;
}
