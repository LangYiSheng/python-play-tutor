import { formatRate } from "../types";
import { rateBandColor, rateBandIndex, type RateBand } from "../shared/rate-badge";
import type { MistakeKnowledgePoint, StarFocus } from "./types";

export const MIN_SAMPLE = 5;

export interface StarFocusOption {
  value: StarFocus;
  label: string;
  sizeLabel: string;
  colorLabel: string;
}

export const STAR_FOCUS_OPTIONS: readonly StarFocusOption[] = [
  {
    value: "unresolved",
    label: "仍未掌握人数",
    sizeLabel: "区块面积 = 仍未掌握人数",
    colorLabel: "颜色 = 最终掌握率",
  },
  {
    value: "first_wrong",
    label: "首次出错人数",
    sizeLabel: "区块面积 = 首次出错人数",
    colorLabel: "颜色 = 首次通过率",
  },
  {
    value: "first_pass",
    label: "首次通过率最低",
    sizeLabel: "区块面积 = 作答人数",
    colorLabel: "颜色 = 首次通过率",
  },
  {
    value: "correction",
    label: "订正率最低",
    sizeLabel: "区块面积 = 可订正首错人次",
    colorLabel: "颜色 = 错后订正率",
  },
];

export interface EncodedStarPoint {
  point: MistakeKnowledgePoint;
  size: number;
  colorRate: number | null;
  colorBand: RateBand;
  color: string;
  ringRate: number | null;
  ringLabel: string;
  primaryMetricText: string;
  primaryDetailText: string;
  secondaryMetaText: string;
  severity: number[];
  isLowSample: boolean;
  isDim: boolean;
  isHalo: boolean;
  isRetired: boolean;
}

function joinMeta(...parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}

export function pointUnresolved(kp: MistakeKnowledgePoint): number {
  return kp.unresolved_learners ?? kp.wrong_learners;
}

export function pointFirstWrong(kp: MistakeKnowledgePoint): number {
  return kp.first_wrong_learners ?? kp.wrong_learners;
}

export function pointLowSample(kp: MistakeKnowledgePoint): boolean {
  if (kp.low_sample !== undefined) return kp.low_sample;
  return (kp.rates?.pairs ?? kp.learners) < MIN_SAMPLE;
}

export function encodeStarPoint(
  kp: MistakeKnowledgePoint,
  focus: StarFocus,
): EncodedStarPoint {
  const unresolved = pointUnresolved(kp);
  const firstWrong = pointFirstWrong(kp);
  const lowSample = pointLowSample(kp);
  const firstPass = kp.rates ? kp.rates.first_pass_rate : null;
  const finalMastery = kp.rates ? kp.rates.final_mastery_rate : null;
  const correction = kp.rates ? kp.rates.correction_rate : null;
  const correctable = kp.rates?.correctable_first_wrong_pairs ?? 0;
  const rawQuestionCount = kp.question_count ?? kp.top_questions?.length;
  const questionPart =
    typeof rawQuestionCount === "number" && rawQuestionCount > 0
      ? `${rawQuestionCount} 题`
      : null;

  let size: number;
  let colorRate: number | null;
  let ringRate: number | null;
  let ringLabel: string;
  let primaryMetricText: string;
  let primaryDetailText: string;
  let secondaryMetaText: string;
  let severity: number[];

  if (focus === "first_wrong") {
    size = firstWrong;
    colorRate = firstPass;
    ringRate = correction;
    ringLabel = "错后订正率";
    primaryMetricText = `${firstWrong} 人`;
    primaryDetailText = `首错 ${firstWrong}/${kp.learners} 人`;
    secondaryMetaText = lowSample
      ? joinMeta("小样本", questionPart)
      : joinMeta(`首通 ${formatRate(firstPass)}`, questionPart);
    severity = [-firstWrong, -unresolved];
  } else if (focus === "first_pass") {
    size = kp.learners;
    colorRate = firstPass;
    ringRate = correction;
    ringLabel = "错后订正率";
    primaryMetricText = formatRate(firstPass);
    primaryDetailText = `首通 ${formatRate(firstPass)}`;
    secondaryMetaText = joinMeta(`${kp.learners} 人作答`, questionPart);
    severity = [lowSample ? 1 : 0, firstPass === null ? 999 : firstPass, -kp.learners];
  } else if (focus === "correction") {
    size = correctable;
    colorRate = correction;
    ringRate = firstPass;
    ringLabel = "首次通过率";
    primaryMetricText = formatRate(correction);
    primaryDetailText = `订正 ${formatRate(correction)}`;
    secondaryMetaText = joinMeta(`可订正 ${correctable} 人次`, questionPart);
    severity = [
      correction === null ? 1 : 0,
      lowSample ? 1 : 0,
      correction === null ? 999 : correction,
      -correctable,
    ];
  } else {
    size = unresolved;
    colorRate = finalMastery;
    ringRate = correction;
    ringLabel = "错后订正率";
    primaryMetricText = `${unresolved} 人`;
    primaryDetailText = `未掌握 ${unresolved}/${kp.learners} 人`;
    secondaryMetaText = lowSample
      ? joinMeta("小样本", questionPart)
      : joinMeta(`首通 ${formatRate(firstPass)}`, questionPart);
    severity = [-unresolved, -firstWrong];
  }

  return {
    point: kp,
    size,
    colorRate,
    colorBand: rateBandIndex(colorRate),
    color: rateBandColor(colorRate),
    ringRate,
    ringLabel,
    primaryMetricText,
    primaryDetailText,
    secondaryMetaText,
    severity,
    isLowSample: lowSample,
    isDim: unresolved === 0,
    isHalo: unresolved > 0 && unresolved >= Math.max(3, 0.2 * kp.learners),
    isRetired: Boolean(kp.retired),
  };
}

export function compareSeverity(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;
const EXTRA_WIDE_ASCII_RE = /^[WM@%—–…]$/;
const WIDE_ASCII_RE = /^[A-Zmw#&+=~]$/;
const NARROW_ASCII_RE = /^[ilI1tfjr.,:;!'"()[\]| ]$/;

export function estimateCharWidthPx(
  char: string,
  fontSize = 12,
  fontWeight = 400,
): number {
  const weightBoost = fontWeight >= 600 ? 1.06 : fontWeight >= 500 ? 1.03 : 1;
  if (CJK_RE.test(char)) return fontSize * (fontWeight >= 600 ? 1.02 : 1);
  if (EXTRA_WIDE_ASCII_RE.test(char)) return 0.96 * fontSize * weightBoost;
  if (WIDE_ASCII_RE.test(char)) return 0.74 * fontSize * weightBoost;
  if (NARROW_ASCII_RE.test(char)) return 0.36 * fontSize * weightBoost;
  return 0.58 * fontSize * weightBoost;
}

export function estimateTextWidthPx(
  text: string,
  fontSize = 12,
  fontWeight = 400,
): number {
  let total = 0;
  for (const ch of text) {
    total += estimateCharWidthPx(ch, fontSize, fontWeight);
  }
  return total;
}

export function truncateLabelToWidth(
  text: string,
  maxWidthPx: number,
  fontSize = 12,
  fontWeight = 400,
): string {
  if (maxWidthPx <= 0 || !text) return "";
  if (estimateTextWidthPx(text, fontSize, fontWeight) <= maxWidthPx) return text;
  const ellipsis = "…";
  const ellipsisW = estimateCharWidthPx(ellipsis, fontSize, fontWeight);
  if (ellipsisW >= maxWidthPx) return ellipsis;
  let width = 0;
  let out = "";
  for (const ch of text) {
    const cw = estimateCharWidthPx(ch, fontSize, fontWeight);
    if (width + cw + ellipsisW > maxWidthPx) break;
    width += cw;
    out += ch;
  }
  return out ? `${out}${ellipsis}` : ellipsis;
}

const OPEN_PUNCT_RE = /^[([{（《「『“‘]$/;
const CLOSE_PUNCT_RE = /^[)\]}.,:;!?，。、；：！？）》」』”’]$/;
const SEP_PUNCT_RE = /^[/·—–+&|=]$/;
const ASCII_WORD_START_RE = /^[A-Za-z0-9_]$/;
const ASCII_WORD_CONT_RE = /^[A-Za-z0-9_']$/;

interface WrapToken {
  text: string;
  kind: "space" | "word" | "cjk" | "other";
  endsWithPunct: boolean;
  width: number;
}

function tokenizeForWrap(
  normalized: string,
  fontSize: number,
  fontWeight: number,
): WrapToken[] {
  const raw: Array<{
    text: string;
    kind: "space" | "word" | "cjk" | "open" | "close" | "sep" | "other";
  }> = [];
  const chars = Array.from(normalized);
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (ch === " ") {
      raw.push({ text: " ", kind: "space" });
      i += 1;
      continue;
    }
    if (ASCII_WORD_START_RE.test(ch)) {
      let word = ch;
      i += 1;
      while (i < chars.length) {
        const c = chars[i];
        if (ASCII_WORD_CONT_RE.test(c)) {
          word += c;
          i += 1;
        } else if (
          (c === "-" || c === ".") &&
          i + 1 < chars.length &&
          ASCII_WORD_START_RE.test(chars[i + 1])
        ) {
          word += c;
          i += 1;
        } else {
          break;
        }
      }
      if (i + 1 < chars.length && chars[i] === "(" && chars[i + 1] === ")") {
        word += "()";
        i += 2;
      }
      raw.push({ text: word, kind: "word" });
      continue;
    }
    if (OPEN_PUNCT_RE.test(ch)) {
      raw.push({ text: ch, kind: "open" });
      i += 1;
      continue;
    }
    if (CLOSE_PUNCT_RE.test(ch)) {
      raw.push({ text: ch, kind: "close" });
      i += 1;
      continue;
    }
    if (SEP_PUNCT_RE.test(ch)) {
      raw.push({ text: ch, kind: "sep" });
      i += 1;
      continue;
    }
    if (CJK_RE.test(ch)) {
      raw.push({ text: ch, kind: "cjk" });
      i += 1;
      continue;
    }
    raw.push({ text: ch, kind: "other" });
    i += 1;
  }

  const tokens: WrapToken[] = [];
  let pendingOpen = "";
  for (const item of raw) {
    if (item.kind === "space") {
      if (pendingOpen) {
        tokens.push({
          text: pendingOpen,
          kind: "other",
          endsWithPunct: false,
          width: estimateTextWidthPx(pendingOpen, fontSize, fontWeight),
        });
        pendingOpen = "";
      }
      tokens.push({
        text: " ",
        kind: "space",
        endsWithPunct: false,
        width: estimateCharWidthPx(" ", fontSize, fontWeight),
      });
      continue;
    }
    if (item.kind === "open") {
      pendingOpen += item.text;
      continue;
    }
    if ((item.kind === "close" || item.kind === "sep") && !pendingOpen) {
      const prev = tokens[tokens.length - 1];
      if (prev && prev.kind !== "space") {
        prev.text += item.text;
        prev.endsWithPunct = true;
        prev.width = estimateTextWidthPx(prev.text, fontSize, fontWeight);
        continue;
      }
    }
    const text = `${pendingOpen}${item.text}`;
    pendingOpen = "";
    const kind: WrapToken["kind"] =
      item.kind === "word" || item.kind === "cjk" ? item.kind : "other";
    tokens.push({
      text,
      kind,
      endsWithPunct: item.kind === "close" || item.kind === "sep",
      width: estimateTextWidthPx(text, fontSize, fontWeight),
    });
  }
  if (pendingOpen) {
    tokens.push({
      text: pendingOpen,
      kind: "other",
      endsWithPunct: false,
      width: estimateTextWidthPx(pendingOpen, fontSize, fontWeight),
    });
  }
  return tokens;
}

function splitOversizedToken(
  tokenText: string,
  maxWidthPx: number,
  fontSize: number,
  fontWeight: number,
): [string, string] {
  const chars = Array.from(tokenText);
  if (chars.length <= 1) return [tokenText, ""];
  let width = 0;
  let fitCount = 0;
  let lastPreferredBreak = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const cw = estimateCharWidthPx(ch, fontSize, fontWeight);
    if (fitCount > 0 && width + cw > maxWidthPx + 0.001) break;
    width += cw;
    fitCount += 1;
    if (
      (ch === "-" || ch === "_" || ch === "." || ch === "/" || CLOSE_PUNCT_RE.test(ch)) &&
      i + 1 < chars.length
    ) {
      lastPreferredBreak = fitCount;
    }
  }
  const cut =
    lastPreferredBreak > 0 &&
    lastPreferredBreak < fitCount &&
    lastPreferredBreak >= Math.ceil(fitCount * 0.4)
      ? lastPreferredBreak
      : Math.max(1, fitCount);
  return [chars.slice(0, cut).join(""), chars.slice(cut).join("")];
}

function breakPriorityBetween(prev: WrapToken, next: WrapToken): number {
  if (prev.kind === "space" || next.kind === "space") return 3;
  if (prev.endsWithPunct) return 2;
  if (prev.kind !== next.kind) return 1;
  return 0;
}

export function wrapLabelToLines(
  text: string,
  maxWidthPx: number,
  maxLines: number,
  fontSize = 12,
  fontWeight = 400,
): string[] {
  if (maxWidthPx <= 0 || maxLines <= 0) return [];
  const normalized = text.trim().replace(/\s+/g, " ");
  if (!normalized) return [];
  if (estimateTextWidthPx(normalized, fontSize, fontWeight) <= maxWidthPx + 0.001) {
    return [normalized];
  }
  if (maxLines === 1) {
    return [truncateLabelToWidth(normalized, maxWidthPx, fontSize, fontWeight)];
  }

  const tokens = tokenizeForWrap(normalized, fontSize, fontWeight);
  const lines: string[] = [];
  let idx = 0;

  while (idx < tokens.length && lines.length < maxLines) {
    while (idx < tokens.length && tokens[idx].kind === "space") {
      idx += 1;
    }
    if (idx >= tokens.length) break;

    if (lines.length === maxLines - 1) {
      const remaining = tokens
        .slice(idx)
        .map((t) => t.text)
        .join("")
        .trim();
      if (remaining) {
        lines.push(truncateLabelToWidth(remaining, maxWidthPx, fontSize, fontWeight));
      }
      break;
    }

    const startIdx = idx;
    let lineW = 0;
    let endIdx = startIdx;
    let lastNonSpaceEnd = startIdx;

    while (endIdx < tokens.length) {
      const tok = tokens[endIdx];
      if (tok.kind === "space") {
        lineW += tok.width;
        endIdx += 1;
        continue;
      }
      if (lastNonSpaceEnd > startIdx && lineW + tok.width > maxWidthPx + 0.001) {
        break;
      }
      if (lastNonSpaceEnd === startIdx && tok.width > maxWidthPx + 0.001) {
        const [head, tail] = splitOversizedToken(tok.text, maxWidthPx, fontSize, fontWeight);
        lines.push(head);
        if (tail) {
          tokens[endIdx] = {
            text: tail,
            kind: tok.kind,
            endsWithPunct: tok.endsWithPunct,
            width: estimateTextWidthPx(tail, fontSize, fontWeight),
          };
        } else {
          endIdx += 1;
        }
        idx = endIdx;
        lastNonSpaceEnd = -1;
        break;
      }
      lineW += tok.width;
      endIdx += 1;
      lastNonSpaceEnd = endIdx;
    }

    if (lastNonSpaceEnd === -1) continue;

    let nextIdx = lastNonSpaceEnd;
    while (nextIdx < tokens.length && tokens[nextIdx].kind === "space") {
      nextIdx += 1;
    }

    let chosenEnd = lastNonSpaceEnd;
    let chosenNext = nextIdx;
    if (
      lines.length === maxLines - 2 &&
      nextIdx < tokens.length &&
      lastNonSpaceEnd > startIdx + 1
    ) {
      const greedyPriority =
        nextIdx > lastNonSpaceEnd
          ? 3
          : breakPriorityBetween(tokens[lastNonSpaceEnd - 1], tokens[nextIdx]);
      if (greedyPriority < 2) {
        let bestEnd = -1;
        let bestNext = -1;
        let bestPriority = greedyPriority;
        let prefixW = 0;
        for (let k = startIdx; k < lastNonSpaceEnd - 1; k += 1) {
          prefixW += tokens[k].width;
          if (tokens[k].kind === "space") continue;
          let afterK = k + 1;
          while (afterK < tokens.length && tokens[afterK].kind === "space") {
            afterK += 1;
          }
          if (afterK >= tokens.length) continue;
          const prio =
            afterK > k + 1
              ? 3
              : breakPriorityBetween(tokens[k], tokens[afterK]);
          if (prio <= greedyPriority) continue;
          if (prefixW < maxWidthPx * 0.3) continue;
          const remText = tokens
            .slice(afterK)
            .map((t) => t.text)
            .join("")
            .trim();
          if (estimateTextWidthPx(remText, fontSize) <= maxWidthPx + 0.001) {
            if (prio >= bestPriority) {
              bestPriority = prio;
              bestEnd = k + 1;
              bestNext = afterK;
            }
          }
        }
        if (bestEnd > startIdx) {
          chosenEnd = bestEnd;
          chosenNext = bestNext;
        }
      }
    }

    const lineText = tokens
      .slice(startIdx, chosenEnd)
      .map((t) => t.text)
      .join("")
      .trim();
    if (lineText) {
      lines.push(lineText);
    }
    idx = chosenNext;
  }

  return lines;
}

export type BubbleLabelMode = "full" | "metric" | "none";

export function bubbleLabelMode(screenRadius: number): BubbleLabelMode {
  if (screenRadius >= 34) return "full";
  if (screenRadius >= 20) return "metric";
  return "none";
}

export type BubbleDisplayTier = "large" | "medium" | "small" | "none";

export function bubbleDisplayTier(screenRadius: number): BubbleDisplayTier {
  if (screenRadius >= 44) return "large";
  if (screenRadius >= 30) return "medium";
  if (screenRadius >= 18) return "small";
  return "none";
}

export function bubbleAriaLabel(encoded: EncodedStarPoint): string {
  const kp = encoded.point;
  const unresolved = pointUnresolved(kp);
  const fp = formatRate(kp.rates?.first_pass_rate);
  const fm = formatRate(kp.rates?.final_mastery_rate);
  const cr = formatRate(kp.rates?.correction_rate);
  const retired = encoded.isRetired ? "（已删除）" : "";
  const sampleNote = encoded.isLowSample ? "，作答不足 5 人，比例仅供参考" : "";
  return `${kp.knowledge_point_title}${retired}，${kp.chapter_title}，仍未掌握 ${unresolved}/${kp.learners} 人，首次通过率 ${fp}，最终掌握率 ${fm}，错后订正率 ${cr}${sampleNote}`;
}
