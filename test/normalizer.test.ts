import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectLanguage } from "../src/lang.js";
import { normalizeForSpeech, numberToEnglish, numberToTurkish } from "../src/normalizer.js";

describe("detectLanguage", () => {
  it("detects Turkish via diacritics and stopwords", () => {
    const res = detectLanguage("Merhaba! Bugün saat 14:30 için yeni ses modeli hazırlandı.");
    assert.equal(res.lang, "tr");
    assert.ok(res.confidence >= 0.7);
  });

  it("detects English prose cleanly", () => {
    const res = detectLanguage("Hello, this is a natural human speech synthesis benchmark.");
    assert.equal(res.lang, "en");
  });

  it("detects non-Latin scripts accurately", () => {
    assert.equal(detectLanguage("こんにちは世界").lang, "ja");
    assert.equal(detectLanguage("안녕하세요 반갑습니다").lang, "ko");
    assert.equal(detectLanguage("你好世界，语音合成").lang, "zh");
    assert.equal(detectLanguage("नमस्ते दुनिया").lang, "hi");
    assert.equal(detectLanguage("مرحبا بالعالم").lang, "ar");
    assert.equal(detectLanguage("سلام دنیا پژوهش").lang, "fa");
    assert.equal(detectLanguage("Привет мир").lang, "ru");
    assert.equal(detectLanguage("Привіт світе їжак").lang, "uk");
    assert.equal(detectLanguage("Γεια σου κόσμε").lang, "el");
    assert.equal(detectLanguage("สวัสดีชาวโลก").lang, "th");
  });

  it("detects European Latin-script languages", () => {
    assert.equal(detectLanguage("¡Hola! ¿Cómo estás hoy? Muchas gracias.").lang, "es");
    assert.equal(detectLanguage("Bonjour, merci beaucoup pour votre aide.").lang, "fr");
    assert.equal(detectLanguage("Hallo, für diese Straße brauchen wir Zeit.").lang, "de");
    assert.equal(detectLanguage("Olá, não sei também quando você vem.").lang, "pt");
    assert.equal(detectLanguage("Cześć, dziękuję bardzo za pomoc.").lang, "pl");
  });
});

describe("number-to-words", () => {
  it("converts Turkish cardinals accurately including 1000 without 'bir bin'", () => {
    assert.equal(numberToTurkish(0), "sıfır");
    assert.equal(numberToTurkish(100), "yüz");
    assert.equal(numberToTurkish(1000), "bin");
    assert.equal(numberToTurkish(1250), "bin iki yüz elli");
    assert.equal(numberToTurkish(2026), "iki bin yirmi altı");
    assert.equal(numberToTurkish(-42), "eksi kırk iki");
  });

  it("converts English cardinals accurately", () => {
    assert.equal(numberToEnglish(0), "zero");
    assert.equal(numberToEnglish(42), "forty-two");
    assert.equal(numberToEnglish(1250), "one thousand two hundred fifty");
    assert.equal(numberToEnglish(-7), "minus seven");
  });
});

describe("normalizeForSpeech", () => {
  it("expands Turkish currencies, times, percentages, dates, ordinals, and abbreviations", () => {
    const input =
      "Dr. Ahmet 15.03.2026 saat 14:30 tarihinde 3. katta ₺1.250,50 ve %85 indirimle v2.4.1 sürümünü tanıttı.";
    const res = normalizeForSpeech(input, { lang: "tr" });
    assert.equal(res.lang, "tr");
    assert.match(res.normalized, /Doktor Ahmet/);
    assert.match(res.normalized, /on beş Mart iki bin yirmi altı/);
    assert.match(res.normalized, /on dört otuz/);
    assert.match(res.normalized, /üçüncü katta/);
    assert.match(res.normalized, /bin iki yüz elli lira elli kuruş/);
    assert.match(res.normalized, /yüzde seksen beş/);
    assert.match(res.normalized, /sürüm iki nokta dört nokta bir/);
  });

  it("expands English currencies, times, percentages, versions, and strips Markdown + URLs", () => {
    const input =
      "## Release **v1.2.0**\nDr. Maya saved $1,250.50 (92.5%) at 19:05 via [VoxLoom](https://voxloom.dev/docs). [pause 400ms] Visit https://github.com/musbabaff/voxloom!";
    const res = normalizeForSpeech(input, { lang: "en" });
    assert.equal(res.lang, "en");
    assert.match(res.normalized, /version one point two point zero/);
    assert.match(res.normalized, /Doctor Maya/);
    assert.match(res.normalized, /one thousand two hundred fifty dollars and fifty cents/);
    assert.match(res.normalized, /ninety-two point five percent/);
    assert.match(res.normalized, /seven oh five PM/);
    assert.match(res.normalized, /\[pause 400ms\]/);
    assert.match(res.normalized, /github dot com/);
    assert.ok(!res.normalized.includes("**"));
    assert.ok(!res.normalized.includes("##"));
  });

  it("preserves [breath] and [pause] cues cleanly", () => {
    const res = normalizeForSpeech("Merhaba [breath] dünya [pause 500ms] nasılsın?", { lang: "tr" });
    assert.match(res.normalized, /\[breath\]/);
    assert.match(res.normalized, /\[pause 500ms\]/);
  });

  it("preserves timed SSML breaks before stripping tags and expanding numbers", () => {
    const input = '<speak>Hello<break time="350ms"/><emphasis>world</emphasis><break time=\'0.5s\' />again.</speak>';
    const res = normalizeForSpeech(input, { lang: "en" });
    assert.equal(res.original, input);
    assert.equal(res.normalized, "Hello [pause 350ms] world [pause 0.5s] again.");
    assert.ok(res.transformations.includes("ssml-breaks"));
  });

  it("keeps SSML durations intact when Markdown stripping is disabled", () => {
    const res = normalizeForSpeech('Hello<break\n time = ".5s" />world [pause 250ms]', {
      lang: "en", stripMarkdown: false,
    });
    assert.equal(res.normalized, "Hello [pause 0.5s] world [pause 250ms]");
  });

  it("does not turn unsupported or malformed break tags into pause cues", () => {
    for (const tag of [
      '<break strength="weak"/>',
      '<break time="-1s"/>',
      '<break time="NaNs"/>',
      '<break time="1minute"/>',
      '<break time="350ms\'/>',
    ]) {
      const res = normalizeForSpeech(`Hello${tag}world`, { lang: "en" });
      assert.equal(res.normalized, "Hello world");
      assert.ok(!res.transformations.includes("ssml-breaks"));
    }
  });
});
