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

it('batch imports coding dataset JSON and multi-line JSONL via ImportCodingDialog', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      created: 1,
      skipped: 0,
      created_ids: ['c1:question:py-1'],
      skipped_ids: [],
      errors: [],
    })
    .mockResolvedValueOnce({
      created: 2,
      skipped: 0,
      created_ids: ['c1:question:j1', 'c1:question:j2'],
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
  expect(post).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining('/teacher/courses/1/questions/import-coding'),
    expect.objectContaining({
      items: [{ id: 'py-1', title: '测试', prompt: '输出1' }],
      skip_existing: true,
    }),
  );
  expect(await screen.findByText(/新增草稿 1 道/)).toBeVisible();
  expect(onImported).toHaveBeenCalledTimes(1);

  await user.clear(input);
  await user.click(input);
  await user.paste('{"id":"j1","title":"题1","prompt":"p1"}\n{"id":"j2","title":"题2","prompt":"p2"}\n');
  await user.click(screen.getByRole('button', { name: /导入为待审草稿/ }));
  expect(post).toHaveBeenNthCalledWith(
    2,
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

it('shows and persists 教学用途 for non-python objective questions, normalizes legacy usage to 通用, and hides/strips it for interactive', async () => {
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
  expect(await screen.findByRole('option', { name: '通用' })).toBeVisible();
  expect(screen.getByRole('option', { name: '测验专用' })).toBeVisible();
  expect(screen.queryByRole('option', { name: '练习专用' })).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: '随堂专用' })).not.toBeInTheDocument();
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

  // Legacy usage ("practice" / "inserted_page") normalizes to 通用 and omits source.usage on save
  put.mockClear();
  const legacyHost = render(
    <Host
      initial={{
        ...question,
        kind: 'single_choice',
        options: ['A', 'B'],
        answer: 'A',
        source: { usage: 'practice' },
      }}
    />,
  );
  await user.click(screen.getByText('打开'));
  expect(screen.getByLabelText('教学用途')).toHaveTextContent('通用');
  await user.click(screen.getByText('保存题目'));
  expect(put).toHaveBeenCalledTimes(1);
  expect((put.mock.calls[0][1] as { source: Record<string, unknown> }).source).not.toHaveProperty('usage');
  legacyHost.unmount();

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

it('displays amendment_summary toast when editing a question in use by a Boss assessment', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValueOnce({
    amendment_summary: {
      affected_students: 2,
      reopened_students: 2,
      recalculated_students: 0,
      draft_students: 0,
      added_count: 0,
      modified_count: 1,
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

  await user.click(screen.getByText('打开'));
  await user.click(screen.getByText('保存题目'));
  expect(
    await screen.findByText('测验变更（修改 1 题）：已为 2 名已交卷学生重发变更题（保留未变题答案与成绩）。'),
  ).toBeVisible();
  expect(put).toHaveBeenCalledTimes(1);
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

it('loads all chapter knowledge points without pager, pins selected KPs to top, filters by keyword, and softens boolean false selection', async () => {
  const allPoints = Array.from({ length: 15 }, (_, idx) => ({
    id: 100 + idx + 1,
    chapter_id: 17,
    title: idx === 12 ? '第13个关键知识点' : `章节知识点 ${idx + 1}`,
    content: {},
    owner_id: 1,
  }));
  const get = vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path.includes('/knowledge-points?')) {
      return { page: 1, total: allPoints.length, items: allPoints };
    }
    if (path.includes('/knowledge-point-labels?')) {
      return [allPoints[12]];
    }
    return [];
  });

  function BoolHost() {
    const editor = useQuestionEditor(1, () => {});
    return (
      <>
        <button
          onClick={() =>
            editor.edit({
              ...question,
              kind: 'boolean',
              options: [],
              answer: false,
              chapter_ids: [17],
              knowledge_point_ids: [113],
            })
          }
        >
          打开判断题
        </button>
        <QuestionDialog
          editor={editor}
          courseId={1}
          course={{ data: { chapters: [{ id: 17, title: '第1章 基础', order_index: 1, owner_id: 1 }] } }}
          materials={{ data: [] }}
        />
      </>
    );
  }

  const user = userEvent.setup();
  render(<BoolHost />);
  await user.click(screen.getByText('打开判断题'));

  // Softened boolean "错误" selected styling
  const falseBtn = screen.getByRole('button', { name: '错误' });
  expect(falseBtn).toHaveAttribute('aria-pressed', 'true');
  expect(falseBtn.className).toContain('bg-rose-50');
  expect(falseBtn.className).toContain('text-rose-700');
  expect(falseBtn.className).toContain('border-rose-300');
  expect(falseBtn.className).not.toContain('bg-rose-600');

  // Knowledge point picker fetches all KPs with size=100, has no pager, and pins selected #13 to top
  const pinnedCheckbox = await screen.findByRole('checkbox', { name: '第13个关键知识点' });
  expect(pinnedCheckbox).toBeChecked();
  expect(get).toHaveBeenCalledWith(expect.stringContaining('size=100'), expect.any(AbortSignal));
  expect(screen.queryByLabelText('每页条数')).not.toBeInTheDocument();

  const checkboxes = screen.getAllByRole('checkbox').filter((el) => el.getAttribute('aria-label') !== '关联第1章 基础');
  expect(checkboxes).toHaveLength(15);
  expect(checkboxes[0]).toBeChecked();
  expect(checkboxes[0]).toBe(pinnedCheckbox);

  // Keyword search filters the list and can be cleared
  const searchInput = screen.getByLabelText('搜索知识点');
  await user.type(searchInput, '知识点 15');
  expect(screen.getByRole('checkbox', { name: '章节知识点 15' })).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: '第13个关键知识点' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '清空知识点搜索' }));
  expect(screen.getByRole('checkbox', { name: '第13个关键知识点' })).toBeVisible();
});

it('resets KnowledgePointPicker scrollTop to 0 when searching with overflowing results or changing chapters', async () => {
  const ch1Points = [
    ...Array.from({ length: 12 }, (_, idx) => ({
      id: 200 + idx + 1,
      chapter_id: 17,
      title: `计算思维要点 ${idx + 1}`,
      content: {},
      owner_id: 1,
    })),
    ...Array.from({ length: 8 }, (_, idx) => ({
      id: 300 + idx + 1,
      chapter_id: 17,
      title: `其他基础概念 ${idx + 1}`,
      content: {},
      owner_id: 1,
    })),
  ];
  const ch2Points = Array.from({ length: 10 }, (_, idx) => ({
    id: 400 + idx + 1,
    chapter_id: 18,
    title: `第二章变量要点 ${idx + 1}`,
    content: {},
    owner_id: 1,
  }));

  vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path.includes('chapter_id=17')) {
      return { page: 1, total: ch1Points.length, items: ch1Points };
    }
    if (path.includes('chapter_id=18')) {
      return { page: 1, total: ch2Points.length, items: ch2Points };
    }
    return [];
  });

  function ScrollHost() {
    const editor = useQuestionEditor(1, () => {});
    return (
      <>
        <button
          onClick={() =>
            editor.edit({
              ...question,
              kind: 'single_choice',
              options: ['A', 'B'],
              answer: 'A',
              chapter_ids: [17],
              knowledge_point_ids: [],
            })
          }
        >
          打开滚动测试
        </button>
        <QuestionDialog
          editor={editor}
          courseId={1}
          course={{
            data: {
              chapters: [
                { id: 17, title: '第一章：计算工具与计算思维', order_index: 1, owner_id: 1 },
                { id: 18, title: '第二章：Python 基础', order_index: 2, owner_id: 1 },
              ],
            },
          }}
          materials={{ data: [] }}
        />
      </>
    );
  }

  const user = userEvent.setup();
  render(<ScrollHost />);
  await user.click(screen.getByText('打开滚动测试'));
  expect(await screen.findByRole('checkbox', { name: '计算思维要点 1' })).toBeVisible();

  const viewport = screen.getByRole('region', { name: '知识点' });
  Object.defineProperty(viewport, 'clientHeight', { value: 200, configurable: true });
  Object.defineProperty(viewport, 'scrollHeight', { value: 520, configurable: true });

  // Simulate scrolling to the bottom and searching "计算" (12 matches, still exceeding one screen)
  viewport.scrollTop = 259;
  expect(viewport.scrollTop).toBe(259);

  const searchInput = screen.getByLabelText('搜索知识点');
  await user.type(searchInput, '计算');
  expect(screen.getByRole('checkbox', { name: '计算思维要点 12' })).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: '其他基础概念 1' })).not.toBeInTheDocument();
  expect(viewport.scrollTop).toBe(0);

  // Scroll down again, then clear search -> resets back to top
  viewport.scrollTop = 180;
  await user.click(screen.getByRole('button', { name: '清空知识点搜索' }));
  expect(viewport.scrollTop).toBe(0);

  // Scroll down again, then toggle chapter checkbox -> resets back to top
  viewport.scrollTop = 210;
  await user.click(screen.getByRole('checkbox', { name: '关联第一章：计算工具与计算思维' }));
  expect(viewport.scrollTop).toBe(0);

  // Switch to chapter 2 -> renders at top (scrollTop = 0)
  await user.click(screen.getByRole('button', { name: '第二章：Python 基础' }));
  expect(await screen.findByRole('checkbox', { name: '第二章变量要点 1' })).toBeVisible();
  expect(screen.getByRole('region', { name: '知识点' }).scrollTop).toBe(0);
});

it('deduplicates chapter prefixes in ImportCodingDialog fallback chapter selector', async () => {
  const user = userEvent.setup();
  render(
    <ImportCodingDialog
      open
      courseId={1}
      chapters={[
        { id: 5, title: '第一章：计算工具与计算思维', order_index: 1, owner_id: 1 },
        { id: 6, title: 'Python 语言基础', order_index: 2, owner_id: 1 },
      ]}
      onOpenChange={() => {}}
      onImported={() => {}}
    />,
  );

  await user.click(screen.getByRole('combobox', { name: /兜底章节/ }));
  expect(await screen.findByRole('option', { name: '第一章：计算工具与计算思维' })).toBeVisible();
  expect(screen.getByRole('option', { name: '第 2 章 · Python 语言基础' })).toBeVisible();
  expect(screen.queryByRole('option', { name: /第 1 章 · 第一章/ })).not.toBeInTheDocument();
});
