import type { SpeechChunk } from "./types.js";
import { ssmlBreaksToCues } from "./ssml.js";

export interface ChunkerOptions {
  /** Soft upper limit of characters per synthesized chunk. Default: 240. */
  readonly maxChars?: number;
  /** Default pause after sentence-ending punctuation (ms). Default: 300. */
  readonly sentencePauseMs?: number;
  /** Default pause after paragraph breaks (ms). Default: 540. */
  readonly paragraphPauseMs?: number;
  /** Default pause after clause splits like commas or semicolons (ms). Default: 145. */
  readonly clausePauseMs?: number;
}

const ABBREVIATIONS = new Set([
  "dr", "mr", "mrs", "ms", "prof", "sr", "jr", "st", "vs", "etc", "inc", "ltd",
  "co", "no", "fig", "vol", "approx", "min", "max", "av", "doç", "yrd", "uzm",
  "vb", "bkz", "ör", "örn", "mah", "cad", "sok", "apt", "tel", "sn",
]);

const INLINE_CUE_RE = /(\[pause(?:\s+(\d+(?:\.\d+)?)(ms|s))?\]|\[breath\])/gi;

function isAbbreviationAt(text: string, dotIndex: number): boolean {
  let start = dotIndex - 1;
  while (start >= 0 && /\p{L}/u.test(text[start] ?? "")) start--;
  const token = text.slice(start + 1, dotIndex).toLocaleLowerCase("tr-TR");
  if (!token) return false;
  if (token.length === 1 && start >= 0 && text[start] === ".") return true;
  return ABBREVIATIONS.has(token);
}

function pauseForTerminal(ch: string, isEllipsis: boolean, defaults: Required<ChunkerOptions>): number {
  if (isEllipsis) return Math.round(defaults.sentencePauseMs * 1.45);
  if (ch === "?" || ch === "!" || ch === "？" || ch === "！") {
    return Math.round(defaults.sentencePauseMs * 1.15);
  }
  if (ch === ";" || ch === ":" || ch === "—") {
    return Math.round(defaults.clausePauseMs * 1.4);
  }
  if (ch === "," || ch === "、") {
    return defaults.clausePauseMs;
  }
  return defaults.sentencePauseMs;
}

function splitParagraphIntoSentences(paragraph: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let i = 0;

  while (i < paragraph.length) {
    const ch = paragraph[i] ?? "";
    const isTerminal = ch === "." || ch === "?" || ch === "!" || ch === "…" || ch === "。" || ch === "！" || ch === "？";

    if (isTerminal) {
      // Decimal number check (e.g. 3.14)
      const prev = paragraph[i - 1] ?? "";
      const next = paragraph[i + 1] ?? "";
      if (ch === "." && /\d/.test(prev) && /\d/.test(next)) {
        i++;
        continue;
      }

      // Ellipsis (...)
      let end = i;
      if (ch === "." && paragraph.slice(i, i + 3) === "...") {
        end = i + 2;
      } else if (ch === "." && isAbbreviationAt(paragraph, i)) {
        i++;
        continue;
      }

      // Include trailing quotes or closing parens
      while (end + 1 < paragraph.length && /["'”’)\]]/.test(paragraph[end + 1] ?? "")) {
        end++;
      }

      const after = paragraph[end + 1] ?? "";
      const isCjkTerminal = ch === "。" || ch === "！" || ch === "？";
      if (!after || /\s/.test(after) || isCjkTerminal) {
        const piece = paragraph.slice(start, end + 1).trim();
        if (piece) sentences.push(piece);
        start = end + 1;
        while (start < paragraph.length && /\s/.test(paragraph[start] ?? "")) start++;
        i = start;
        continue;
      }
    }
    i++;
  }

  const tail = paragraph.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

function splitLongSentence(sentence: string, maxChars: number): Array<{ text: string; splitChar: string }> {
  if (sentence.length <= maxChars) {
    return [{ text: sentence, splitChar: "" }];
  }

  const parts: Array<{ text: string; splitChar: string }> = [];
  let remaining = sentence.trim();

  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars + 1);
    let cut = -1;
    let splitChar = ",";

    // Prefer strong clause punctuation near the back half of the window
    const minCut = Math.floor(maxChars * 0.45);
    for (const marker of ["; ", ": ", " — ", " – ", ", ", "、"]) {
      const idx = window.lastIndexOf(marker);
      if (idx >= minCut && idx > cut) {
        cut = idx + marker.trimEnd().length;
        splitChar = marker.trim()[0] ?? ",";
      }
    }

    // Fallback to clean word boundary
    if (cut < minCut) {
      const spaceIdx = window.lastIndexOf(" ");
      cut = spaceIdx >= minCut ? spaceIdx : maxChars;
      splitChar = "";
    }

    const head = remaining.slice(0, cut).trim();
    if (head) parts.push({ text: head, splitChar });
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) parts.push({ text: remaining, splitChar: "" });
  return parts;
}

/**
 * Splits normalized text into prosody-aware speech chunks with natural pause
 * durations, timed SSML breaks, and inline [pause]/[breath] cue support.
 */
export function chunkSpeechText(text: string, options: ChunkerOptions = {}): SpeechChunk[] {
  const cfg: Required<ChunkerOptions> = {
    maxChars: Math.max(40, options.maxChars ?? 240),
    sentencePauseMs: options.sentencePauseMs ?? 300,
    paragraphPauseMs: options.paragraphPauseMs ?? 540,
    clausePauseMs: options.clausePauseMs ?? 145,
  };

  const trimmed = ssmlBreaksToCues(text).trim();
  if (!trimmed) return [];

  const chunks: SpeechChunk[] = [];
  const paragraphs = trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx] ?? "";
    const isLastParagraph = pIdx === paragraphs.length - 1;

    // Split paragraph around explicit [pause ...] and [breath] cues
    let cursor = 0;
    const segments: Array<{ kind: "text" | "pause" | "breath"; value: string; pauseMs?: number }> = [];
    INLINE_CUE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = INLINE_CUE_RE.exec(para)) !== null) {
      if (match.index > cursor) {
        const before = para.slice(cursor, match.index).trim();
        if (before) segments.push({ kind: "text", value: before });
      }
      const raw = (match[1] ?? "").toLowerCase();
      if (raw === "[breath]") {
        segments.push({ kind: "breath", value: "[breath]", pauseMs: 260 });
      } else {
        const num = match[2] ? Number.parseFloat(match[2]) : 450;
        const unit = (match[3] ?? "ms").toLowerCase();
        const ms = unit === "s" ? Math.round(num * 1000) : Math.round(num);
        segments.push({ kind: "pause", value: raw, pauseMs: Math.min(5000, Math.max(40, ms)) });
      }
      cursor = match.index + (match[0]?.length ?? 0);
    }

    if (cursor < para.length) {
      const rest = para.slice(cursor).trim();
      if (rest) segments.push({ kind: "text", value: rest });
    }

    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      if (!seg) continue;

      if (seg.kind === "pause" || seg.kind === "breath") {
        chunks.push({
          index: chunks.length,
          text: "",
          pauseAfterMs: seg.pauseMs ?? 300,
          isParagraphEnd: false,
          kind: seg.kind,
        });
        continue;
      }

      const sentences = splitParagraphIntoSentences(seg.value);
      for (let sentIdx = 0; sentIdx < sentences.length; sentIdx++) {
        const sentence = sentences[sentIdx] ?? "";
        const isLastInSeg = sentIdx === sentences.length - 1 && sIdx === segments.length - 1;
        const clauses = splitLongSentence(sentence, cfg.maxChars);

        for (let cIdx = 0; cIdx < clauses.length; cIdx++) {
          const clause = clauses[cIdx];
          if (!clause) continue;
          const isFinalClause = cIdx === clauses.length - 1;
          const isParagraphEnd = isLastInSeg && isFinalClause && !isLastParagraph;

          let pauseAfterMs: number;
          if (!isFinalClause) {
            pauseAfterMs = clause.splitChar
              ? pauseForTerminal(clause.splitChar, false, cfg)
              : Math.round(cfg.clausePauseMs * 0.75);
          } else if (isParagraphEnd) {
            pauseAfterMs = cfg.paragraphPauseMs;
          } else if (isLastParagraph && isLastInSeg) {
            pauseAfterMs = 120;
          } else {
            const isEllipsis = clause.text.endsWith("...") || clause.text.endsWith("…");
            const lastCh = clause.text.slice(-1);
            pauseAfterMs = pauseForTerminal(lastCh, isEllipsis, cfg);
          }

          chunks.push({
            index: chunks.length,
            text: clause.text,
            pauseAfterMs,
            isParagraphEnd,
            kind: "speech",
          });
        }
      }
    }
  }

  return chunks;
}

export interface StreamingChunker {
  /** Feed incremental tokens (e.g. from an LLM stream) and receive any completed chunks. */
  push(token: string): SpeechChunk[];
  /** Flush any buffered trailing speech at end of stream. */
  flush(): SpeechChunk[];
}

/**
 * Stateful incremental chunker for low-latency LLM-to-speech streaming.
 * Emits chunks as soon as a complete sentence or safe clause boundary arrives.
 */
export function createStreamingChunker(options: ChunkerOptions = {}): StreamingChunker {
  let buffer = "";
  let emittedCount = 0;
  const maxChars = Math.max(60, options.maxChars ?? 220);

  function reindex(list: SpeechChunk[]): SpeechChunk[] {
    return list.map((chunk) => ({ ...chunk, index: emittedCount++ }));
  }

  return {
    push(token: string): SpeechChunk[] {
      buffer += token;
      // Look for paragraph break or sentence terminal followed by whitespace
      const boundaryMatch = buffer.match(/^([\s\S]*?(?:[.!?…]|。|！|？)["'”’)\]]?(?:\s+|$))([\s\S]*)$/);
      if (boundaryMatch && boundaryMatch[1]) {
        const candidate = boundaryMatch[1].trim();
        const rest = boundaryMatch[2] ?? "";
        // Guard against splitting right after an abbreviation when rest is empty
        const lastDot = candidate.lastIndexOf(".");
        const looksLikeAbbrev =
          lastDot === candidate.length - 1 && isAbbreviationAt(candidate, lastDot);
        if (!looksLikeAbbrev && candidate.length >= 8 && (rest.length > 0 || /\s$/.test(boundaryMatch[1]))) {
          buffer = rest;
          return reindex(chunkSpeechText(candidate, options));
        }
      }

      // If buffer gets long without a sentence stop, break at a clean clause comma
      if (buffer.length >= maxChars) {
        const cut = Math.max(buffer.lastIndexOf(", ", maxChars), buffer.lastIndexOf("; ", maxChars));
        if (cut >= Math.floor(maxChars * 0.4)) {
          const head = buffer.slice(0, cut + 1).trim();
          buffer = buffer.slice(cut + 1).trimStart();
          return reindex(chunkSpeechText(head, options));
        }
      }

      return [];
    },

    flush(): SpeechChunk[] {
      const rest = buffer.trim();
      buffer = "";
      if (!rest) return [];
      return reindex(chunkSpeechText(rest, options));
    },
  };
}
