import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import AssistantPanel from "../src/features/assistant/AssistantPanel.vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import { readingMention } from "../src/features/assistant/conversation";
it('uses the send-button shape for an accessible stop icon and cancels the response', async () => {
  sessionStorage.clear();
  const pinia=createPinia(); setActivePinia(pinia);
  const session=useSession(); session.user={id:9,student_id:'fixture',name:'测试',role:'student'}; session.classroomId=4;
  const get=vi.spyOn(api,'get').mockResolvedValue({available:true,reason:''});
  const post=vi.spyOn(api,'post').mockResolvedValue({id:'stop-test'});
  let signal: AbortSignal | undefined;
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation((_url,init)=>new Promise((_resolve,reject)=>{
    signal=init?.signal as AbortSignal;
    signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true});
  }));
  const wrapper=mount(AssistantPanel,{props:{activityId:'practice',allowed:true,roleName:'教练'},global:{plugins:[pinia]}});
  await flushPromises();
  const sendClasses=wrapper.get('[aria-label="发送"]').classes();
  await wrapper.get('textarea').setValue('问题'); await wrapper.get('form').trigger('submit'); await flushPromises();
  const stop=wrapper.get('[aria-label="停止回复"]');
  expect(stop.classes()).toEqual(sendClasses); expect(stop.text()).toBe(''); expect(stop.find('svg').exists()).toBe(true);
  await stop.trigger('click'); await flushPromises(); expect(signal?.aborted).toBe(true);
  expect(wrapper.find('[aria-label="发送"]').exists()).toBe(true);
  wrapper.unmount(); get.mockRestore(); post.mockRestore(); fetch.mockRestore(); sessionStorage.clear();
});
describe("explicit isolated assistant stream fixture", () => {
  it('sends a frozen state only with an explicit question and retains failed input', async () => {
    sessionStorage.clear();
    const pinia = createPinia(); setActivePinia(pinia);
    const session = useSession(); session.user = { id: 9, student_id: 'fixture', name: '小林', role: 'student' }; session.classroomId = 4;
    const get = vi.spyOn(api, 'get').mockResolvedValue({ available: true, reason: '' });
    const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'state-session' });
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ detail: '测试失败' }), { status: 503 }));
    const wrapper = mount(AssistantPanel, { props: { activityId: 'practice', allowed: true, roleName: '教练', state: { question_id: 'one', answer: 'A' } }, global: { plugins: [pinia] } });
    await flushPromises();
    await wrapper.setProps({ state: { question_id: 'two', answer: 'B' } });
    expect(fetch).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
    await wrapper.get('textarea').setValue('为什么'); await wrapper.get('form').trigger('submit'); await flushPromises();
    const payload = JSON.parse(fetch.mock.calls[0]![1]!.body as string);
    expect(payload.state).toEqual({ question_id: 'two', answer: 'B' });
    expect(payload.expected_revision).toBe(0); expect(payload.client_request_id).toBeTruthy();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('为什么');
    wrapper.unmount(); get.mockRestore(); post.mockRestore(); fetch.mockRestore(); sessionStorage.clear();
  });
  it("keeps overlong questions intact, reports the limit only when exceeded and never sends them", async () => {
    sessionStorage.clear();
    const pinia = createPinia(); setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 9, student_id: "124639931179929", name: "Fixture", role: "student" }; session.classroomId = 4;
    const get = vi.spyOn(api, "get").mockResolvedValue({ available: true, reason: "" });
    const post = vi.spyOn(api, "post"), fetch = vi.spyOn(globalThis, "fetch");
    const wrapper = mount(AssistantPanel, { props: { activityId: "ch1-lesson", allowed: true, roleName: "图书管理员" }, global: { plugins: [pinia] } });
    await flushPromises();
    const input = wrapper.get("textarea"), send = wrapper.get('button[aria-label="发送"]');
    expect(wrapper.find(".assistant-character-count").exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(input.attributes("maxlength")).toBeUndefined();
    expect(send.find("svg").exists()).toBe(true);
    expect(send.text()).toBe("");
    const longQuestion = "问".repeat(2001);
    await input.setValue(longQuestion);
    expect((input.element as HTMLTextAreaElement).value).toBe(longQuestion);
    expect(input.attributes("aria-invalid")).toBe("true");
    expect(wrapper.get('[role="alert"]').text()).toContain("请删减 1 字");
    expect(input.attributes("aria-describedby")).toBe(wrapper.get('[role="alert"]').attributes("id"));
    expect(send.attributes("disabled")).toBeDefined();
    await wrapper.get("form").trigger("submit"); await flushPromises();
    expect(post).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    await input.setValue("问".repeat(2000));
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(send.attributes("disabled")).toBeUndefined();
    await input.setValue("🙂".repeat(2000));
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(send.attributes("disabled")).toBeUndefined();
    wrapper.unmount(); get.mockRestore(); post.mockRestore(); fetch.mockRestore(); sessionStorage.clear();
  });
  it("ignores delayed history from a classroom that has already been left", async () => {
    sessionStorage.clear();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 9, student_id: "124639931179929", name: "Fixture", role: "student" };
    session.classroomId = 4;
    sessionStorage.setItem("assistant:9:4:ch1-lesson", "old-class-history");
    let finishOld!: (value: never) => void;
    const get = vi.spyOn(api, "get").mockImplementation(async path => {
      if (path === "/assistant/status") return { available: true, reason: "" } as never;
      return new Promise(resolve => { finishOld = resolve; });
    });
    const wrapper = mount(AssistantPanel, { props: { activityId: "ch1-lesson", allowed: true, roleName: "图书管理员" }, global: { plugins: [pinia] } });
    await flushPromises();
    session.classroomId = 5;
    await flushPromises();
    finishOld({ messages: [{ role: "assistant", content: "旧班级内容" }] } as never);
    await flushPromises();
    expect(wrapper.text()).not.toContain("旧班级内容");
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe("");
    wrapper.unmount();
    get.mockRestore();
    sessionStorage.clear();
  });
  it("restores history by user, classroom and stable activity ID", async () => {
    sessionStorage.clear();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = { id: 9, student_id: "124639931179929", name: "Fixture", role: "student" };
    session.classroomId = 4;
    sessionStorage.setItem("assistant:9:4:ch1-lesson", "lesson-history");
    sessionStorage.setItem("assistant:9:4:ch1-practice", "practice-history");
    const get = vi.spyOn(api, "get").mockImplementation(async path => {
      if (path === "/assistant/status") return { available: true, reason: "" } as never;
      return { messages: [{ role: "assistant", content: path.endsWith("lesson-history") ? "阅读历史" : "练习历史" }] } as never;
    });
    const post = vi.spyOn(api, "post");
    const wrapper = mount(AssistantPanel, { props: { activityId: "ch1-lesson", allowed: true, roleName: "图书管理员" }, global: { plugins: [pinia] } });
    await flushPromises();
    expect(wrapper.text()).toContain("阅读历史");
    expect(wrapper.text()).not.toContain("练习历史");
    expect(get).toHaveBeenCalledWith("/assistant/sessions/lesson-history");
    expect(get).not.toHaveBeenCalledWith("/assistant/sessions/practice-history");
    expect(post).not.toHaveBeenCalled();
    wrapper.unmount();
    get.mockRestore(); post.mockRestore(); sessionStorage.clear();
  });
  it.each(["activity", "material"])("only posts when asked and renders split SSE for %s context", async (target) => {
    sessionStorage.clear();
    const pinia = createPinia();
    setActivePinia(pinia);
    const session = useSession();
    session.user = {
      id: 9,
      student_id: "124639931179929",
      name: "Fixture",
      role: "student" };
    session.classroomId = 4;
    const get = vi
      .spyOn(api, "get")
      .mockResolvedValue({ available: true, reason: "" });
    const post = vi
      .spyOn(api, "post")
      .mockResolvedValue({ id: "fixture-session" });
    const encoder = new TextEncoder();
    const chunks = [
      'event: meta\ndata: {"request_id":"fixture-request"}\n\nevent: to',
      'ken\ndata: {"text":"先观察"}\n\nevent: token\ndata: {"text":"这一页。"}\n\nevent: references\ndata: {"items":[{"material_id":186,"page_no":42,"title":"真实课程引用"}]}\n\nevent: done\ndata: {"status":"completed"}\n\n',
    ];
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            chunks.forEach((c) => controller.enqueue(encoder.encode(c)));
            controller.close();
          } }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    HTMLElement.prototype.scrollTo = vi.fn();
    const wrapper = mount(AssistantPanel, {
      props: {
        ...(target === "activity" ? { activityId: "ch1-lesson" } : { materialId: 186 }),
        allowed: true,
        pageNo: 42,
        roleName: "镇长 Py" },
      global: { plugins: [pinia] } });
    await flushPromises();
    expect(fetch).not.toHaveBeenCalled();
    await wrapper.find("textarea").setValue("什么是抽象？");
    await wrapper.find("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("/assistant/sessions", {
      classroom_id: 4,
      ...(target === "activity" ? { activity_id: "ch1-lesson" } : { material_id: 186 }) });
    expect(wrapper.text()).toContain("先观察这一页。");
    expect(wrapper.text()).toContain("真实课程引用");
    const reply = wrapper.findAll('article.assistant').at(-1)!;
    expect(reply.find('.assistant-references').exists()).toBe(true);
    expect(reply.html().indexOf('assistant-references')).toBeLessThan(reply.html().indexOf('message-copy'));
    await wrapper.find(".citation").trigger("click");
    expect(wrapper.emitted("cite")?.[0]).toEqual([186, 42]);
    wrapper.unmount();
    get.mockRestore();
    post.mockRestore();
    fetch.mockRestore();
  });
});

it("starts a new conversation only after success, preserves failed drafts and copies assistant Markdown only", async () => {
  sessionStorage.clear();const pinia=createPinia();setActivePinia(pinia);const session=useSession();
  session.user={id:9,student_id:"fixture",name:"小林",role:"student"};session.classroomId=4;
  sessionStorage.setItem('assistant:9:4:lesson','old');
  const get=vi.spyOn(api,'get').mockImplementation(async path => (path==='/assistant/status'?{available:true,reason:''}:{messages:[{role:'user',content:'你好'},{role:'assistant',content:'**先尝试**\n\n1. 读取输入'}]}) as never);
  const post=vi.spyOn(api,'post').mockRejectedValueOnce(new Error('创建失败')).mockResolvedValue({id:'new'});
  const fetch=vi.spyOn(globalThis,'fetch');const writeText=vi.fn().mockResolvedValue(undefined);
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}});
  const wrapper=mount(AssistantPanel,{props:{activityId:'lesson',allowed:true,roleName:'教练'},global:{plugins:[pinia]}});
  try {
    await flushPromises();
    expect(wrapper.get('article.user .message-author').text()).toBe('小林');expect(wrapper.find('article.user [aria-label="复制提问"]').exists()).toBe(true);
    expect(wrapper.find('article.user [aria-label="重试"]').exists()).toBe(false);
    expect(wrapper.get('.assistant-markdown strong').text()).toBe('先尝试');
    await wrapper.get('[aria-label="复制回复"]').trigger('click');await flushPromises();expect(writeText).toHaveBeenCalledWith('**先尝试**\n\n1. 读取输入');
    await wrapper.get('textarea').setValue('保留草稿');await wrapper.get('[aria-label="创建新对话"]').trigger('click');await flushPromises();
    expect(wrapper.text()).toContain('先尝试');expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('保留草稿');expect(sessionStorage.getItem('assistant:9:4:lesson')).toBe('old');
    await wrapper.get('[aria-label="创建新对话"]').trigger('click');await flushPromises();expect(wrapper.findAll('article')).toHaveLength(0);expect(sessionStorage.getItem('assistant:9:4:lesson')).toBe('new');expect(fetch).not.toHaveBeenCalled();
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    wrapper.unmount();get.mockRestore();post.mockRestore();fetch.mockRestore();sessionStorage.clear();
  }
});
it("ignores IME and Shift+Enter and isolates a late new-session response after switching class", async () => {
  sessionStorage.clear();const pinia=createPinia();setActivePinia(pinia);const session=useSession();session.user={id:9,student_id:'fixture',name:'小林',role:'student'};session.classroomId=4;
  const get=vi.spyOn(api,'get').mockResolvedValue({available:true,reason:''});let finish!: (value:never)=>void;
  const post=vi.spyOn(api,'post').mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
  const wrapper=mount(AssistantPanel,{props:{activityId:'lesson',allowed:true,roleName:'教练'},global:{plugins:[pinia]}});await flushPromises();
  const input=wrapper.get('textarea');await input.setValue('问题');await input.trigger('keydown',{key:'Enter',isComposing:true});await input.trigger('keydown',{key:'Enter',shiftKey:true});expect(post).not.toHaveBeenCalled();
  await wrapper.get('[aria-label="创建新对话"]').trigger('click');session.classroomId=5;await flushPromises();finish({id:'old-class'} as never);await flushPromises();expect(sessionStorage.getItem('assistant:9:5:lesson')).toBeNull();expect(sessionStorage.getItem('assistant:9:4:lesson')).toBeNull();
  wrapper.unmount();get.mockRestore();post.mockRestore();sessionStorage.clear();
});

it("does not restore old history over a newly created conversation", async () => {
  sessionStorage.clear();const pinia=createPinia();setActivePinia(pinia);const session=useSession();session.user={id:9,student_id:'fixture',name:'小林',role:'student'};session.classroomId=4;sessionStorage.setItem('assistant:9:4:lesson','old');
  let finish!: (value:never)=>void;const get=vi.spyOn(api,'get').mockImplementation(async path=>path==='/assistant/status'?{available:true,reason:''} as never:new Promise(resolve=>{finish=resolve}));
  const post=vi.spyOn(api,'post').mockResolvedValue({id:'new'});const wrapper=mount(AssistantPanel,{props:{activityId:'lesson',allowed:true,roleName:'教练'},global:{plugins:[pinia]}});await flushPromises();await wrapper.get('[aria-label="创建新对话"]').trigger('click');await flushPromises();finish({messages:[{role:'assistant',content:'旧会话'}]} as never);await flushPromises();expect(wrapper.text()).not.toContain('旧会话');expect(sessionStorage.getItem('assistant:9:4:lesson')).toBe('new');wrapper.unmount();get.mockRestore();post.mockRestore();sessionStorage.clear();
});

describe('assistant versions and ordered citations', () => {
  function mountChat() {
    sessionStorage.clear()
    const pinia = createPinia()
    setActivePinia(pinia)
    const session = useSession()
    session.user = {id:9,student_id:"fixture",name:"小林",role:"student"}
    session.classroomId = 4
    sessionStorage.setItem("assistant:9:4:material:186", "abc")
    return mount(AssistantPanel, {
      props:{materialId:186,allowed:true,roleName:"图书管理员",state:{page_no:5,material_id:186}},
      global:{plugins:[pinia]},
    })
  }

  const previous = [
    {role:"user",content:"最初提问"},
    {role:"assistant",content:"旧回答",answer_id:"original"},
    {role:"user",content:"后续问题"},
    {role:"assistant",content:"后续回答",answer_id:"later"},
  ]
  const history = {id:"abc",revision:2,title:"原始会话",messages:previous,start:0,total:4}
  const status = {available:true,reason:""}
  it('retries the chosen response on its own branch and restores its continuation without generating', async () => {
    const newer = {...history, revision:3, total:2, messages:[previous[0],{
      role:"assistant",content:"新版回答",answer_id:"fresh",
      versions:[{id:"original",following:1},{id:"fresh",following:0}],
    }]}
    const get=vi.spyOn(api,"get").mockResolvedValueOnce(status).mockResolvedValueOnce(history).mockResolvedValueOnce(newer)
    const post=vi.spyOn(api,"post").mockResolvedValue({...history,revision:4})
    const fetch=vi.spyOn(globalThis,"fetch").mockResolvedValue(new Response(
      'event: meta\ndata: {"request_id":"fresh","revision":3}\n\nevent: token\ndata: {"text":"新版回答"}\n\nevent: done\ndata: {"status":"complete"}\n\n'))
    const wrapper=mountChat()
    await flushPromises()
    await wrapper.get("textarea").setValue("未发送的草稿")
    await wrapper.get("article.assistant .retry").trigger("click")
    await flushPromises()
    const sent=JSON.parse(String(fetch.mock.calls[0]![1]!.body))
    expect(sent.retry_of).toBe("original")
    expect(sent.expected_revision).toBe(2)
    expect(sent.state).toBeUndefined()
    expect(JSON.stringify(sent)).not.toContain("未发送的草稿")
    expect(wrapper.findAll("article.user")).toHaveLength(1)
    expect(wrapper.text()).toContain("新版回答")
    expect(wrapper.text()).not.toContain("后续问题")
    await wrapper.get(".branch-note button").trigger("click")
    await flushPromises()
    expect(wrapper.text()).toContain("后续回答")
    expect((wrapper.get("textarea").element as HTMLTextAreaElement).value).toBe("未发送的草稿")
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith("/assistant/sessions/abc/version",expect.objectContaining({selected:"original",expected_revision:3}))
    wrapper.unmount();get.mockRestore();post.mockRestore();fetch.mockRestore();sessionStorage.clear()
  })
  it('restores both the old reply and the rest of the transcript after stopping', async () => {
    vi.spyOn(api,"get").mockResolvedValueOnce(status).mockResolvedValueOnce(history)
    vi.spyOn(globalThis,"fetch").mockImplementation((_url,init)=>new Promise((_resolve,reject)=>{
      init?.signal?.addEventListener("abort",()=>reject(new DOMException("stopped","AbortError")))
    }))
    const wrapper=mountChat()
    await flushPromises()
    await wrapper.get(".retry").trigger("click")
    await flushPromises()
    expect(wrapper.text()).not.toContain("旧回答")
    expect(wrapper.text()).not.toContain("后续回答")
    await wrapper.get('[aria-label="停止回复"]').trigger("click")
    await flushPromises()
    expect(wrapper.text()).toContain("旧回答")
    expect(wrapper.text()).toContain("后续回答")
    wrapper.unmount();sessionStorage.clear()
  })
  it('inserts a page at the caret and sends only its identifiers in the ordered parts',async()=>{
    vi.spyOn(api,"get").mockResolvedValueOnce(status).mockResolvedValueOnce(history)
    const fetch=vi.spyOn(globalThis,"fetch").mockResolvedValue(new Response(
      'event: meta\ndata: {"request_id":"new","revision":3}\n\nevent: done\ndata: {"status":"complete"}\n\n'))
    const wrapper=mountChat()
    await flushPromises()
    const area=wrapper.get('textarea')
    await area.setValue("请解释的例子")
    ;(area.element as HTMLTextAreaElement).setSelectionRange(3,3)
    await wrapper.get(".current-ref").trigger("click")
    await flushPromises()
    expect(wrapper.get(".rich .ref-block").text()).toBe("第 5 页")
    await wrapper.get("form").trigger("submit")
    await flushPromises()
    const sent=JSON.parse(String(fetch.mock.calls[0]![1]!.body))
    expect(sent.parts).toEqual(["请解释",{type:"page",material_id:186,page_no:5},"的例子"])
    wrapper.unmount();sessionStorage.clear()
  })

  it("quotes an existing reply and keeps undo local to the conversation", async () => {
    vi.spyOn(api, "get").mockResolvedValueOnce(status).mockResolvedValueOnce(history)
    const post = vi.spyOn(api, "post").mockResolvedValue({id:"another"})
    const wrapper = mountChat()
    await flushPromises()
    await wrapper.get('[title="引用回复到输入框"]').trigger("click")
    await flushPromises()
    expect(wrapper.get(".rich .reply").text()).toContain("旧回答")
    expect(wrapper.get(".ask-tag").text()).toBe("换个说法")
    await wrapper.get(".hide-tips").trigger("click")
    expect(wrapper.find(".ask-row").exists()).toBe(false)
    await wrapper.get(".show-suggestions").trigger("click")
    expect(wrapper.findAll(".ask-tag")).toHaveLength(3)
    await wrapper.get(".clear-draft").trigger("click")
    expect(wrapper.find(".undo-clear").exists()).toBe(true)
    expect(post).not.toHaveBeenCalled()
    await wrapper.get('[aria-label="创建新对话"]').trigger("click")
    await flushPromises()
    expect(wrapper.find(".undo-clear").exists()).toBe(false)
    expect(wrapper.find(".ref-block").exists()).toBe(false)
    wrapper.unmount()
    sessionStorage.clear()
  })

  it("refreshes the quoted attempt in place after an inline exercise is resubmitted", async () => {
    vi.spyOn(api, "get").mockResolvedValueOnce(status).mockResolvedValueOnce(history)
    const wrapper = mountChat()
    await flushPromises()
    const ref = {inline:{chapter_id:3, inserted_page_id:31, question_id:"q"},question_id:"q",page_no:5}
    const source = {type:"answer" as const, label:"我的作答", ...ref}
    await wrapper.vm.setComposerDraft({sources:[
      {type:"question",label:"随堂练习·第 1 题",detail:"抽象",...ref},
      {...source,attempt_id:"first",detail:"甲",outcome:"wrong"},
    ]})
    expect(wrapper.get(".ask-tag").text()).toBe("分析错因")
    await wrapper.vm.setComposerDraft({sources:[{...source,attempt_id:"second",detail:"乙",outcome:"correct"}]})
    await flushPromises()
    expect(wrapper.get(".ask-tag").text()).toBe("讲讲依据")
    expect(wrapper.findAll(".rich .answer")).toHaveLength(1)
    expect(wrapper.get(".rich .answer").attributes("title")).toContain("乙")
    wrapper.unmount()
    sessionStorage.clear()
  })

  it("keeps selected passages in order and leaves handwritten follow-ups alone", async () => {
    vi.spyOn(api, "get").mockResolvedValueOnce(status).mockResolvedValueOnce(history)
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      'event: meta\ndata: {"request_id":"multi","revision":3}\n\nevent: done\ndata: {"status":"complete"}\n\n'))
    const wrapper = mountChat()
    await flushPromises()
    const quotes = ["下珠", "上珠", "进位"].map((text, i) =>
      readingMention({source:"transcript",page_no:5,text,start_offset:i * 3,end_offset:i * 3 + 2}))
    for (const quote of quotes.slice(0, 2)) await wrapper.vm.setComposerDraft({sources:[quote]})
    await flushPromises()
    await wrapper.findAll(".ask-tag")[1]!.trigger("click")
    expect(wrapper.get(".rich").text()).toContain("举个生活中的例子")
    const before = wrapper.get(".rich").text()
    await wrapper.get(".clear-draft").trigger("click")
    expect(wrapper.find(".ask-row").exists()).toBe(false)
    expect(wrapper.text()).toContain("旧回答")
    await wrapper.get(".undo-clear").trigger("click")
    await flushPromises()
    expect(wrapper.get(".rich").text()).toBe(before)
    expect(wrapper.get('.ask-tag[aria-pressed="true"]').text()).toBe("举个例子")
    const box = wrapper.get(".rich")
    box.element.append(document.createTextNode("请用加法。"))
    await box.trigger("input")
    await wrapper.vm.setComposerDraft({sources:quotes.slice(2)})
    await flushPromises()
    expect(wrapper.find(".ask-row").exists()).toBe(false)
    expect(wrapper.get(".rich").text()).toContain("请用加法。")
    expect(fetch).not.toHaveBeenCalled()
    await wrapper.get("form").trigger("submit")
    await flushPromises()
    const sent = JSON.parse(String(fetch.mock.calls[0]![1]!.body))
    expect(sent.parts.filter((p:unknown) => typeof p !== "string")).toEqual(
      quotes.map(q => ({type:"quote",page_no:5,quote:q.quote})))
    expect(sent.state).toEqual({material_id:186,page_no:5})
    wrapper.unmount()
    sessionStorage.clear()
  })

  it("binds review suggestions to the current practice item and resolves false, code and feedback separately", async () => {
    sessionStorage.clear()
    const pinia = createPinia()
    setActivePinia(pinia)
    const session = useSession()
    session.user = {id:9,student_id:"fixture",name:"小林",role:"student"}
    session.classroomId = 4
    vi.spyOn(api, "get").mockResolvedValue(status)
    const post = vi.spyOn(api, "post").mockResolvedValue({id:"review"})
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      'event: meta\ndata: {"request_id":"python","revision":1}\n\nevent: done\ndata: {"status":"complete"}\n\n'))
    const wrapper = mount(AssistantPanel, {props:{activityId:"practice",allowed:true,roleName:"教授",
      state:{question_id:"q8", answer:false, code:""}, questionNumber:8},global:{plugins:[pinia]}})
    await flushPromises()
    const review = {id:"q8",title:"计算的本质",programming:false,correct:false,submissionId:"s8",feedback:"",wrongOutput:false}
    await wrapper.vm.setComposerDraft({review})
    await flushPromises()
    expect(wrapper.get(".rich").text()).toContain("第 8 题")
    expect(wrapper.get(".rich .answer").attributes("title")).toContain("错误")
    expect(wrapper.get(".ask-tag").text()).toBe("分析错因")
    await wrapper.get(".rich .answer .remove-token").trigger("click")
    expect(wrapper.get(".ask-tag").text()).toBe("给个提示")
    await wrapper.get(".clear-draft").trigger("click")
    await wrapper.vm.setComposerDraft({review:{...review,correct:true}})
    await flushPromises()
    expect(wrapper.get(".ask-tag").text()).toBe("讲讲依据")
    expect(wrapper.find(".undo-clear").exists()).toBe(false)
    await wrapper.setProps({state:{question_id:"q9",code:"print(n)"},questionNumber:9})
    await flushPromises()
    expect(wrapper.find(".rich .ref-block").exists()).toBe(false)
    await wrapper.vm.setComposerDraft({review:{...review,id:"q9",programming:true,submissionId:"s9",feedback:"变量未定义"}})
    await flushPromises()
    expect(wrapper.get(".ask-tag").text()).toBe("定位报错")
    expect(wrapper.get(".rich .error").attributes("title")).toContain("变量未定义")
    expect(post).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    await wrapper.get("form").trigger("submit")
    await flushPromises()
    const sent = JSON.parse(String(fetch.mock.calls[0]![1]!.body))
    expect(sent.parts.filter((p:unknown) => typeof p !== "string")).toEqual([
      {type:"question",question_id:"q9"}, {type:"code",question_id:"q9"}, {type:"error",question_id:"q9",submission_id:"s9"},
    ])
    expect(sent.state).toEqual({question_id:"q9",code:"print(n)"})
    wrapper.unmount()
    sessionStorage.clear()
  })
})
