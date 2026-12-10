import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuestionDialog } from '../src/features/questions/editor-dialog';
import { useQuestionEditor } from '../src/features/questions/use-editor';
import { api } from '../src/lib/api';
import type { Question } from '../src/lib/types';
import { editorPayload, questionEditors } from '../src/features/questions/editor-registry';
import { questionKindLabels } from '../../shared/questions';
import { interactiveExamples } from '../../shared/interactiveExamples';
import * as validation from '../src/features/questions/validate-interactive';
import * as pyValidation from '../src/features/questions/validate-python';
import { ImportCodingDialog } from '../src/features/questions/import-coding-dialog';
import { render as renderWithToasts } from './render-with-toasts';

const exampleSource = { html: '<p>示例</p>', css: '', js: 'practice.onCheck(() => practice.correct("正确", 1));' };

afterEach(() => vi.restoreAllMocks());
beforeEach(() => { vi.spyOn(validation, 'validateInteractiveSource').mockResolvedValue(undefined); });

const question: Question = {
  usages: [], used_in_assessment: false, used_in_practice: false, used_in_inserted_page: false,
  id: 'q', title: '数字类型', kind: 'multiple_choice', prompt: '选择所有数字类型',
  options: ['int', 'float', 'str'], answer: ['int', 'float'], hidden_cases: [], samples: [],
  source: {}, source_type: 'imported', status: 'draft', chapter_ids: [], knowledge_point_ids: [], owner_id: 1,
};
function Host({ initial = question }: { initial?: Question } = {}) {
  const editor = useQuestionEditor(1, () => {});
  return <><button onClick={() => editor.edit(initial)}>打开</button><p>{editor.savedWarning}</p>
    <QuestionDialog editor={editor} courseId={1} course={{ data: null }} materials={{ data: [] }} /></>;
}

it('keeps selected answers when renaming options, removes deleted answers and saves arrays', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  render(<Host />);
  await user.click(screen.getByText('打开'));
  expect(screen.getByLabelText('选项1为正确答案')).toBeChecked();
  expect(screen.getByLabelText('选项2为正确答案')).toBeChecked();
  await user.clear(screen.getByLabelText('选项1'));
  await user.type(screen.getByLabelText('选项1'), 'integer');
  // An empty option removes its selection; the teacher explicitly chooses the new value.
  await user.click(screen.getByLabelText('选项1为正确答案'));
  await user.click(screen.getByLabelText('删除选项2'));
  await user.type(screen.getByLabelText('答案解析（可选）'), 'int 和 float 是数字类型');
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(expect.stringContaining('/teacher/courses/1/questions/q'), expect.objectContaining({
    options: ['integer', 'str'], answer: ['integer'], kind: 'multiple_choice',
    source: { explanation: 'int 和 float 是数字类型' },
  }));
});

it('supports approving with keyboard shortcut A and ArrowRight/ArrowLeft queue navigation', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const onApproved = vi.fn();
  const onPrev = vi.fn();
  const onNext = vi.fn();
  const user = userEvent.setup();
  function QueueHost() {
    const editor = useQuestionEditor(1, () => {});
    return (
      <>
        <button onClick={() => editor.edit({ ...question, kind: 'single_choice', options: ['A', 'B'], answer: 'A' })}>打开</button>
        <QuestionDialog
          editor={editor}
          courseId={1}
          course={{ data: null }}
          materials={{ data: [] }}
          queue={{ index: 1, total: 3, hasPrev: true, hasNext: true, onPrev, onNext, onApproved }}
        />
      </>
    );
  }
  render(<QueueHost />);
  await user.click(screen.getByText('打开'));
  await user.keyboard('{ArrowRight}');
  expect(onNext).toHaveBeenCalledTimes(1);
  await user.keyboard('{ArrowLeft}');
  expect(onPrev).toHaveBeenCalledTimes(1);
  await user.keyboard('a');
  expect(put).toHaveBeenCalledWith(expect.stringContaining('/teacher/courses/1/questions/q'), expect.objectContaining({
    status: 'ready',
  }));
  expect(onApproved).toHaveBeenCalledTimes(1);
});

it('preserves public and private cases independently in the shared editor', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  render(<Host initial={{ ...question, kind: 'python', samples: [{input: '1', output: '2'}] }} />);
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByRole('button', {name: '复制'}));
  await user.type(screen.getByLabelText('标准输入'), '0');
  await user.click(screen.getByRole('button', {name: /私有用例 · 0/}));
  await user.click(screen.getByRole('button', {name: '添加用例'}));
  await user.type(screen.getByLabelText('预期输出'), 'private');
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    samples: [{input: '1', output: '2'}, {input: '10', output: '2'}],
    hidden_cases: [{input: '', expected_output: 'private'}],
  }));
});

it('registers every public kind and preserves existing editor answer formats', () => {
  expect(Object.keys(questionEditors).sort()).toEqual(Object.keys(questionKindLabels).sort());
  const values = { answer: 'false', options: ['A', 'B'], hints: 'Read\nPrint', starterCode: 'print(input())',
    cases: [{ input: 'private', expected_output: 'private' }], samples: [{ input: 'hi', expected_output: 'hi' }], editing: question, interactive: exampleSource };
  expect(editorPayload('boolean', values).answer).toBe(false);
  expect(editorPayload('fill', { ...values, answer: 'Python\npy' }).answer).toEqual(['Python', 'py']);
  expect(editorPayload('single_choice', { ...values, answer: 'A' })).toMatchObject({ answer: 'A', options: ['A', 'B'] });
  expect(editorPayload('python', values)).toMatchObject({ starter_code: 'print(input())', samples: [{ input: 'hi', output: 'hi' }], hidden_cases: values.cases });
});

it('restores structured private targets intact, rejects malformed JSON and saves the edited source', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  const target = { value: [2, false] };
  render(<Host initial={{ ...question, kind: 'interactive', interactive: exampleSource, answer: target }} />);
  await user.click(screen.getByText('打开'));
  const html = screen.getByRole('textbox', { name: 'HTML 源码' });
  await user.clear(html);
  await user.type(html, '<p>新题面</p>');
  await user.click(screen.getByRole('tab',{name:'私有判定'}));
  const answer = screen.getByLabelText('私有正确提交值（JSON）');
  expect(answer).toHaveValue(JSON.stringify(target,null,2));
  await user.clear(answer);
  await user.type(answer, 'bad');
  await user.click(screen.getByText('保存题目'));
  expect(await screen.findByText(/须为有效 JSON/)).toBeVisible();
  expect(put).not.toHaveBeenCalled();
  await user.clear(answer);
  await user.type(answer, '0');
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(expect.stringContaining('/teacher/courses/1/questions/q'), expect.objectContaining({
    kind: 'interactive', answer: 0, interactive: { ...exampleSource, html: '<p>新题面</p>' },
  }));
});

it('applies a template only after confirmation and keeps source editable', async () => {
  const user = userEvent.setup();
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<Host initial={{ ...question, kind: 'interactive', interactive: exampleSource, answer: 1 }} />);
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('从示例开始'));
  const template = interactiveExamples[1];
  await user.click(screen.getByRole('combobox', { name: '教学示例' }));
  await user.click(await screen.findByRole('option', { name: template.title }));
  await user.click(screen.getByRole('button', { name: '用此示例编写' }));
  expect(screen.getByLabelText('HTML 源码')).toHaveValue(exampleSource.html);
  await user.click(screen.getByRole('button', { name: '用此示例编写' }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('HTML 源码')).toHaveValue(template.source.html);
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(expect.stringContaining('/teacher/courses/1/questions/q'), expect.objectContaining({
    kind: 'interactive', prompt: template.prompt, answer: template.target, interactive: template.source,
  }));
});

it('blocks a broken ready question, then retains its draft with a visible diagnostic', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  vi.mocked(validation.validateInteractiveSource).mockRejectedValue(new Error('题目未注册 practice.onGetState'));
  const user = userEvent.setup();
  render(<Host initial={{ ...question, kind: 'interactive', status: 'ready', interactive: exampleSource, answer: 1 }} />);
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('保存题目'));
  expect(await screen.findByRole('alert')).toHaveTextContent('onGetState');
  expect(put).not.toHaveBeenCalled();
  await user.click(screen.getByRole('combobox', { name: '状态' }));
  await user.click(await screen.findByRole('option', { name: '待审核' }));
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'draft' }));
  expect(await screen.findByText(/已保存为草稿.*onGetState/)).toBeVisible();
});

it('cancels an in-flight save validation when leaving the class before the API write', async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const validate = vi.mocked(validation.validateInteractiveSource).mockReturnValue(pending);
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  const { unmount } = render(<Host initial={{ ...question, kind: 'interactive', interactive: exampleSource, answer: 1 }} />);
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('保存题目'));
  const signal = validate.mock.calls[0][2];
  unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(); });
  expect(put).not.toHaveBeenCalled();
});

it('loads and saves question difficulty in source metadata', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  render(<Host initial={{ ...question, source: { explanation: '原解析', difficulty: '中' } }} />);
  await user.click(screen.getByText('打开'));
  expect(screen.getByLabelText('难度')).toHaveTextContent('中');
  await user.click(screen.getByLabelText('难度'));
  await user.click(await screen.findByRole('option', { name: '难' }));
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ source: expect.objectContaining({ explanation: '原解析', difficulty: '难' }) }),
  );
});

it('saves python coding_type, usage, reference_solution and runs browser case verification', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  vi.spyOn(pyValidation, 'verifyPythonQuestion').mockResolvedValue({
    ok: true,
    errors: [],
    warnings: [],
    cases: [
      { scope: 'sample', index: 1, status: 'accepted', stdout: '2\n', expected: '2\n', stderr: '' },
      { scope: 'hidden', index: 1, status: 'accepted', stdout: '10\n', expected: '10\n', stderr: '' },
    ],
    starterPassed: 0,
    starterTotal: 2,
  });
  vi.spyOn(pyValidation, 'generateOutputsFromReference').mockResolvedValue({
    samples: [{ input: '1\n', expected_output: '2\n' }],
    hidden: [{ input: '9\n', expected_output: '10\n' }],
  });
  const starter = 'x = int(input())\n# === 填空区 1 开始 ===\ny = 0\n# === 填空区 1 结束 ===\nprint(y)\n';
  const ref = 'x = int(input())\n# === 填空区 1 开始 ===\ny = x + 1\n# === 填空区 1 结束 ===\nprint(y)\n';
  const user = userEvent.setup();
  render(
    <Host
      initial={{
        ...question,
        kind: 'python',
        starter_code: starter,
        answer: { reference_solution: ref },
        samples: [{ input: '1\n', output: '' }],
        hidden_cases: [{ input: '9\n', expected_output: '' }],
        source: { coding_type: 'fill_code', difficulty: '中', usage: 'assessment' },
      }}
    />,
  );
  await user.click(screen.getByText('打开'));
  expect(screen.getByLabelText('编程形式')).toHaveTextContent('程序填空');
  expect(screen.getByLabelText('教学用途')).toHaveTextContent('测验专用');
  expect(screen.getByLabelText('参考答案代码（仅教师可见，用于一键验题）')).toHaveValue(ref);

  await user.click(screen.getByRole('button', { name: /用参考代码填充输出/ }));
  expect(pyValidation.generateOutputsFromReference).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: /一键验证全部用例/ }));
  expect(await screen.findByText(/验题通过：参考代码通过 2 \/ 2 个用例/)).toBeVisible();

  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(
    expect.stringContaining('/teacher/courses/1/questions/q'),
    expect.objectContaining({
      kind: 'python',
      answer: { reference_solution: ref },
      samples: [{ input: '1\n', output: '2\n' }],
      hidden_cases: [{ input: '9\n', expected_output: '10\n' }],
      source: expect.objectContaining({ coding_type: 'fill_code', difficulty: '中', usage: 'assessment' }),
    }),
  );
});

it('batch imports coding dataset JSON via ImportCodingDialog', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    created: 1,
    skipped: 0,
    created_ids: ['c1:question:py-1'],
    skipped_ids: [],
    errors: [],
  });
  const onImported = vi.fn();
  const user = userEvent.setup();
  render(
    <ImportCodingDialog
      open
      courseId={1}
      chapters={[{ id: 6, title: 'Python 语言基础', order_index: 2, owner_id: 1 }]}
      onOpenChange={() => {}}
      onImported={onImported}
    />,
  );
  const input = screen.getByLabelText('编程题 JSON 内容');
  await user.click(input);
  await user.paste(JSON.stringify({ problems: [{ id: 'py-1', title: '测试', prompt: '输出1' }] }));
  await user.click(screen.getByRole('button', { name: /导入为待审草稿/ }));
  expect(post).toHaveBeenCalledWith(
    expect.stringContaining('/teacher/courses/1/questions/import-coding'),
    expect.objectContaining({
      items: [{ id: 'py-1', title: '测试', prompt: '输出1' }],
      skip_existing: true,
    }),
  );
  expect(await screen.findByText(/新增草稿 1 道/)).toBeVisible();
  expect(onImported).toHaveBeenCalledTimes(1);
});

it('parses multi-line JSONL in ImportCodingDialog', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    created: 2,
    skipped: 0,
    created_ids: ['c1:question:j1', 'c1:question:j2'],
    skipped_ids: [],
    errors: [],
  });
  const user = userEvent.setup();
  render(
    <ImportCodingDialog
      open
      courseId={1}
      chapters={[{ id: 6, title: 'Python 语言基础', order_index: 2, owner_id: 1 }]}
      onOpenChange={() => {}}
      onImported={() => {}}
    />,
  );
  const input = screen.getByLabelText('编程题 JSON 内容');
  await user.click(input);
  await user.paste('{"id":"j1","title":"题1","prompt":"p1"}\n{"id":"j2","title":"题2","prompt":"p2"}\n');
  await user.click(screen.getByRole('button', { name: /导入为待审草稿/ }));
  expect(post).toHaveBeenCalledWith(
    expect.stringContaining('/teacher/courses/1/questions/import-coding'),
    expect.objectContaining({
      items: [
        { id: 'j1', title: '题1', prompt: 'p1' },
        { id: 'j2', title: '题2', prompt: 'p2' },
      ],
    }),
  );
  expect(await screen.findByText(/新增草稿 2 道/)).toBeVisible();
});

it('shows and persists 教学用途 for non-python objective questions and hides/strips it for interactive', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  const { unmount } = render(
    <Host
      initial={{
        ...question,
        kind: 'single_choice',
        options: ['A', 'B'],
        answer: 'A',
        source: {},
      }}
    />,
  );
  await user.click(screen.getByText('打开'));
  const usageSelect = screen.getByLabelText('教学用途');
  expect(usageSelect).toHaveTextContent('通用');
  await user.click(usageSelect);
  expect(await screen.findByRole('option', { name: '练习专用' })).toBeVisible();
  await user.click(screen.getByRole('option', { name: '测验专用' }));
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(
    expect.stringContaining('/teacher/courses/1/questions/q'),
    expect.objectContaining({
      kind: 'single_choice',
      source: expect.objectContaining({ usage: 'assessment' }),
    }),
  );
  unmount();

  // Switching to interactive hides 教学用途 and omits source.usage on save
  put.mockClear();
  render(
    <Host
      initial={{
        ...question,
        kind: 'single_choice',
        options: ['A', 'B'],
        answer: 'A',
        source: { usage: 'assessment' },
      }}
    />,
  );
  await user.click(screen.getByText('打开'));
  expect(screen.getByLabelText('教学用途')).toHaveTextContent('测验专用');
  await user.click(screen.getByLabelText('题型'));
  await user.click(await screen.findByRole('option', { name: '交互练习题' }));
  expect(screen.queryByLabelText('教学用途')).not.toBeInTheDocument();
  await user.type(screen.getByRole('textbox', { name: 'HTML 源码' }), '<p>t</p>');
  await user.click(screen.getByRole('tab', { name: '私有判定' }));
  await user.type(screen.getByLabelText('私有正确提交值（JSON）'), '1');
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledTimes(1);
  const sentBody = put.mock.calls[0][1] as { kind: string; source: Record<string, unknown> };
  expect(sentBody.kind).toBe('interactive');
  expect(sentBody.source).not.toHaveProperty('usage');
});

it('displays precise amendment_summary toasts when editing a question in use by a Boss assessment', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({
      amendment_summary: {
        affected_students: 2,
        reopened_students: 2,
        recalculated_students: 0,
        draft_students: 0,
        added_count: 0,
        modified_count: 1,
        removed_count: 0,
      },
    })
    .mockResolvedValueOnce({
      amendment_summary: {
        affected_students: 1,
        reopened_students: 0,
        recalculated_students: 0,
        draft_students: 1,
        added_count: 0,
        modified_count: 1,
        removed_count: 0,
      },
    })
    .mockResolvedValueOnce({
      amendment_summary: {
        affected_students: 0,
        reopened_students: 0,
        recalculated_students: 0,
        draft_students: 0,
        added_count: 0,
        modified_count: 0,
        removed_count: 0,
      },
    });

  const user = userEvent.setup();
  const bossQuestion: Question = {
    ...question,
    kind: 'single_choice',
    options: ['A', 'B'],
    answer: 'A',
    status: 'ready',
    activities: [{ id: 'exam-1', title: '第一章测验', chapter_id: 1, kind: 'assessment' }],
  };

  renderWithToasts(<Host initial={bossQuestion} />);

  // 1) Reopened submitted students
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('保存题目'));
  expect(
    await screen.findByText('测验变更（修改 1 题）：已为 2 名已交卷学生重发变更题（保留未变题答案与成绩）。'),
  ).toBeVisible();

  // 2) Draft-only students
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('保存题目'));
  expect(await screen.findByText('测验变更（修改 1 题）：已同步更新 1 份作答草稿。')).toBeVisible();

  // 3) All-zero summary -> plain save toast
  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('保存题目'));
  expect(await screen.findByText('题目已保存')).toBeVisible();
  expect(put).toHaveBeenCalledTimes(3);
});

it('revises an objective question inline with AI edit without auto-saving until confirmed', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    prompt: '执行 print(len([1, [2, 3], 4])) 的输出是？',
    title: '嵌套列表长度',
    options: ['2', '3', '4', '5'],
    answer: '3',
    explanation: '内层列表算作外层列表的单个元素，因此输出 3。',
    difficulty: '难',
  });
  const put = vi.spyOn(api, 'put').mockResolvedValue({});
  const user = userEvent.setup();
  const singleQ: Question = {
    ...question,
    kind: 'single_choice',
    prompt: '获取列表长度的函数是？',
    title: '获取列表长度的函数是？',
    options: ['len', 'size', 'count', 'length'],
    answer: 'len',
    source: { explanation: '原解析', difficulty: '易' },
  };

  renderWithToasts(<Host initial={singleQ} />);
  await user.click(screen.getByText('打开'));

  const aiInput = screen.getByLabelText('AI 修改要求');
  await user.type(aiInput, '提高难度，改成嵌套列表长度题');
  await user.click(screen.getByRole('button', { name: 'AI 修改' }));

  expect(post).toHaveBeenCalledWith(
    expect.stringContaining('/teacher/courses/1/course-studio/questions/q/ai-edit'),
    expect.objectContaining({
      instruction: '提高难度，改成嵌套列表长度题',
      current: expect.objectContaining({
        prompt: '获取列表长度的函数是？',
        options: ['len', 'size', 'count', 'length'],
        answer: 'len',
      }),
    }),
  );
  // AI edit fills form fields but does NOT auto-save to DB
  expect(put).not.toHaveBeenCalled();
  expect(await screen.findByText('AI 已生成修改，请核对后保存')).toBeVisible();
  expect(screen.getByLabelText('题干')).toHaveValue('执行 print(len([1, [2, 3], 4])) 的输出是？');
  expect(screen.getByLabelText('答案解析（可选）')).toHaveValue('内层列表算作外层列表的单个元素，因此输出 3。');
  expect(screen.getByLabelText('难度')).toHaveTextContent('难');

  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledWith(
    expect.stringContaining('/teacher/courses/1/questions/q'),
    expect.objectContaining({
      prompt: '执行 print(len([1, [2, 3], 4])) 的输出是？',
      options: ['2', '3', '4', '5'],
      answer: '3',
      source: expect.objectContaining({ difficulty: '难' }),
    }),
  );
});
