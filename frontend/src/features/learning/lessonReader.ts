import { inject, provide, reactive, type InjectionKey } from "vue";
import type { ReadingQuote } from "../../shared/assistantState";
import type { FlowKey } from "./useLessonFlow";
import { notify } from "../../shared/api";

const LINE_CHARS = 44;
/** 按整句切行，过长时再按逗号切分，供字幕和目录共同使用。 */
function splitLines(text: string): string[] {
  const source = text.trim();
  if (!source) return [];
  const rows: string[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) {
      rows.push(buffer);
      buffer = "";
    }
  };
  for (const sentence of source.split(/(?<=[。！？；!?;])/).filter(Boolean)) {
    if (sentence.length <= LINE_CHARS) {
      if (buffer.length + sentence.length > LINE_CHARS) flush();
      buffer += sentence;
      continue;
    }
    flush();
    let piece = "";
    for (const chunk of sentence.split(/(?<=[，,])/)) {
      if (piece && piece.length + chunk.length > LINE_CHARS) {
        rows.push(piece);
        piece = chunk;
      } else {
        piece += chunk;
      }
    }
    if (piece) rows.push(piece);
  }
  flush();
  return rows.length ? rows : [source];
}

/** Use the same estimates for subtitles, outline navigation and excerpt replay. */
export function scriptCues(script: string, seconds = 0) {
  const source = script.trim();
  let offset = script.length - script.trimStart().length;
  let passed = 0;
  return splitLines(script).map((text) => {
    const start = offset;
    const time = seconds > 0 ? (passed / source.length) * seconds : undefined;
    passed += text.length;
    offset += text.length;
    return { text, start, end: offset, time };
  });
}

const readerKey: InjectionKey<ReturnType<typeof provideLessonReader>> = Symbol("lessonReader");
export function provideLessonReader(actions: {
  ask: (quote: ReadingQuote) => void;
  navigate: (key: FlowKey) => boolean;
  showDocument: () => void;
}) {
  const reader = reactive({
    ...actions,
    continuous: false,
    scripts: {} as Record<number, string>,
    durations: {} as Record<number, number>,
    playable: [] as number[],
    current: 1,
    line: 0,
    playing: false,
    pause: () => {},
    seek: null as { page: number; seconds: number } | null,
    quote: null as ReadingQuote | null,
    locate: null as ReadingQuote | null,
    jump: 0,
    questionIndices: new Map<number, number>(),
    lastPosition: new Map<number, number>(),
    listen(page: number, seconds?: number) {
      if (!this.playable.includes(page) || !this.navigate(`slide:${page}`)) return;
      this.continuous = false;
      this.showDocument();
      this.seek = { page, seconds: seconds ?? this.lastPosition.get(page) ?? 0 };
    },
    goToQuote(quote: ReadingQuote) {
      if (!this.navigate(`slide:${quote.page_no}`)) return;
      if (!matchesQuote(this.scripts[quote.page_no], quote)) {
        notify("本页讲稿已更新或暂不可用，请重新选择原文。");
        return;
      }
      this.continuous = true;
      this.showDocument();
      this.locate = { ...quote };
      this.jump++;
    },
    askCurrent() {
      const script = this.scripts[this.current];
      if (!script) return;
      const cue = scriptCues(script, this.durations[this.current])[this.line];
      if (!cue) return;
      const quote = makeQuote(this, "subtitle", this.current, cue.start, cue.end);
      if (quote && quote.end_offset - quote.start_offset > 1200) {
        notify("这句超过 1200 字，请选中其中一段提问。");
      } else if (quote) this.ask(quote);
    },
  });
  provide(readerKey, reader);
  return reader;
}
export const useLessonReader = () => inject(readerKey, null);

export function matchesQuote(script: string | undefined, quote: ReadingQuote) {
  return !!script && Array.from(script).slice(quote.start_offset, quote.end_offset).join("") === quote.text;
}
export function makeQuote(reader: { scripts: Record<number, string>; durations: Record<number, number> },
  source: ReadingQuote["source"], page: number, start: number, end: number): ReadingQuote | undefined {
  const script = reader.scripts[page];
  if (!script) return;
  const text = script.slice(start, end);
  if (!text.trim()) return;
  const cue = scriptCues(script, reader.durations[page]).find(c => start < c.end);
  // DOM ranges count UTF-16 units. The API uses Unicode code points.
  const offset = Array.from(script.slice(0, start)).length;
  return { page_no: page, source, text, start_offset: offset,
    end_offset: offset + Array.from(text).length, narration_time: cue?.time };
}
