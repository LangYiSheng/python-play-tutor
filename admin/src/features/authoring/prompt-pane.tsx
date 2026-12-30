import { useRef, useState } from "react";
import { BookMarked, BookmarkPlus, ChevronDown, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { ErrorNotice } from "@/components/common";
import { errorMessage } from "@/lib/api";
import type { AuthoringDifficulty, AuthoringSlotInput, AuthoringTemplate } from "@/lib/authoring-api";
import { difficultyLabels } from "./plan";
import { Composer, reusable, type PageCitation, type Prompt } from "./composer";
import { Confirm } from "./confirm";
import { useSources, type Template } from "./sources";

function SaveTemplate({ value, personal, batch, close, done }: {
  value: Prompt; personal?: AuthoringTemplate; batch: boolean; close: () => void; done: (tpl: Template) => void;
}) {
  const { templates, prefer, preferred, save } = useSources();
  const [replace, setReplace] = useState(false);
  const [name, setName] = useState("");
  const [existing, setExisting] = useState(personal?.title ?? "");
  const [defaultTpl, setDefault] = useState(false);
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const title = replace ? existing : name;
  const key = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  const duplicate = templates.some(tpl => key(tpl.title) === key(title) && !(replace && tpl.id === personal?.id));
  const alreadyDefault = replace && preferred === personal?.id;
  const valid = !duplicate && title.trim() && value.text.trim() && !busy;

  async function submit() {
    if (!valid) return;
    setBusy(true);
    try {
      const tpl = await save({ title: title.trim(), text: reusable(value.text.trim()) }, replace ? personal : undefined);
      if (defaultTpl) prefer(tpl.id);
      done(tpl);
      toast.add({ title: "模板已保存", type: "success" });
    } catch (e) {
      report(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={next => !next && !busy && close()}>
    <DialogContent forceRenderBackdrop initialFocus={input} className="wf-template-dialog sm:max-w-[400px]">
      <DialogHeader>
        <DialogTitle>存为模板</DialogTitle>
        <DialogDescription>
          {value.refs.length ? "只保留引用位置，下次使用时再选资料。" : "保存在本课程的个人模板中。"}
        </DialogDescription>
      </DialogHeader>
      <form className="grid min-w-0 gap-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
        {personal && <div className="wf-save-mode" role="radiogroup" aria-label="保存方式">
          {[false, true].map(mode => <label key={String(mode)}>
            <input type="radio" name="saveMode" checked={replace === mode} onChange={() => setReplace(mode)} />
            {mode ? "更新此模板" : "另存新模板"}
          </label>)}
        </div>}
        <label className="grid min-w-0 gap-2 font-medium">
          <span className="truncate">{replace ? "更新「" + personal?.title + "」" : "模板名称"}</span>
          <Input ref={input} aria-label="模板名称" placeholder="例如 循环边界诊断" maxLength={80}
            value={title} onChange={e => (replace ? setExisting : setName)(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault(); }}
            aria-invalid={duplicate} required />
          {duplicate && <span role="alert" className="text-xs font-normal text-destructive">已有同名模板，请换个名称。</span>}
        </label>
        {batch && <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={alreadyDefault || defaultTpl} disabled={alreadyDefault}
            onChange={e => setDefault(e.target.checked)} />
          {alreadyDefault ? "当前默认模板" : "设为本机默认模板"}
        </label>}
        <ErrorNotice message={error} />
        <DialogFooter className="m-0 border-0 bg-transparent p-0">
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" disabled={!valid}>{replace ? "确认更新" : "保存模板"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function personalTemplate(tpl?: Template): tpl is AuthoringTemplate {
  return !!tpl && "revision" in tpl && typeof tpl.revision === "number";
}

export function PromptPane({ slot, value, change, difficulty, setDifficulty, original, remember, disabled, citation, regenerate }: {
  slot?: AuthoringSlotInput; value: Prompt; change: (value: Prompt) => void;
  difficulty: AuthoringDifficulty; setDifficulty?: (next: AuthoringDifficulty) => void;
  regenerate?: { send: (value: Prompt) => void; cancel: () => void };
  original?: string; remember: (id: string) => void; disabled: boolean; citation?: PageCitation;
}) {
  const { templates, preferred, prefer, templateError } = useSources();
  const [incoming, switchTo] = useState<Template>();
  const [saving, open] = useState(false);
  const label = regenerate ? "换题要求" : slot ? "这道题的补充要求" : "本次命题要求";
  const text = reusable(value.text);
  const previous = templates.find(t => t.id === original);
  const active = previous?.text === text ? previous : templates.find(t => t.text === text);
  const base = previous ?? active;
  const dirty = !active && !!value.text.trim();
  const limit = slot ? 500 : 1500;
  const restore = !!base && (base.text !== value.text || !!value.refs.length);
  function apply(tpl: Template) {
    remember(tpl.id);
    change({ text: tpl.text, refs: [] });
    switchTo(undefined);
  }
  function request(tpl: Template) {
    if (value.refs.length || dirty) switchTo(tpl);
    else apply(tpl);
  }
  return <>
    <div className="wf-line wf-prompt-header">
      <h3>{regenerate ? "新题命题要求" : slot ? "本题补充要求" : label}</h3>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}>
          <BookMarked />
          <span>{active ? "模板 · " + active.title : dirty ? "自定义" : "选择模板"}</span>
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64" align="end">
          <DropdownMenuRadioGroup value={active?.id ?? ""} onValueChange={id => {
            const tpl = templates.find(t => t.id === id);
            if (tpl) request(tpl);
          }}>
            {templates.map(tpl => <DropdownMenuRadioItem key={tpl.id} value={tpl.id} disabled={tpl.text.length > limit}>
              <span className="truncate">{tpl.title}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {tpl.text.length > limit ? "内容过长" : preferred === tpl.id ? "默认" : "revision" in tpl ? "我的" : "内置"}
              </span>
            </DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
          {(restore || (!slot && active)) && <DropdownMenuSeparator />}
          {restore && base && <DropdownMenuItem onClick={() => switchTo(base)}>
            <RotateCcw /><span className="truncate">恢复「{base.title}」</span>
          </DropdownMenuItem>}
          {!slot && active && <DropdownMenuItem onClick={() => prefer(active.id === preferred ? "" : active.id)}>
            {preferred === active.id ? "取消本机默认模板" : "设为本机默认模板"}
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {!slot && setDifficulty && <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}>
          难度 · {difficultyLabels[difficulty]}<ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={difficulty} onValueChange={val => setDifficulty(val as AuthoringDifficulty)}>
            {Object.entries(difficultyLabels).map(([key, title]) =>
              <DropdownMenuRadioItem key={key} value={key}>{title}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
    <div className="wf-field">
      <Composer label={label} value={value} citation={citation} change={prompt => {
        if (active && !previous) remember(active.id);
        change(prompt);
      }} slot={slot} disabled={disabled} limit={limit}
        onSend={regenerate?.send} onCancel={regenerate?.cancel} allowEmpty={!!regenerate} sendLabel={regenerate && "生成新题"}
        hint={regenerate ? "这次想考什么？可按 @ 引用资料，留空则按整批要求重新出题。" :
          slot ? "例如，用一个容易出错的边界值来考查。输入 @ 引用资料。" : "输入教学目标、易错点或要避免的考法，按 @ 引用资料"}
        extra={<Button variant="ghost" size="sm" disabled={disabled || !value.text.trim()} onClick={() => open(true)}>
          <BookmarkPlus />存为模板
        </Button>} />
      <ErrorNotice message={templateError} />
    </div>
    {saving && <SaveTemplate value={value} personal={personalTemplate(base) ? base : undefined}
      batch={!slot} close={() => open(false)} done={tpl => {
        remember(tpl.id);
        change({ ...value, text: value.text.trim() });
        open(false);
      }} />}
    {incoming && <Confirm title={(incoming.id === base?.id ? "恢复" : "切换到") + "「" + incoming.title + "」？"}
      label={incoming.id === base?.id ? "确认恢复" : "切换模板"}
      cancel={() => switchTo(undefined)} onConfirm={() => apply(incoming)}>
      将替换{slot ? "本题的补充要求" : "本次命题要求"}{value.refs.length ? "，并移除已选的引用。" : "。"}
    </Confirm>}
  </>;
}
