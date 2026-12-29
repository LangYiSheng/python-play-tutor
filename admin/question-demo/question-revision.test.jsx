import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Review } from './review'

const task = { slots: [] }
vi.mock('./store', () => ({
  useDemo: () => ({ t: task }),
  update: (fn) => fn({}, task),
  notify: vi.fn(),
}))
const button = (name) => screen.getByRole('button', { name })
const click = (name) => fireEvent.click(button(name))

function start() {
  const q = {
    k: 0,
    p: 50,
    stem: '程序输出什么？',
    code: 'print(len(range(3)))',
    opts: ['3', '4'],
    answer: '3',
    explain: '循环三次。',
    difficulty: '适中',
    refs: [],
    approved: false,
  }
  const row = { id: 1, p: 50, q }
  task.slots = [row]
  render(<Review />)
  click('AI 改题')
  return row
}

test('AI 改题保留原题，生成后只对比变化项，采纳后可以撤销', () => {
  const row = start()
  expect(screen.getByText(row.q.code)).toBeInTheDocument()
  expect(screen.getAllByRole('textbox')).toHaveLength(1)
  expect(button('生成修改建议')).toBeDisabled()
  click('换个场景')
  click('补充解析')
  click('生成修改建议')
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.getByText('学校正在核对社团签到记录。').tagName).toBe('MARK')
  expect(screen.queryByText('难度')).not.toBeInTheDocument()
  expect(row.q.stem).toBe('程序输出什么？')
  click('预览整题')
  expect(screen.getByText(row.q.code)).toBeInTheDocument()
  click('采用建议')
  expect(row.q.stem).toContain('签到')
  expect(row.q.explain).toContain('易错点')
  expect(row.q.answer).toBe('3')
  expect(row.q.approved).toBe(false)
  click('撤销')
  expect(row.q.stem).toBe('程序输出什么？')
})

test('调整要求保留引用，微调后可改正确选项、选项内容与解析', async () => {
  const row = start()
  const user = userEvent.setup()
  await user.click(screen.getByRole('textbox', { name: '修改要求' }))
  await user.keyboard('@29{Enter}')
  click('生成修改建议')
  expect(screen.getByText('第 29 页 · 循环嵌套')).toBeInTheDocument()
  click('调整要求')
  expect(screen.getByRole('textbox')).toHaveTextContent('循环嵌套')
  click('提高难度')
  click('生成修改建议')
  click('手动微调')
  click('正确选项 B')
  fireEvent.change(screen.getByLabelText('选项 B'), { target: { value: '8' } })
  fireEvent.change(screen.getByLabelText('解析'), { target: { value: '自定义解析。' } })
  click('采用修改')
  expect(row.q).toMatchObject({
    difficulty: '挑战',
    answer: '8',
    opts: ['3', '8'],
    explain: '自定义解析。',
    refs: [53],
  })
})
