import { useId, useRef, useState } from 'react'
import { BookmarkPlus, BookMarked, Check, ChevronDown, History, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Composer } from './composer'
import { reusable, saveTemplate, sources } from './references.mjs'
import { useDemo, update, notify } from './store'

const nameKey = (name) => name.trim().normalize('NFKC').toLowerCase()

function SaveTemplate({ db, tpl, slot, value, onOpen, onSave }) {
  const [open, setOpen] = useState(false)
  const [replace, setReplace] = useState(false)
  const [newName, setNewName] = useState('')
  const [existingName, setExistingName] = useState('')
  const [isDefault, setDefault] = useState(false)
  const input = useRef(null)
  const errorId = useId()
  const personal = tpl?.scope === '我的'
  const updating = personal && replace
  const name = updating ? existingName : newName
  const alreadyDefault = updating && db.defaultId === tpl.id
  const duplicate = db.templates.some(
    (x) => (!updating || x.id !== tpl.id) && nameKey(x.name) === nameKey(name),
  )
  const valid = !!value.trim() && !!name.trim() && !duplicate
  function changeOpen(next) {
    if (next) {
      onOpen()
      setReplace(false)
      setNewName('')
      setExistingName(personal ? tpl.name : '')
      setDefault(false)
    }
    setOpen(next)
  }
  function submit(e) {
    e.preventDefault()
    e.stopPropagation()
    if (!valid) return
    onSave({ id: updating ? tpl.id : undefined, name: name.trim(), text: value, isDefault })
    setOpen(false)
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" disabled={!value.trim()} />}>
        <BookmarkPlus />
        存为模板
      </DialogTrigger>
      <DialogContent forceRenderBackdrop initialFocus={input} className="wf-template-dialog sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>存为模板</DialogTitle>
          {sources(value).length > 0 && (
            <DialogDescription className="text-xs">
              只保留引用位置，下次使用时再选资料。
            </DialogDescription>
          )}
        </DialogHeader>
        <form className="grid min-w-0 gap-4" onSubmit={submit}>
          {personal && (
            <div className="wf-save-mode" role="radiogroup" aria-label="保存方式">
              {[false, true].map((mode) => (
                <label key={String(mode)}>
                  <input type="radio" name="saveMode" checked={replace === mode} onChange={() => setReplace(mode)} />
                  {mode ? '更新此模板' : '另存新模板'}
                </label>
              ))}
            </div>
          )}
          <label className="grid min-w-0 gap-2 font-medium">
            <span className="truncate">{updating ? '更新「' + tpl.name + '」' : '模板名称'}</span>
            <Input
              ref={input}
              className="h-9 focus-visible:ring-0 focus-visible:border-foreground/60"
              aria-label="模板名称"
              placeholder="例如 循环边界诊断"
              value={name}
              onChange={(e) => (updating ? setExistingName : setNewName)(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
              }}
              aria-invalid={duplicate}
              aria-describedby={duplicate ? errorId : undefined}
              maxLength={36}
              required
            />
            {duplicate && (
              <span role="alert" id={errorId} className="text-xs font-normal text-destructive">
                已有同名模板，请换个名称。
              </span>
            )}
          </label>
          {!slot && (
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={alreadyDefault || isDefault}
                disabled={alreadyDefault}
                onChange={(e) => setDefault(e.target.checked)}
              />
              {alreadyDefault ? '当前默认模板' : '设为默认模板'}
            </label>
          )}
          <DialogFooter className="m-0 border-0 bg-transparent p-0">
            <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
            <Button type="submit" disabled={!valid}>
              {updating ? '确认更新' : '保存模板'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function PromptPane({ slot }) {
  const { db, t } = useDemo()
  const [saved, markSaved] = useState(null)
  const [incoming, switchTo] = useState(null)
  const templateButton = useRef(null)
  const cancelButton = useRef(null)
  const value = slot ? slot.note || '' : t.body
  const tpl = db.templates.find((x) => x.id === (slot ? slot.template : t.template))
  const label = slot ? '这道题的补充要求' : '本次命题要求'
  const canRestore = tpl && value !== tpl.text
  const previous = tpl?.scope === '我的' && tpl.history?.[0]
  // Keep the original template as a restore target. Filling a reference leaves its text unchanged.
  const active = tpl && reusable(value) === tpl.text ? tpl : null
  const dirty = !active && !!value.trim()
  const target = (t) => (slot ? t.slots.find((x) => x.id === slot.id) : t)
  function persist(edit) {
    const ok = update(edit)
    markSaved(ok)
    return ok
  }
  function requestTemplate(x, previousVersion = false) {
    if (!x) return
    const restoring = x.id === tpl?.id
    if (!restoring && !dirty && !sources(value).length) return apply(x)
    switchTo({
      open: true,
      template: x,
      title: previousVersion
        ? '恢复上一版内容？'
        : (restoring ? '恢复' : '切换到') + '「' + x.name + '」？',
      action: restoring ? '确认恢复' : '切换模板',
      description:
        '将替换' + (slot ? '本题的补充要求' : '本次命题要求') +
        (sources(value).length ? '，并移除已选的引用。' : '。'),
    })
  }
  function dismiss() {
    switchTo((current) => current && { ...current, open: false })
  }
  function apply(x) {
    persist((d, t) => {
      const item = target(t)
      item.template = x.id
      item[slot ? 'note' : 'body'] = x.text
      item.refs = []
    })
    dismiss()
  }
  function write(text) {
    persist((d, t) => {
      const item = target(t)
      item[slot ? 'note' : 'body'] = text
      item.refs = sources(text)
    })
  }
  function save(options) {
    const ok = persist((db, t) => {
      const item = target(t)
      item.template = saveTemplate(db, options).id
      item[slot ? 'note' : 'body'] = value.trim()
    })
    if (ok) notify('模板已保存')
  }
  return (
    <>
      <div className="wf-line wf-prompt-header">
        <h3>{slot ? '本题补充要求' : label}</h3>
        {saved != null && (
          <span role="status" className="wf-meta wf-save-note">
            {saved && <Check />}
            {saved ? '已自动保存' : '未能保存'}
          </span>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger ref={templateButton} render={<Button variant="outline" size="sm" />}>
            <BookMarked />
            <span>{active ? '模板 · ' + active.name : dirty ? '自定义' : '选择模板'}</span>
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60" align="end">
            <DropdownMenuRadioGroup
              value={active?.id ?? null}
              onValueChange={(id) => requestTemplate(db.templates.find((item) => item.id === id))}
            >
              {db.templates.map((x) => (
                <DropdownMenuRadioItem key={x.id} value={x.id}>
                  <span className="truncate">{x.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {db.defaultId === x.id ? '默认' : x.scope}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {(canRestore || previous) && <DropdownMenuSeparator />}
            {canRestore && (
              <DropdownMenuItem onClick={() => requestTemplate(tpl)}>
                <RotateCcw />
                <span className="truncate">恢复「{tpl.name}」</span>
              </DropdownMenuItem>
            )}
            {previous && (
              <DropdownMenuItem onClick={() => requestTemplate({ ...previous, id: tpl.id }, true)}>
                <History />
                恢复上一版内容
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {!slot && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
              难度 · {t.difficulty}
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={t.difficulty}
                onValueChange={(value) =>
                  persist((d, t) => {
                    t.difficulty = value
                  })
                }
              >
                {['基础', '适中', '挑战', '混合'].map((x) => (
                  <DropdownMenuRadioItem key={x} value={x}>
                    {x}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <Dialog open={!!incoming?.open} onOpenChange={(open) => !open && dismiss()}>
        <DialogContent
          forceRenderBackdrop
          initialFocus={cancelButton}
          finalFocus={templateButton}
          className="wf-template-dialog sm:max-w-[390px]"
        >
          <DialogHeader>
            <DialogTitle className="pr-6 leading-snug wrap-anywhere">{incoming?.title}</DialogTitle>
            <DialogDescription>{incoming?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="m-0 border-0 bg-transparent p-0">
            <DialogClose ref={cancelButton} render={<Button type="button" variant="ghost" />}>取消</DialogClose>
            <Button onClick={() => apply(incoming.template)}>{incoming?.action}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="wf-field">
        <Composer
          label={label}
          value={value}
          onChange={write}
          limit={slot ? 500 : 1500}
          focusPoint={slot?.p}
          placeholder={
            slot
              ? '例如，用一个容易出错的边界值来考查。输入 @ 引用资料。'
              : '输入教学目标、易错点或要避免的考法，按 @ 引用资料'
          }
          extra={
            <SaveTemplate
              db={db}
              tpl={tpl}
              slot={slot}
              value={value}
              onOpen={() => switchTo(null)}
              onSave={save}
            />
          }
        />
      </div>
    </>
  )
}
