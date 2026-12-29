import { useLayoutEffect, useRef, useState } from 'react'
import { AtSign } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { points } from '../../demos/question-studio/model.mjs'
import { segments, hasSlots } from './references.mjs'
import { ReferencePicker } from './reference-picker'
import './composer.css'

// Preserve the cursor through progress updates. Markup pasted into this editor is never stored.
function markup(node) {
  if (node.nodeType === 3) return node.textContent
  if (node.dataset?.ref) return node.dataset.ref
  if (node.nodeName === 'BR') return '\n'
  return [...node.childNodes]
    .map((child, i) => (i && child.nodeName === 'DIV' ? '\n' : '') + markup(child))
    .join('')
}
function nodes(value) {
  return segments(value).map((part) => {
    if (!part.kind) return document.createTextNode(part.text)
    const chip = document.createElement('span')
    chip.contentEditable = 'false'
    chip.dataset.ref = part.text
    chip.dataset.kind = part.kind
    chip.className = 'wf-ref' + (part.missing ? ' is-empty' : '')
    chip.setAttribute('role', 'button')
    chip.tabIndex = 0
    chip.setAttribute('aria-label', part.label)
    chip.title = part.missing ? '点击补充引用' : points[part.p][2] + '（点击更换）'
    const name = document.createElement('span')
    name.textContent = part.label
    const remove = document.createElement('span')
    remove.dataset.remove = 'yes'
    remove.title = '移除引用'
    remove.textContent = '×'
    chip.append(name, remove)
    return chip
  })
}

export function Composer({
  label,
  placeholder,
  value = '',
  onChange,
  limit = 1500,
  compact = false,
  extra,
  focusPoint,
}) {
  const root = useRef(null)
  const anchor = useRef(null)
  const composing = useRef(false)
  const selection = useRef(null)
  const [picker, show] = useState(null)
  const [warning, warn] = useState('')
  useLayoutEffect(() => {
    const box = root.current
    if (!composing.current && markup(box) !== value) {
      selection.current = null
      box.replaceChildren(...nodes(value))
      show(null)
    }
  }, [value])
  function saveSelection() {
    const sel = window.getSelection()
    if (sel?.rangeCount && root.current.contains(sel.getRangeAt(0).commonAncestorContainer))
      selection.current = sel.getRangeAt(0).cloneRange()
  }
  function range() {
    if (selection.current && root.current.contains(selection.current.commonAncestorContainer))
      return selection.current.cloneRange()
    const next = document.createRange()
    next.selectNodeContents(root.current)
    next.collapse(false)
    return next
  }
  function focus(r) {
    root.current.focus({ preventScroll: true })
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
    saveSelection()
  }
  function sync() {
    if (composing.current) return
    const box = root.current
    const v = markup(box)
    if (v.length > limit) {
      warn('最多输入 ' + limit + ' 个字符')
      box.replaceChildren(...nodes(value))
      selection.current = null
      focus(range())
      return
    }
    if (!v || (v === '\n' && box.childNodes.length === 1 && box.firstChild.nodeName === 'BR')) {
      box.replaceChildren()
      onChange('')
    } else onChange(v)
    warn('')
    saveSelection()
  }
  function start(replace = null) {
    saveSelection()
    const part = replace && segments(replace.dataset.ref)[0]
    show({ replace, kind: part?.kind ?? 'all', p: part?.p })
  }
  function close() {
    show(null)
    focus(range())
  }
  function insert(text) {
    const r = range()
    // Focusing search can move the caret inside a non-editable chip. Replace the entire token.
    if (picker?.replace && root.current.contains(picker.replace)) r.selectNode(picker.replace)
    const parts = nodes(text)
    if (markup(root.current).length - markup(r.cloneContents()).length + text.length > limit) {
      warn('最多输入 ' + limit + ' 个字符')
      return
    }
    r.deleteContents()
    const fragment = document.createDocumentFragment()
    fragment.append(...parts)
    const end = document.createTextNode('')
    fragment.append(end)
    r.insertNode(fragment)
    r.setStart(end, 0)
    r.collapse(true)
    show(null)
    focus(r)
    sync()
    root.current.scrollIntoView?.({ block: 'nearest' })
  }
  function chipClick(e) {
    const target = e.target.closest('[data-ref]')
    if (!target) return
    e.preventDefault()
    if (e.target.dataset.remove) {
      const r = document.createRange()
      r.setStartBefore(target)
      r.collapse(true)
      target.remove()
      focus(r)
      sync()
    } else start(target)
  }
  function keyboard(e) {
    if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return
    if (e.key === 'Escape' && picker) {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'Enter' && e.target !== root.current) return chipClick(e)
    if (e.key === '@' || e.key === '＠') {
      e.preventDefault()
      start()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      saveSelection()
      insert('\n')
    }
  }
  function input(e) {
    if (!composing.current && ['@', '＠'].includes(e.data ?? e.nativeEvent.data)) {
      saveSelection()
      const r = range()
      if (
        r.startContainer.nodeType === 3 &&
        r.startOffset > 0 &&
        ['@', '＠'].includes(r.startContainer.textContent[r.startOffset - 1])
      ) {
        r.setStart(r.startContainer, r.startOffset - 1)
        r.deleteContents()
      }
      sync()
      start()
    } else sync()
  }
  return (
    <div className="wf-compose-wrap">
      <div ref={anchor} className={'wf-compose' + (compact ? ' is-short' : '')}>
        <div
          className="wf-write"
          contentEditable
          role="textbox"
          aria-label={label}
          aria-multiline="true"
          data-placeholder={placeholder}
          ref={root}
          suppressContentEditableWarning
          spellCheck="false"
          onKeyDown={keyboard}
          onClick={chipClick}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={(e) => {
            composing.current = false
            input(e)
          }}
          onKeyUp={saveSelection}
          onMouseUp={saveSelection}
          onBlur={saveSelection}
          onInput={input}
          onPaste={(e) => {
            e.preventDefault()
            saveSelection()
            insert(e.clipboardData.getData('text/plain'))
          }}
          onDrop={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
        />
        <div className="wf-line flex-wrap">
          <Popover open={!!picker} onOpenChange={(open) => (open ? start() : show(null))}>
            <PopoverTrigger
              render={<Button variant="ghost" size="sm" />}
              onMouseDown={(e) => e.preventDefault()}
            >
              <AtSign />
              引用资料
            </PopoverTrigger>
            <PopoverContent
              anchor={anchor}
              align="start"
              side={compact ? 'top' : 'bottom'}
              sideOffset={8}
              positionMethod="fixed"
              collisionPadding={12}
              collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
              initialFocus={false}
              finalFocus={false}
              aria-label="引用资料"
              className="wf-ref-popover gap-0 rounded-xl p-0 shadow-lg"
            >
              <ReferencePicker picker={picker} focusPoint={focusPoint} insert={insert} close={close} />
            </PopoverContent>
          </Popover>
          {extra}
          <span className="wf-meta ml-auto">
            {value.length} / {limit}
          </span>
        </div>
      </div>
      {hasSlots(value) && <p className="wf-reminder">点击橙色标签，选择本次要引用的资料。</p>}
      {warning && <p className="wf-reminder">{warning}</p>}
    </div>
  )
}
