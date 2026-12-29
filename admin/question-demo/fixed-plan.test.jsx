import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { FixedPlan } from '@/features/assessments/fixed-plan'
import {
  addQuestion,
  resizeCell,
  redraw,
  restorePositions,
  changeSource,
  newQuestionPlan,
} from '@/features/assessments/fixed-composition'

const point = { id: 50, title: 'for 循环' }
const debug = { slot: 'debug', pointId: 50 }
const design = { slot: 'design', pointId: 51 }
const q = {
  id: 'Q11',
  kind: 'python',
  coding_type: 'debug',
  knowledge_point_ids: [50],
  title: '循环终点 · Q11',
  difficulty: '中',
}
const other = { ...q, id: 'Q12', title: '循环步长', difficulty: '易' }
const chosen = { ...debug, questionId: q.id }
const start = [chosen, design, { slot: 'fill_code', pointId: 50 }, { ...design, pointId: 50 }]

function Demo({ initial = start, exam = false, locked = false }) {
  const [plan, change] = useState(initial)
  const [freshOnly, choose] = useState(false)
  const bank = [q, other]
  return (
    <FixedPlan
      plan={plan}
      onChange={change}
      freshOnly={freshOnly}
      onSourceChange={(fresh, next) => {
        choose(fresh)
        change(next)
      }}
      locked={locked}
      sourceLocked={locked}
      category={exam ? 'assessment' : 'programming_practice'}
      points={[point, { id: 51, title: 'while 循环' }]}
      slots={[...(exam ? ['single_choice'] : []), 'fill_code', 'debug', 'design']}
      bank={bank}
      lookup={new Map(bank.map((c) => [c.id, c]))}
      estimatedMinutes={23}
      difficulty="all"
      onDifficultyChange={vi.fn()}
      assessmentOnly={false}
      onAssessmentOnlyChange={vi.fn()}
      DrawQuestion={({ id }) => <div>题目内容 {id}</div>}
    />
  )
}
const clickButton = (user, name) => user.click(screen.getByRole('button', { name }))
const summary = () => screen.getByRole('status').textContent.replace(/\s+/g, '')

test('全部出新题保留题型、知识点和数量，调整与撤销清空都不会自动补库', async () => {
  const user = userEvent.setup()
  render(<Demo />)
  await clickButton(user, '全部出新题')
  expect(screen.getByRole('button', { name: '全部出新题' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: '从题库选题' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '重新抽题' })).not.toBeInTheDocument()
  expect(summary()).toContain('AI出4道')
  await clickButton(user, /增加 for 循环 程序改错/)
  expect(summary()).toContain('AI出5道')
  await clickButton(user, '清空题单')
  await clickButton(user, '撤销清空')
  expect(summary()).toContain('AI出5道')
  await clickButton(user, '题库优先')
  expect(summary()).toContain('题库选用2道AI补3道')
  expect(screen.getByRole('button', { name: /^程序改错.*循环终点/ })).toBeVisible()
})

test('试出或审核期间不能切换来源', () => {
  render(<Demo locked />)
  expect(screen.getByRole('button', { name: '全部出新题' })).toBeDisabled()
})

test('原有手选和预留空位可随草稿恢复，重新分配后只恢复匹配题目，不替换新通过的题', () => {
  const saved = changeSource([debug, chosen, design], true, [q, other])
  expect(saved.map((p) => p.questionId)).toEqual([undefined, undefined, undefined])
  const restored = JSON.parse(JSON.stringify(saved))
  expect(changeSource(restored, false, [q, other])).toEqual([debug, chosen, design])
  const next = newQuestionPlan([design, debug, debug], restored)
  expect(next.every((p) => !p.questionId)).toBe(true)
  expect(changeSource(next, false, [other, q])).toEqual([design, chosen, { ...debug, questionId: other.id }])
  next[1].questionId = 'approved'
  expect(changeSource(next, false, [q, other])[1].questionId).toBe('approved')
})

test('编程练习显示全部题量，改用 AI 和从题库选回保持题量', async () => {
  const u = userEvent.setup()
  render(<Demo />)
  expect(summary()).toContain('共4道约23分钟题库选用1道AI补3道')
  await clickButton(u, '改用 AI')
  expect(summary()).toContain('共4道约23分钟题库选用0道AI补4道')
  await clickButton(u, '从题库选题')
  await u.click(screen.getAllByRole('button', { name: '选用' })[1])
  await clickButton(u, '返回配题')
  expect(summary()).toContain('题库选用1道AI补3道')
  await clickButton(u, /^程序改错.*循环步长/)
  expect(screen.getByText('题目内容 Q12')).toBeTruthy()
  await clickButton(u, '换题')
  await clickButton(u, '替换')
  expect(screen.getByRole('button', { name: /^程序改错.*循环终点/ })).toBeTruthy()
  expect(summary()).toContain('共4道')
})

test('混合测验矩阵支持从空白开始配题、增减题量、清空和撤销', async () => {
  const u = userEvent.setup()
  render(<Demo initial={[]} exam />)
  await clickButton(u, /增加 for 循环 单选/)
  await clickButton(u, /增加 for 循环 程序改错/)
  await clickButton(u, /增加 while 循环 程序设计/)
  expect(summary()).toContain('共3道约23分钟题库选用1道AI补2道')
  await clickButton(u, /减少 for 循环 单选/)
  await clickButton(u, '清空题单')
  expect(summary()).toContain('共0道')
  await clickButton(u, '撤销清空')
  expect(summary()).toContain('共2道约23分钟题库选用1道AI补1道')
  await clickButton(u, '待生成')
  expect(screen.getByRole('button', { name: '待生成' }).getAttribute('aria-pressed')).toBe('true')
})
test('不让相同题型的其他知识点占位，缩减题量保留手选题，重抽不重复', () => {
  const wrong = { ...q, id: 'Q13', knowledge_point_ids: [51] }
  expect(addQuestion([debug], wrong, 0)).toEqual([debug])
  const list = resizeCell([chosen], debug, 3, [q, wrong, other])
  expect(list.map((x) => x.questionId)).toEqual(['Q11', 'Q12', undefined])
  expect(resizeCell(list, debug, 1, [])).toEqual([chosen])
  expect(redraw([chosen, debug], [q, other, wrong]).map((p) => p.questionId)).toEqual(['Q12', 'Q11'])
  expect(
    restorePositions(
      { vacancies: { design: 1 }, assessmentPointIds: { design: [51] } },
      [q.id],
      new Map([[q.id, q]]),
      [50, 51],
    ),
  ).toEqual([chosen, design])
})
