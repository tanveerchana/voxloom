import { detectLanguage } from "./lang.js";
import { ssmlBreaksToCues } from "./ssml.js";
import type { NormalizeOptions, NormalizeResult } from "./types.js";

// ─── Turkish Number-to-Words ────────────────────────────────────────────────

const TR_ONES = ["", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"];
const TR_TENS = ["", "on", "yirmi", "otuz", "kırk", "elli", "altmış", "yetmiş", "seksen", "doksan"];
const TR_SCALES = ["", "bin", "milyon", "milyar", "trilyon"];
const TR_MONTHS = [
  "", "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];

function trUnderThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h === 1) parts.push("yüz");
  else if (h > 1) parts.push(`${TR_ONES[h]} yüz`);
  const t = Math.floor(rem / 10);
  const o = rem % 10;
  if (t > 0) parts.push(TR_TENS[t]!);
  if (o > 0) parts.push(TR_ONES[o]!);
  return parts.join(" ");
}

export function numberToTurkish(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (n === 0) return "sıfır";
  const neg = n < 0;
  const abs = Math.floor(Math.abs(n));
  if (abs === 0) return "sıfır";
  const groups: string[] = [];
  let rem = abs;
  let scaleIdx = 0;
  while (rem > 0 && scaleIdx < TR_SCALES.length) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const scale = TR_SCALES[scaleIdx]!;
      if (scaleIdx === 1 && chunk === 1) {
        groups.unshift("bin");
      } else {
        groups.unshift(scale ? `${trUnderThousand(chunk)} ${scale}` : trUnderThousand(chunk));
      }
    }
    rem = Math.floor(rem / 1000);
    scaleIdx += 1;
  }
  const text = groups.join(" ");
  return neg ? `eksi ${text}` : text;
}

function turkishOrdinal(n: number): string {
  const base = numberToTurkish(n);
  const lastWord = base.split(" ").pop() ?? base;
  const map: Record<string, string> = {
    sıfır: "sıfırıncı",
    bir: "birinci",
    iki: "ikinci",
    üç: "üçüncü",
    dört: "dördüncü",
    beş: "beşinci",
    altı: "altıncı",
    yedi: "yedinci",
    sekiz: "sekizinci",
    dokuz: "dokuzuncu",
    on: "onuncu",
    yirmi: "yirminci",
    otuz: "otuzuncu",
    kırk: "kırkıncı",
    elli: "ellinci",
    altmış: "altmışıncı",
    yetmiş: "yetmişinci",
    seksen: "sekseninci",
    doksan: "doksanıncı",
    yüz: "yüzüncü",
    bin: "bininci",
    milyon: "milyonuncu",
  };
  const replaced = map[lastWord];
  if (!replaced) return `${base} inci`;
  const parts = base.split(" ");
  parts[parts.length - 1] = replaced;
  return parts.join(" ");
}

// ─── English Number-to-Words ────────────────────────────────────────────────

const EN_ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion", "trillion"];
const EN_MONTHS = [
  "", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function enUnderThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) parts.push(`${EN_ONES[h]} hundred`);
  if (rem >= 20) {
    const t = Math.floor(rem / 10);
    const o = rem % 10;
    parts.push(o > 0 ? `${EN_TENS[t]}-${EN_ONES[o]}` : EN_TENS[t]!);
  } else if (rem > 0) {
    parts.push(EN_ONES[rem]!);
  }
  return parts.join(" ");
}

export function numberToEnglish(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (n === 0) return "zero";
  const neg = n < 0;
  const abs = Math.floor(Math.abs(n));
  if (abs === 0) return "zero";
  const groups: string[] = [];
  let rem = abs;
  let scaleIdx = 0;
  while (rem > 0 && scaleIdx < EN_SCALES.length) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const scale = EN_SCALES[scaleIdx]!;
      groups.unshift(scale ? `${enUnderThousand(chunk)} ${scale}` : enUnderThousand(chunk));
    }
    rem = Math.floor(rem / 1000);
    scaleIdx += 1;
  }
  const text = groups.join(" ");
  return neg ? `minus ${text}` : text;
}

function readDigits(digits: string, lang: string): string {
  const fn = lang === "tr" ? numberToTurkish : numberToEnglish;
  return digits.split("").map((d) => fn(Number(d))).join(" ");
}

function speakInteger(n: number, lang: string): string {
  if (lang === "tr") return numberToTurkish(n);
  return numberToEnglish(n);
}

// ─── Abbreviations ──────────────────────────────────────────────────────────

const ABBREVIATIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  tr: {
    "Dr.": "Doktor",
    "Prof.": "Profesör",
    "Doç.": "Doçent",
    "Av.": "Avukat",
    "vb.": "ve benzeri",
    "vd.": "ve diğerleri",
    "vs.": "vesaire",
    "ör.": "örneğin",
    "bkz.": "bakınız",
    "yy.": "yüzyıl",
    "sa.": "saat",
    "dk.": "dakika",
    "sn.": "saniye",
    "TL": "Türk lirası",
  },
  en: {
    "Dr.": "Doctor",
    "Mr.": "Mister",
    "Mrs.": "Missus",
    "Ms.": "Miz",
    "Prof.": "Professor",
    "St.": "Saint",
    "e.g.": "for example",
    "i.e.": "that is",
    "etc.": "et cetera",
    "vs.": "versus",
    "approx.": "approximately",
    "API": "A P I",
    "CLI": "C L I",
    "TTS": "T T S",
    "GPU": "G P U",
    "CPU": "C P U",
  },
  de: {
    "z.B.": "zum Beispiel",
    "usw.": "und so weiter",
    "Dr.": "Doktor",
    "ca.": "circa",
  },
  fr: {
    "M.": "Monsieur",
    "Mme": "Madame",
    "Dr.": "Docteur",
    "etc.": "et cetera",
  },
  es: {
    "Dr.": "Doctor",
    "Dra.": "Doctora",
    "Sr.": "Señor",
    "Sra.": "Señora",
    "etc.": "etcétera",
  },
};

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Normalize raw text (Markdown, URLs, numbers, currencies, times, dates,
 * semantic versions, abbreviations) into natural spoken phrasing while
 * preserving explicit inline prosody markers like `[pause 400ms]` and `[breath]`.
 */
export function normalizeForSpeech(
  input: string,
  options: NormalizeOptions = {},
): NormalizeResult {
  const detected = !options.lang || options.lang === "auto"
    ? detectLanguage(input).lang
    : options.lang.toLowerCase().split("-")[0]!;

  const stripMarkdown = options.stripMarkdown ?? true;
  const expandNumbers = options.expandNumbers ?? true;
  const expandAbbreviations = options.expandAbbreviations ?? true;
  const cleanUrls = options.cleanUrls ?? true;

  const transformations: string[] = [];
  let text = input.replace(/\r\n/g, "\n");

  // Translate before HTML stripping and protect durations from number expansion.
  const withBreakCues = ssmlBreaksToCues(text);
  if (withBreakCues !== text) transformations.push("ssml-breaks");
  text = withBreakCues;

  // Protect explicit inline cues [pause 400ms] / [breath] using PUA sentinels
  // so Markdown stripping (__, **, *) and number expansion never alter them.
  const cues: string[] = [];
  text = text.replace(/\[(pause(?:\s+\d+(?:\.\d+)?\s*m?s)?|breath)\]/gi, (m) => {
    const token = `\uE000VOXLOOM_CUE_${cues.length}\uE001`;
    cues.push(m.toLowerCase());
    return token;
  });

  if (stripMarkdown) {
    const before = text;
    // Fenced code blocks -> brief spoken note or stripped
    text = text.replace(/```[\s\S]*?```/g, () => (detected === "tr" ? " " : " "));
    // Markdown images ![alt](url) -> alt text
    text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1");
    // Markdown links [label](url) -> label
    text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    // Headings & blockquote prefixes
    text = text.replace(/^\s{0,3}#{1,6}\s+/gm, "");
    text = text.replace(/^\s*>\s?/gm, "");
    // List bullets
    text = text.replace(/^\s*[-*+]\s+/gm, "");
    // Inline formatting (**bold**, *italic*, `code`, ~~strike~~)
    text = text.replace(/`([^`]+)`/g, "$1");
    text = text.replace(/(\*\*|__|~~)(.*?)\1/g, "$2");
    text = text.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, "$1");
    // HTML tags
    text = text.replace(/<\/?[a-z][^>]*>/gi, " ");
    if (text !== before) transformations.push("strip-markdown");
  }

  if (cleanUrls) {
    const before = text;
    text = text.replace(/https?:\/\/(?:www\.)?([^\s/]+)([^\s]*)/gi, (_m, host: string, rest: string) => {
      const cleanHost = host.replace(/\./g, detected === "tr" ? " nokta " : " dot ");
      const trimmedPath = rest.replace(/\/+$/, "").replace(/[.,!?;:]+$/, "");
      if (!trimmedPath || trimmedPath.length > 28) return cleanHost;
      const segs = trimmedPath.split("/").filter(Boolean).slice(0, 2);
      const sep = detected === "tr" ? " taksim " : " slash ";
      return segs.length > 0 ? `${cleanHost}${sep}${segs.join(sep)}` : cleanHost;
    });
    if (text !== before) transformations.push("clean-urls");
  }

  if (expandNumbers && (detected === "tr" || detected === "en")) {
    const before = text;

    // Semantic versions: v2.4.1
    text = text.replace(/\bv(\d+)\.(\d+)(?:\.(\d+))?\b/gi, (_m, a: string, b: string, c?: string) => {
      const word = detected === "tr" ? "sürüm" : "version";
      const dot = detected === "tr" ? "nokta" : "point";
      const nums = [a, b, ...(c ? [c] : [])].map((x) => speakInteger(Number(x), detected));
      return `${word} ${nums.join(` ${dot} `)}`;
    });

    // Dates: DD.MM.YYYY (Turkish & European) or YYYY-MM-DD (ISO)
    text = text.replace(/\b(\d{1,2})\.(\d{2})\.(\d{4})\b/g, (m, d: string, mo: string, y: string) => {
      const monthIdx = Number(mo);
      const day = Number(d);
      if (monthIdx < 1 || monthIdx > 12 || day < 1 || day > 31) return m;
      const months = detected === "tr" ? TR_MONTHS : EN_MONTHS;
      return `${speakInteger(day, detected)} ${months[monthIdx]} ${speakInteger(Number(y), detected)}`;
    });
    text = text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y: string, mo: string, d: string) => {
      const monthIdx = Number(mo);
      const day = Number(d);
      if (monthIdx < 1 || monthIdx > 12 || day < 1 || day > 31) return m;
      const months = detected === "tr" ? TR_MONTHS : EN_MONTHS;
      return `${speakInteger(day, detected)} ${months[monthIdx]} ${speakInteger(Number(y), detected)}`;
    });

    // Times: 19:30 or 09:05
    text = text.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_m, hStr: string, mStr: string) => {
      const h = Number(hStr);
      const min = Number(mStr);
      if (detected === "tr") {
        if (min === 0) return `${numberToTurkish(h)} sıfır sıfır`;
        return `${numberToTurkish(h)} ${min < 10 ? `sıfır ${numberToTurkish(min)}` : numberToTurkish(min)}`;
      }
      const period = h >= 12 ? "PM" : "AM";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      if (min === 0) return `${numberToEnglish(h12)} ${period}`;
      return `${numberToEnglish(h12)} ${min < 10 ? `oh ${numberToEnglish(min)}` : numberToEnglish(min)} ${period}`;
    });

    // Currencies
    if (detected === "tr") {
      // ₺1.250,50 or 1.250,50 TL
      text = text.replace(/₺\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/g, (_m, whole: string, frac?: string) => {
        const w = Number(whole.replace(/\./g, ""));
        const base = `${numberToTurkish(w)} lira`;
        if (frac && Number(frac) > 0) {
          const f = Number(frac.padEnd(2, "0"));
          return `${base} ${numberToTurkish(f)} kuruş`;
        }
        return base;
      });
      // $120 or €45 in Turkish text
      text = text.replace(/\$\s*(\d{1,3}(?:[.,]\d{3})*|\d+)/g, (_m, w: string) =>
        `${numberToTurkish(Number(w.replace(/[.,]/g, "")))} dolar`,
      );
      text = text.replace(/€\s*(\d{1,3}(?:[.,]\d{3})*|\d+)/g, (_m, w: string) =>
        `${numberToTurkish(Number(w.replace(/[.,]/g, "")))} avro`,
      );
      // Turkish percentage: %85 or %12,5
      text = text.replace(/%\s*(\d+)(?:,(\d+))?/g, (_m, w: string, frac?: string) =>
        frac ? `yüzde ${numberToTurkish(Number(w))} virgül ${readDigits(frac, "tr")}` : `yüzde ${numberToTurkish(Number(w))}`,
      );
      // Trailing percentage: 85%
      text = text.replace(/\b(\d+)%/g, (_m, w: string) => `yüzde ${numberToTurkish(Number(w))}`);
      // Turkish thousands + decimal: 1.250,75
      text = text.replace(/\b(\d{1,3}(?:\.\d{3})+)(?:,(\d+))?\b/g, (_m, whole: string, frac?: string) => {
        const w = numberToTurkish(Number(whole.replace(/\./g, "")));
        return frac ? `${w} virgül ${readDigits(frac, "tr")}` : w;
      });
      // Turkish ordinals (only when followed by lowercase word, e.g. "3. kat")
      text = text.replace(/\b(\d{1,2})\.(?=\s+[a-zçğıöşü])/g, (_m, n: string) => turkishOrdinal(Number(n)));
      // Plain decimals: 3,5 or 3.5
      text = text.replace(/\b(\d+)[,.](\d+)\b/g, (_m, w: string, frac: string) =>
        `${numberToTurkish(Number(w))} virgül ${readDigits(frac, "tr")}`,
      );
      // Standalone integers up to 12 digits
      text = text.replace(/(?<![\p{L}_])\b(\d{1,12})\b(?![\p{L}_])/gu, (_m, n: string) =>
        numberToTurkish(Number(n)),
      );
    } else {
      // English currencies: $1,250.50 / €50 / £20
      const currencyMap: Record<string, [string, string]> = {
        "$": ["dollars", "cents"],
        "€": ["euros", "cents"],
        "£": ["pounds", "pence"],
        "₺": ["Turkish lira", "kurus"],
      };
      text = text.replace(/([$€£₺])\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?/g, (_m, sym: string, whole: string, frac?: string) => {
        const [unit, sub] = currencyMap[sym] ?? ["dollars", "cents"];
        const w = Number(whole.replace(/,/g, ""));
        const unitLabel = w === 1 ? unit.replace(/s$/, "") : unit;
        const base = `${numberToEnglish(w)} ${unitLabel}`;
        if (frac && Number(frac) > 0) {
          const f = Number(frac.padEnd(2, "0"));
          return `${base} and ${numberToEnglish(f)} ${sub}`;
        }
        return base;
      });
      // Percentages: 85% or 12.5%
      text = text.replace(/\b(\d+)(?:\.(\d+))?%/g, (_m, w: string, frac?: string) =>
        frac
          ? `${numberToEnglish(Number(w))} point ${readDigits(frac, "en")} percent`
          : `${numberToEnglish(Number(w))} percent`,
      );
      // Thousands with commas: 1,250,000
      text = text.replace(/\b(\d{1,3}(?:,\d{3})+)(?:\.(\d+))?\b/g, (_m, whole: string, frac?: string) => {
        const w = numberToEnglish(Number(whole.replace(/,/g, "")));
        return frac ? `${w} point ${readDigits(frac, "en")}` : w;
      });
      // Decimals: 3.14
      text = text.replace(/\b(\d+)\.(\d+)\b/g, (_m, w: string, frac: string) =>
        `${numberToEnglish(Number(w))} point ${readDigits(frac, "en")}`,
      );
      // Standalone integers up to 12 digits
      text = text.replace(/(?<![\p{L}_])\b(\d{1,12})\b(?![\p{L}_])/gu, (_m, n: string) =>
        numberToEnglish(Number(n)),
      );
    }

    if (text !== before) transformations.push(`expand-numbers-${detected}`);
  }

  if (expandAbbreviations) {
    const dict = ABBREVIATIONS[detected];
    if (dict) {
      const before = text;
      for (const [abbr, expanded] of Object.entries(dict)) {
        const pattern = abbr.endsWith(".")
          ? new RegExp(`(?<!\\p{L})${escapeRegex(abbr)}(?=\\s|$)`, "gu")
          : new RegExp(`(?<!\\p{L})${escapeRegex(abbr)}(?!\\p{L})`, "gu");
        text = text.replace(pattern, expanded);
      }
      if (text !== before) transformations.push(`expand-abbrev-${detected}`);
    }
  }

  // Restore protected prosody cues
  cues.forEach((cue, i) => {
    text = text.replace(`\uE000VOXLOOM_CUE_${i}\uE001`, ` ${cue} `);
  });

  // Normalize typographic punctuation & whitespace while keeping paragraph breaks
  text = text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ ?\n ?/g, "\n")
    .trim();

  return {
    original: input,
    normalized: text,
    lang: detected,
    transformations,
  };
}

/** Alias for {@link normalizeForSpeech}. */
export const normalizeSpeechText = normalizeForSpeech;
