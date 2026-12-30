import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { AtSign } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { AuthoringRef, AuthoringSlotInput } from "@/lib/authoring-api";
import { useSources } from "./sources";
import { ReferencePicker } from "./reference-picker";
import { DictationControls, Transcript, useDictation } from "../dictation/dictation";
import "./composer.css";

export interface Prompt { text: string; refs: AuthoringRef[] }
export function usePageCitation(prompt: Prompt, disabled: boolean, limit: number, start?: (ref: AuthoringRef) => void) {
  const editor = useRef<((ref: AuthoringRef) => void) | null>(null);
  return { editor, prompt, disabled, limit, start };
}
export type PageCitation = ReturnType<typeof usePageCitation>;
const placeholder = "[待引用]";
const marker = /\[引用(\d+)\]|\[待引用\]/g;
export const reusable = (value: string) => value.replace(marker, placeholder);
export const hasMissing = (prompt: Prompt) => Array.from(prompt.text.matchAll(marker))
  .some(match => !match[1] || !prompt.refs[Number(match[1]) - 1]);

// References are not parsed from HTML or clipboard data. Associate each live,
// non-editable chip with its source and renumber it when a neighbour is removed.
const chips = new WeakMap<Node, AuthoringRef | undefined>();

function read(box: Node): Prompt {
  const refs: AuthoringRef[] = [];
  function visit(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (chips.has(node)) {
      const ref = chips.get(node);
      return ref ? "[引用" + refs.push(ref) + "]" : placeholder;
    }
    if (node.nodeName === "BR") return "\n";
    return Array.from(node.childNodes).map((child, i) => (i && child.nodeName === "DIV" ? "\n" : "") + visit(child)).join("");
  }
  return { text: visit(box), refs };
}

function chip(ref: AuthoringRef | undefined, label: string) {
  const token = document.createElement("span");
  token.contentEditable = "false";
  token.dataset.ref = "yes";
  token.dataset.kind = ref?.kind ?? "";
  token.className = "wf-ref" + (!ref ? " is-empty" : "");
  token.setAttribute("role", "button");
  token.tabIndex = 0;
  token.setAttribute("aria-label", label);
  token.title = ref ? (ref.kind === "quote" ? ref.quote ?? label : label) + "（点击更换）" : "点击补充引用";
  const name = document.createElement("span");
  name.textContent = label;
  const remove = document.createElement("span");
  remove.dataset.remove = "yes";
  remove.title = "移除引用";
  remove.textContent = "×";
  token.append(name, remove);
  chips.set(token, ref);
  return token;
}

export function SourceText({ text, refs = [] }: { text: string; refs?: AuthoringRef[] }) {
  const { label } = useSources();
  return <>{text.replace(marker, (_, number) => {
    const ref = refs[Number(number) - 1];
    return ref ? "@" + label(ref) : placeholder;
  })}</>;
}

export function Composer({ label, hint, value, change, limit = 1500, compact, extra, slot, disabled, citation,
  onSend, onCancel, sendLabel, allowEmpty }: {
  label: string; hint: string; value: Prompt; change: (prompt: Prompt) => void; limit?: number;
  compact?: boolean; extra?: ReactNode; slot?: AuthoringSlotInput; disabled?: boolean; citation?: PageCitation;
  onSend?: (prompt: Prompt) => void; sendLabel?: string; onCancel?: () => void; allowEmpty?: boolean;
}) {
  const sources = useSources();
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const selection = useRef<Range | null>(null);
  const [picker, show] = useState<{ replace?: HTMLElement } | null>(null);
  const [warning, warn] = useState("");
  const voice = useDictation(result => {
    const full = value.text + result.text;
    const next = { ...value, text: full.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") };
    if (result.text) change(next);
    warn(result.error || (full.length > limit ? "已达上限，超出的文字未插入。请检查后再发送。" : ""));
    if (result.send && full.length <= limit && !hasMissing(next)) onSend?.(next);
  }, disabled);

  function render(prompt: Prompt) {
    const box = root.current!;
    selection.current = null;
    box.replaceChildren();
    let cursor = 0;
    for (const entry of prompt.text.matchAll(marker)) {
      if (entry.index > cursor) box.append(document.createTextNode(prompt.text.slice(cursor, entry.index)));
      const ref = prompt.refs[Number(entry[1]) - 1];
      box.append(chip(ref, ref ? sources.label(ref) : "选择资料"));
      cursor = entry.index + entry[0].length;
    }
    if (cursor < prompt.text.length) box.append(document.createTextNode(prompt.text.slice(cursor)));
  }

  useLayoutEffect(() => {
    const box = root.current!;
    if (composing.current) return;
    const local = read(box);
    if (local.text !== value.text || JSON.stringify(local.refs) !== JSON.stringify(value.refs)) render(value);
    else for (const token of box.querySelectorAll<HTMLElement>("[data-ref]")) {
      const ref = chips.get(token);
      if (ref && token.firstElementChild) {
        token.firstElementChild.textContent = sources.label(ref);
        token.setAttribute("aria-label", sources.label(ref));
      }
    }
  });

  function saveCaret() {
    const sel = window.getSelection();
    if (sel?.rangeCount && root.current?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      selection.current = sel.getRangeAt(0).cloneRange();
    }
  }
  function range() {
    if (selection.current && root.current!.contains(selection.current.commonAncestorContainer)) return selection.current.cloneRange();
    const next = document.createRange();
    next.selectNodeContents(root.current!);
    next.collapse(false);
    return next;
  }
  function focus(r: Range) {
    root.current?.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    saveCaret();
  }
  function sync() {
    if (composing.current || disabled) return;
    const box = root.current!;
    if (box.childNodes.length === 1 && box.firstChild?.nodeName === "BR") box.replaceChildren();
    const prompt = read(box);
    if (prompt.text.length > limit || prompt.refs.length > 12) {
      warn(prompt.text.length > limit ? "最多输入 " + limit + " 个字符" : "最多引用 12 条资料");
      render(value);
      focus(range());
      return;
    }
    if (!prompt.text) box.replaceChildren();
    change(prompt);
    warn("");
    saveCaret();
  }
  function start(replace?: HTMLElement) {
    if (disabled) return;
    saveCaret();
    show({ replace });
  }
  function close() {
    show(null);
    focus(range());
  }
  function insert(item: string | AuthoringRef, fromRail = false) {
    if (disabled || voice.phase) return;
    const r = range();
    if (fromRail) {
      // A click in the reader must not replace a teacher's selected text.
      const empty = root.current?.querySelector("[data-ref][data-kind='']");
      if (empty) r.selectNode(empty);
      else r.collapse(false);
    } else if (picker?.replace && root.current?.contains(picker.replace)) r.selectNode(picker.replace);
    r.deleteContents();
    let truncated = false;
    if (typeof item === "string") {
      const remaining = Math.max(0, limit - read(root.current!).text.length);
      if (item.length > remaining) {
        item = item.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, "");
        truncated = true;
      }
    }
    const part = typeof item === "string" ? document.createTextNode(item) : chip(item, sources.label(item));
    const fragment = document.createDocumentFragment();
    const end = document.createTextNode("");
    fragment.append(part, end);
    r.insertNode(fragment);
    r.setStart(end, 0);
    r.collapse(true);
    show(null);
    focus(r);
    sync();
    if (truncated) warn("已达上限，超出的文字未插入。");
  }
  useImperativeHandle(citation?.editor, () => ref => {
    if (composing.current || ref.kind === "point" || !ref.revision) return;
    if (read(root.current!).refs.some(r => r.kind === ref.kind && r.material_id === ref.material_id &&
      r.page_no === ref.page_no && r.quote === ref.quote)) return;
    insert(ref, true);
  });
  function clickRef(e: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) {
    const token = (e.target as HTMLElement).closest<HTMLElement>("[data-ref]");
    if (!token || disabled) return;
    e.preventDefault();
    if ((e.target as HTMLElement).dataset.remove || ("key" in e && ["Delete", "Backspace"].includes(e.key))) {
      const r = document.createRange();
      r.setStartBefore(token);
      r.collapse(true);
      token.remove();
      focus(r);
      sync();
    } else start(token);
  }
  function keyboard(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled || e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
    if (e.key === "Escape" && picker) {
      e.preventDefault();
      e.stopPropagation();
      return close();
    }
    if (e.target !== root.current && ["Enter", " ", "Backspace", "Delete"].includes(e.key)) return clickRef(e);
    if (e.key === "@" || e.key === "＠") {
      e.preventDefault();
      start();
    } else if (e.key === "Enter") {
      e.preventDefault();
      saveCaret();
      insert("\n");
    }
  }
  function input(data: string | null) {
    if (!composing.current && (data === "@" || data === "＠")) {
      saveCaret();
      const r = range();
      if (r.startContainer.nodeType === Node.TEXT_NODE && r.startOffset > 0 &&
          r.startContainer.textContent?.[r.startOffset - 1] === data) {
        r.setStart(r.startContainer, r.startOffset - 1);
        r.deleteContents();
      }
      sync();
      start();
    } else sync();
  }

  return <div className="wf-compose-wrap">
    <div ref={anchor} className={"wf-compose" + (compact ? " is-short" : "")}>
      {voice.phase && <div className="wf-write"><SourceText {...value} /><Transcript text={voice.text} /></div>}
      <div ref={root} hidden={!!voice.phase} className="wf-write" contentEditable={!disabled && !voice.phase} role="textbox" aria-label={label}
        aria-multiline="true" aria-readonly={!!disabled} data-placeholder={hint} suppressContentEditableWarning
        spellCheck="false" onKeyDown={keyboard} onClick={clickRef}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={e => { composing.current = false; input(e.data); }}
        onKeyUp={saveCaret} onMouseUp={saveCaret} onBlur={saveCaret}
        onInput={e => input((e.nativeEvent as InputEvent).data)}
        onPaste={e => { e.preventDefault(); saveCaret(); insert(e.clipboardData.getData("text/plain")); }}
        onDrop={e => e.preventDefault()} onDragStart={e => e.preventDefault()} />
      <div className="wf-line flex-wrap">
        {!voice.phase && <>
        <Popover open={!!picker} onOpenChange={open => open ? start() : show(null)}>
          <PopoverTrigger render={<Button variant="ghost" size="sm" disabled={disabled} />}
            onMouseDown={e => e.preventDefault()}><AtSign />引用资料</PopoverTrigger>
          <PopoverContent anchor={anchor} align="start" side={compact ? "top" : "bottom"} sideOffset={8}
            positionMethod="fixed" collisionPadding={12}
            collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
            initialFocus={false} finalFocus={false} aria-label="引用资料"
            className="wf-ref-popover gap-0 rounded-xl p-0 shadow-lg">
            <ReferencePicker initial={picker?.replace ? chips.get(picker.replace) : undefined}
              slot={slot} insert={insert} close={close} />
          </PopoverContent>
        </Popover>
        {extra}
        {onCancel && <Button variant="ghost" size="sm" className="ml-auto" disabled={disabled} onClick={onCancel}>取消</Button>}
        </>}
        <DictationControls voice={voice} disabled={disabled} sendLabel={sendLabel}
          canSend={!hasMissing(value) && (!!allowEmpty || !!value.text.trim())}
          send={onSend ? () => onSend(value) : undefined} />
      </div>
    </div>
    {hasMissing(value) && <p className="wf-reminder">点击橙色标签，选择本次要引用的资料。</p>}
    {warning && !voice.phase && <p role="alert" className="text-destructive text-xs mt-1">{warning}</p>}
  </div>;
}
