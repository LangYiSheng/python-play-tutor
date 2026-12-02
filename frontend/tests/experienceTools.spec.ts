import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import DeveloperWorkspace from '../src/features/developer/DeveloperWorkspace.vue';
import { useSession } from '../src/shared/session';
import { api } from '../src/shared/api';

let wrapper: VueWrapper | undefined;
const overview = {
  current_chapter_id: 179,
  player: { map_key: 'town_hub', tile_x: 28, tile_y: 38, direction: 'up' },
  chapters: [
    { id: 179, order_index: 1, title: '第一章', available: true, status: 'published', unlocked: true, required_done: 0, required_total: 2, completed: false },
    { id: 180, order_index: 2, title: '第二章', available: true, status: 'published', unlocked: false, required_done: 0, required_total: 1, completed: false },
  ],
  materials: [],
  activities: [{ id: 'practice', chapter_id: 179, title: '练习', kind: 'practice', published: true, questions: 3 }],
  checkpoints: [],
};
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([new DOMRect(20, 20, 140, 34)] as unknown as DOMRectList);
  setActivePinia(createPinia());
  const session = useSession();
  session.user = { id: 7, name: '学生', student_id: '7', role: 'student', dev_tools_enabled: true };
  session.classroomId = 2;
  session.classes = [{ id: 2, name: '体验班', teacher_id: 10 }];
  api.setToken('fixture-experience');
  vi.spyOn(api, 'get').mockResolvedValue(overview);
});
afterEach(() => { wrapper?.unmount(); wrapper = undefined; vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear(); });
async function tool(tab = 'content') {
  wrapper = mount(DeveloperWorkspace);
  await flushPromises();
  if (tab !== 'stage') {
    await wrapper.get(`#developer-tab-${tab}`).trigger('click');
    await flushPromises();
  }
  return wrapper;
}

async function choose(w: VueWrapper, selector: string, label: string) {
  const trigger = w.get(selector);
  await trigger.trigger('click');
  const options = w.get(`[id="${trigger.attributes('aria-controls')}"]`).findAll('[role="option"]');
  expect(options.map(option => option.text())).toContain(label);
  await options.find(option => option.text() === label)!.trigger('click');
}

it('opens an authorized activity at the requested question without marking progress', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ workspace: { kind: 'practice', activity_id: 'practice', question_no: 2 } });
  const session = useSession(), navigate = vi.spyOn(session, 'navigate');
  const w = await tool('content');
  await choose(w, '#developer-activity', '练习');
  await w.get('#developer-question').setValue('2');
  await w.findAll('button').find(b => b.text() === '打开活动')!.trigger('click');
  await flushPromises();
  expect(post).toHaveBeenCalledExactlyOnceWith('/dev/experience/open', { classroom_id: 2, kind: 'activity', target: 'practice', page_no: 1, question_no: 2, video_time: 0 });
  expect(navigate).toHaveBeenCalledWith({ kind: 'practice', activity_id: 'practice', question_no: 2 });
});

it('ignores a late content response after switching account', async () => {
  let finish!: (value: unknown) => void;
  vi.spyOn(api, 'post').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const session = useSession(), navigate = vi.spyOn(session, 'navigate');
  const w = await tool('content');
  await choose(w, '#developer-activity', '练习');
  await w.findAll('button').find(b => b.text() === '打开活动')!.trigger('click');
  session.user = { ...session.user!, id: 8 };
  await flushPromises();
  finish({ workspace: { kind: 'practice', activity_id: 'practice' } });
  await flushPromises();
  expect(navigate).not.toHaveBeenCalled();
});

it('jumps directly to a locked chapter and warps to town landmarks from stage control', async () => {
  const session = useSession();
  const restart = vi.spyOn(session, 'restartCurrentClassroom').mockResolvedValue(true);
  const open = vi.spyOn(session, 'open');
  const w = await tool('stage');
  const rows = w.findAll('.developer-stage-row');
  expect(rows).toHaveLength(2);
  await rows[1]!.findAll('button').find(b => b.text().includes('直达此章'))!.trigger('click');
  await flushPromises();
  expect(restart).toHaveBeenCalledWith({
    path: '/dev/experience/chapter',
    body: { classroom_id: 2, chapter_id: 180, landmark: 'south_gate' },
  });
  expect(open).toHaveBeenCalledWith(null);

  await w.findAll('.developer-warp-card').find(b => b.text().includes('小镇图书馆'))!.trigger('click');
  await flushPromises();
  expect(restart).toHaveBeenCalledWith({
    path: '/dev/experience/warp',
    body: { classroom_id: 2, landmark: 'library' },
  });
});

it('resets a single chapter from stage control after inline confirmation', async () => {
  const session = useSession();
  const restart = vi.spyOn(session, 'restartCurrentClassroom').mockResolvedValue(true);
  const w = await tool('stage');
  await w.findAll('.developer-stage-row')[0]!.findAll('button').find(b => b.text().includes('重置本章'))!.trigger('click');
  expect(restart).not.toHaveBeenCalled();
  await w.get('.developer-confirm .town-primary').trigger('click');
  await flushPromises();
  expect(restart).toHaveBeenCalledWith({
    path: '/dev/experience/reset-chapters',
    body: { classroom_id: 2, chapter_ids: [179] },
  });
});
