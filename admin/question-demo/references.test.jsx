import { useState } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Composer } from './composer'
import { PromptPane } from './prompt-pane'
import { Generate } from './generate'
import { hasSlots, referenceResults, topicIds } from './references.mjs'
import { run } from './workflow.mjs'

const initial = {
  t: { body: '请参考⟦page:50⟧', template: 1, difficulty: '适中' },
  db: {
    nextTemplate: 3,
    templates: [
      { id: 1, name: '边界题', scope: '我的', text: '请参考⟦page:?1⟧', history: [] },
      { id: 2, name: '综合题', scope: '内置', text: '结合两个知识点出题。' },
    ],
  },
}
let demo
beforeEach(() => {
  demo = structuredClone(initial)
})
vi.mock('./store', () => ({
  useDemo: () => demo,
  update: (fn) => {
    fn(demo.db, demo.t)
    return true
  },
  notify: vi.fn(),
}))
vi.mock('./workflow.mjs', () => ({ run: vi.fn(), addAlternative: vi.fn() }))

function Editor({ initial = '结合出题。' }) {
  const [value, set] = useState(initial)
  return (
    <>
      <Composer label="本次命题要求" value={value} focusPoint={53} onChange={set} />
      <output data-testid="prompt">{value}</output>
    </>
  )
}

function focusEditor() {
  const editor = screen.getByRole('textbox')
  editor.focus()
  window.getSelection().collapse(editor.firstChild, 2)
  return editor
}

test('键入 @ 可立即搜索，方向键切换资料，回车在原光标位置插入', async () => {
  const user = userEvent.setup()
  render(<Editor />)
  const editor = focusEditor()
  await user.keyboard('@WHILE')
  const input = screen.getByRole('combobox')
  expect(input).toHaveFocus()
  expect(input).toHaveValue('WHILE')
  expect(screen.getAllByRole('option')).toHaveLength(3)
  expect(screen.getByRole('option', { selected: true })).toHaveAccessibleName(/课件页.*第 18 页/)
  await user.keyboard('{ArrowUp}')
  expect(screen.getByRole('option', { selected: true })).toHaveAccessibleName(/原文.*第 18 页/)
  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
  expect(editor).toHaveFocus()
  expect(screen.getByTestId('prompt').textContent).toBe('结合⟦point:51⟧出题。')
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

test('全角输入、中文搜索与分类切换保持焦点，输入法确认不插入，Esc 保留原文', async () => {
  const user = userEvent.setup()
  render(<Editor />)
  const editor = focusEditor()
  await user.keyboard('＠嵌套')
  const input = screen.getByRole('combobox')
  await user.click(screen.getByRole('button', { name: '原文' }))
  expect(input).toHaveFocus()
  expect(input).toHaveValue('嵌套')
  expect(screen.getAllByRole('option')).toHaveLength(1)
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(input).toHaveFocus()
  await user.keyboard('不存在')
  expect(screen.getByText('没有找到相关资料')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(editor).toHaveFocus()
  expect(screen.getByTestId('prompt').textContent).toBe('结合出题。')
  expect(window.getSelection().anchorOffset).toBe(2)
})

test('同一入口预览课件及摘引原文，点击引用可原位替换模板占位', async () => {
  const user = userEvent.setup()
  render(<Editor initial="结合⟦quote:?1⟧出题。" />)
  expect(screen.getByRole('button', { name: '引用资料' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '摘引原文' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '选择原文' }))
  expect(screen.getByRole('button', { name: '原文' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('article')).toHaveAccessibleName(/第 29 页/)
  await user.click(screen.getByRole('option', { name: /第 24 页/ }))
  expect(screen.getByRole('article')).toHaveAccessibleName(/第 24 页/)
  await user.click(screen.getByRole('button', { name: '摘引原文' }))
  expect(screen.getByTestId('prompt').textContent).toBe('结合⟦quote:52⟧出题。')
})

test('引用在主弹窗外独立浮动，Esc 只收起引用，继续输入保留光标', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  render(
    <Dialog defaultOpen onOpenChange={change}>
      <DialogContent data-authoring="steps">
        <DialogTitle>生成题目</DialogTitle>
        <Editor />
      </DialogContent>
    </Dialog>,
  )
  const dialog = await screen.findByRole('dialog', { name: '生成题目' })
  const editor = focusEditor()
  await user.click(screen.getByRole('button', { name: '引用资料' }))
  const search = await screen.findByRole('combobox', { name: '搜索引用' })
  expect(dialog).not.toContainElement(search)
  expect(search).toHaveFocus()
  await user.keyboard('嵌套{Escape}')
  await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument())
  expect(change).not.toHaveBeenCalled()
  expect(editor).toHaveFocus()
  expect(window.getSelection().anchorOffset).toBe(2)
  await user.keyboard('@18{Enter}')
  expect(screen.getByTestId('prompt')).toHaveTextContent('结合⟦page:51⟧出题。')
  expect(change).not.toHaveBeenCalled()
})

test('模板与难度分别可选，已填入引用的模板切换前需要确认', async () => {
  const user = userEvent.setup()
  render(<PromptPane />)
  await user.click(screen.getByRole('button', { name: /难度/ }))
  await user.click(await screen.findByRole('menuitemradio', { name: '挑战' }))
  expect(demo.t.difficulty).toBe('挑战')
  await user.click(screen.getByRole('button', { name: /模板 · 边界题/ }))
  await user.click(await screen.findByRole('menuitemradio', { name: /综合题/ }))
  expect(demo.t.body).toBe('请参考⟦page:50⟧')
  expect(await screen.findByRole('dialog', { name: '切换到「综合题」？' })).toHaveAccessibleDescription(
    '将替换本次命题要求，并移除已选的引用。',
  )
  await user.click(screen.getByRole('button', { name: '切换模板' }))
  expect(demo.t.body).toBe('结合两个知识点出题。')
})

test('整批正文修改后只标为自定义，再恢复原模板', async () => {
  const user = userEvent.setup()
  render(<PromptPane />)
  const editor = screen.getByRole('textbox')
  editor.textContent = '只考查循环边界。'
  fireEvent.input(editor)
  expect(screen.getByRole('button', { name: '自定义' })).toBeInTheDocument()
  expect(screen.queryByText('模板 · 边界题')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('已自动保存')
  await user.click(screen.getByRole('button', { name: '自定义' }))
  await user.click(await screen.findByRole('menuitem', { name: '恢复「边界题」' }))
  expect(await screen.findByRole('dialog', { name: '恢复「边界题」？' })).toHaveAccessibleDescription(
    '将替换本次命题要求。',
  )
  await user.click(screen.getByRole('button', { name: '确认恢复' }))
  expect(screen.getByRole('button', { name: '模板 · 边界题' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '选择课件页' })).toBeInTheDocument()
})

test('恢复上一版前确认，Esc 取消后保留单题要求、引用和生成窗口', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const slot = { id: 43, template: 1, note: '只问⟦point:50⟧', refs: [50] }
  demo.db.templates[0].history.push({ name: '上一版', text: '增加提示。' })
  demo.t.slots = [slot]
  render(
    <Dialog defaultOpen onOpenChange={change}>
      <DialogContent data-authoring="steps">
        <DialogTitle>生成题目</DialogTitle>
        <PromptPane slot={slot} />
      </DialogContent>
    </Dialog>,
  )
  const button = await screen.findByRole('button', { name: '自定义' })
  await user.click(button)
  await user.click(await screen.findByRole('menuitem', { name: '恢复上一版内容' }))
  const confirm = await screen.findByRole('dialog', { name: '恢复上一版内容？' })
  expect(confirm).toHaveAccessibleDescription('将替换本题的补充要求，并移除已选的引用。')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(confirm).not.toBeInTheDocument())
  expect(slot).toMatchObject({ note: '只问⟦point:50⟧', refs: [50] })
  expect(change).not.toHaveBeenCalled()
  await user.click(button)
  await user.click(await screen.findByRole('menuitem', { name: '恢复上一版内容' }))
  await user.click(await screen.findByRole('button', { name: '确认恢复' }))
  expect(slot).toMatchObject({ note: '增加提示。', refs: [] })
  expect(demo.t.body).toBe(initial.t.body)
})

test('系统模板只能另存，名称不可重复，回车保存自己的默认模板，只保留引用位置', async () => {
  const user = userEvent.setup()
  demo.t.template = 2
  render(<PromptPane />)
  expect(screen.queryByRole('button', { name: '编辑模板' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '存为模板' }))
  const input = await screen.findByRole('textbox', { name: '模板名称' })
  expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '保存模板' })).toBeDisabled()
  await user.type(input, ' 综合题 ')
  expect(screen.getByRole('alert')).toHaveTextContent('已有同名模板')
  expect(screen.getByRole('button', { name: '保存模板' })).toBeDisabled()
  await user.clear(input)
  await user.click(screen.getByRole('checkbox', { name: '设为默认模板' }))
  await user.type(input, '本周复习{Enter}')
  expect(demo.db.templates[1]).toEqual(initial.db.templates[1])
  expect(demo.db.templates[2]).toMatchObject({ name: '本周复习', scope: '我的', text: '请参考⟦page:?1⟧' })
  expect(demo.db.defaultId).toBe(3)
  expect(demo.t.template).toBe(3)
  expect(demo.t.body).toBe(initial.t.body)
})

test('单题保存可选择更新自己的模板，更新前保留原版，整批要求不变', async () => {
  const user = userEvent.setup()
  const slot = { id: 43, template: 1, note: '只问⟦point:50⟧' }
  demo.t.slots = [slot]
  render(<PromptPane slot={slot} />)
  await user.click(screen.getByRole('button', { name: '存为模板' }))
  expect(await screen.findByRole('radio', { name: '另存新模板' })).toBeChecked()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: '更新此模板' }))
  expect(screen.getByRole('textbox', { name: '模板名称' })).toHaveValue('边界题')
  await user.click(screen.getByRole('button', { name: '确认更新' }))
  expect(demo.db.templates).toHaveLength(2)
  expect(demo.db.templates[0].text).toBe('只问⟦point:?1⟧')
  expect(demo.db.templates[0].history[0].text).toBe('请参考⟦page:?1⟧')
  expect(slot.note).toBe('只问⟦point:50⟧')
  expect(demo.t.body).toBe(initial.t.body)
})

test('嵌套弹窗按 Esc 或取消只退出模板保存，再次打开清空未保存的名称', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  render(
    <Dialog defaultOpen onOpenChange={change}>
      <DialogContent data-authoring="steps">
        <DialogTitle>生成题目</DialogTitle>
        <PromptPane />
      </DialogContent>
    </Dialog>,
  )
  await user.click(await screen.findByRole('button', { name: '存为模板' }))
  const input = await screen.findByRole('textbox', { name: '模板名称' })
  await user.type(input, '临时名称{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '存为模板' })).not.toBeInTheDocument())
  expect(change).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: '存为模板' }))
  expect(await screen.findByRole('textbox', { name: '模板名称' })).toHaveValue('')
  await user.click(screen.getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '存为模板' })).not.toBeInTheDocument())
  expect(change).not.toHaveBeenCalled()
  expect(demo).toEqual(initial)
})

test('单题显示知识点和整批要求，跨页跳过已生成题且保留补充要求', async () => {
  const user = userEvent.setup()
  const slots = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1, p: 50, k: 0, note: demo.db.templates[1].text, template: 2,
  }))
  slots[10].q = {}
  demo.t = { ...demo.t, slots, targets: slots.map((slot) => slot.id) }
  render(<Generate />)
  await user.click(screen.getByRole('button', { name: /^10\s*单选/ }))
  expect(screen.getByRole('heading', { name: '第 10 题' })).toBeInTheDocument()
  expect(screen.getByText('整批要求 · 适中')).toBeInTheDocument()
  expect(screen.getByText('第 12 页 · for 循环与 range()')).toBeInTheDocument()
  const editor = screen.getByRole('textbox')
  editor.textContent = '考查步长'
  fireEvent.input(editor)
  expect(screen.getByRole('button', { name: '自定义' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '完成' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '下一题' }))
  expect(screen.getByRole('heading', { name: '第 12 题' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^12\s*单选/ })).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: '上一题' }))
  expect(screen.getByRole('textbox')).toHaveTextContent('考查步长')
  expect(screen.getByRole('button', { name: '自定义' })).toBeInTheDocument()
})

test('第四、六章知识点可引用，无示例课件的知识点不显示页码或原文', async () => {
  expect(topicIds).toEqual([50, 51, 52, 53])
  expect(referenceResults('page', '分支')).toHaveLength(0)
  expect(referenceResults('quote', '切片')).toHaveLength(0)
  expect(hasSlots('⟦page:40⟧')).toBe(true)
  expect(hasSlots('⟦point:40⟧')).toBe(false)
  const user = userEvent.setup()
  render(<Editor />)
  focusEditor()
  await user.keyboard('@切片')
  expect(screen.getByRole('option')).toHaveAccessibleName(/知识点.*第六章.*切片/)
  expect(screen.queryByRole('article')).not.toBeInTheDocument()
  await user.keyboard('{Enter}')
  expect(screen.getByTestId('prompt').textContent).toBe('结合⟦point:61⟧出题。')
})

test('试出和换一道都针对当前题目，标题按题单位置编号', async () => {
  const user = userEvent.setup()
  const slots = [21, 36].map((id) => ({ id, p: 50, k: 2, note: '' }))
  demo.t = { ...demo.t, slots, targets: [21, 36], repeat: 0 }
  const { rerender } = render(<Generate />)
  await user.click(screen.getByRole('button', { name: /^02\s*判断/ }))
  await user.click(screen.getByRole('button', { name: '试出这道题' }))
  expect(run).toHaveBeenCalledWith(demo.db, true, 36)
  demo.t.mode = 'trial'
  demo.t.trial = { ...slots[1], q: { k: 2, p: 50, stem: '是否包含终点？', answer: '错误' } }
  rerender(<Generate />)
  expect(screen.getByRole('heading', { name: '试出题 · 第 2 题' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '换一道' }))
  expect(run).toHaveBeenNthCalledWith(2, demo.db, true, 36)
})
