import { useId, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, CornerDownLeft, FileText, Quote, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { referenceResults, token, types } from './references.mjs'
import { Slide } from './slide'

const filters = { all: '全部', ...types }
const icons = { page: FileText, point: BookOpen, quote: Quote }
const actions = { page: '引用本页', point: '引用知识点', quote: '摘引原文' }

export function ReferencePicker({ picker, focusPoint, insert, close }) {
  const id = useId()
  const searchBox = useRef(null)
  const list = useRef(null)
  const [query, search] = useState('')
  const [kind, choose] = useState(picker?.kind ?? 'all')
  const [cursor, move] = useState(() =>
    Math.max(0, referenceResults(kind, '', focusPoint).findIndex((row) => row.p === picker?.p)),
  )
  const results = referenceResults(kind, query, focusPoint)
  const current = results[cursor]
  useLayoutEffect(() => {
    searchBox.current.focus({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    const box = list.current
    const row = box.children[cursor]
    if (!row) return
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight
  }, [cursor, query, kind])
  function confirm() {
    if (current) insert(token(current.kind, current.p))
  }
  function navigate(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      e.stopPropagation()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (results.length) move((i) => (i + results.length + (e.key === 'ArrowDown' ? 1 : -1)) % results.length)
    } else if (e.key === 'Enter' && e.target === searchBox.current) {
      e.preventDefault()
      confirm()
    }
  }
  return (
    <div className="wf-picker" onKeyDown={navigate}>
      <div className="wf-picker-head">
        <div className="wf-picker-search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={searchBox}
            role="combobox"
            aria-label="搜索引用"
            aria-expanded="true"
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={current ? id + '-' + cursor : undefined}
            placeholder="搜索页码、知识点或原文"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              move(0)
            }}
          />
        </div>
        <div className="wf-picker-tabs" role="group" aria-label="资料类型">
          {Object.entries(filters).map(([key, title]) => (
            <Button
              key={key}
              variant="ghost"
              size="sm"
              aria-pressed={key === kind}
              onClick={() => {
                choose(key)
                move(0)
                searchBox.current.focus({ preventScroll: true })
              }}
            >
              {title}
            </Button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="关闭引用" title="关闭引用 (Esc)" onClick={close}>
          <X />
        </Button>
      </div>
      <div className="wf-source">
        <div id={id} ref={list} className="wf-ref-list" role="listbox" aria-label="引用资料">
          {results.map((row, i) => {
            const Icon = icons[row.kind]
            const source = row.page ? '第 ' + row.page + ' 页' : row.section
            return (
              <div
                key={row.kind + row.p}
                id={id + '-' + i}
                role="option"
                aria-selected={cursor === i}
                aria-label={[types[row.kind], source, row.kind === 'quote' ? row.excerpt : row.title].join(' · ')}
                data-kind={row.kind}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  move(i)
                  searchBox.current.focus({ preventScroll: true })
                }}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{row.kind === 'quote' ? '“' + row.excerpt + '”' : row.title}</span>
                <small>{row.kind === 'page' ? '第 ' + row.page + ' 页' : types[row.kind]}</small>
              </div>
            )
          })}
        </div>
        {current ? (
          <div className="wf-source-preview" data-kind={current.kind}>
            {current.page ? (
              <Slide p={current.p} />
            ) : (
              <div className="wf-point-preview">
                <h3>{current.title}</h3>
                <p>{current.excerpt}</p>
              </div>
            )}
            <div className="wf-source-bar">
              <span>{current.page ? '循环结构.pptx · 第 ' + current.page + ' 页' : current.section}</span>
              <Button size="sm" onClick={confirm}>
                {actions[current.kind]}
                <CornerDownLeft aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : (
          <p role="status" className="wf-empty-results">没有找到相关资料</p>
        )}
      </div>
    </div>
  )
}
