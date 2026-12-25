<template>
  <section
    class="assistant-panel assistant-conversation chat-lab"
    :class="{ 'quote-chat': !!reader }"
    :aria-label="roleName + '助教'"
  >
    <div class="chat-stage">
      <header ref="header" class="conv-toolbar">
        <button
          ref="titleButton"
          class="title-btn"
          :title="title + ' · 切换对话'"
          aria-haspopup="dialog"
          :aria-expanded="drawer"
          :disabled="locked || !allowed || !available"
          @click="drawer = !drawer"
        >
          <CharacterSprite :sprite="sprite" /><b>{{ title || roleName }}</b
          ><ChevronDown />
        </button>
        <button
          class="new"
          aria-label="创建新对话"
          title="创建新对话"
          :disabled="locked || !allowed || !available"
          @click="newConversation"
        >
          <MessageSquarePlus /><span>新对话</span>
        </button>
        <ConversationMenu
          v-if="drawer"
          :target="createSessionPayload()"
          :page="state?.page_no ?? pageNo"
          :question="state?.question_id"
          :current="activeId"
          @choose="choose"
          @close="dismiss"
        />
      </header>
      <div
        ref="history"
        class="feed chat-history"
        role="log"
        aria-label="助教会话记录"
        aria-live="off"
        @scroll.passive="moved"
      >
        <div v-if="!messages.length" class="welcome">
          <img v-if="characterImage" :src="characterImage" alt="" />
          <h3>{{ practice ? "哪一步没有想通？" : "想聊聊这页课件吗？" }}</h3>
          <p>{{ practice ? "可以带上你的尝试，一起找个突破口。" : "划选讲稿，或输入 @ 引用课件和知识点。" }}</p>
          <button v-for="hint of question ? [] : hints" :key="hint" :disabled="!available || !allowed" @click="useHint(hint)">
            {{ hint }}<ArrowUpRight />
          </button>
        </div>
        <button v-if="start" class="load-turns" :disabled="locked || paging" @click="page(true)">查看更早的消息</button>
        <article
          v-for="(item, index) in messages"
          :key="item.answer_id || activeId + ':' + (start + index)"
          :data-row="start + index"
          class="exchange"
          :class="item.role"
        >
          <div v-if="item.role === 'user'" class="question-msg">
            <span class="message-author assistant-sr-only">{{ session.user?.name || "我" }}</span>
            <div class="sent user-message">
              <blockquote v-if="item.quote">
                <button type="button" class="revisit-quote" @click="reader?.goToQuote(item.quote)">
                  <GameIcon name="book" />第 {{ item.quote.page_no }} 页 · {{ quoteLabels[item.quote.source] }}
                </button>
                <div>{{ item.quote.text }}</div>
              </blockquote>
              <template v-for="(x, k) in item.parts ?? [item.text]" :key="k"
                ><template v-if="typeof x === 'string'">{{ x }}</template
                ><button
                  v-else
                  class="ref-block"
                  :class="x.type"
                  :title="x.label + ' · ' + x.detail"
                  @click="navigate(x)"
                >
                  <GameIcon :name="glyph[x.type]" /><span>{{ display(x) }}</span>
                </button></template
              >
            </div>
            <div class="msg-actions">
              <button aria-label="复制提问" title="复制提问" @click="copyReply(item.parts ? plain(item.parts) : item.text, index)">
                <Check v-if="copiedIndex === index" /><Copy v-else />
              </button>
            </div>
          </div>
          <div v-else class="answer-msg" :aria-busy="live(index)">
            <div class="author message-author">
              <CharacterSprite :sprite="sprite" /><b>{{ roleName }}</b>
              <small v-if="live(index)" class="anim assistant-phase" role="status">{{ phase }}</small>
              <time v-else-if="item.created_at">{{ new Date(item.created_at).toTimeString().slice(0, 5) }}</time>
            </div>
            <AssistantProgress v-if="item.steps?.length" :steps="item.steps" :live="live(index)" />
            <AssistantMarkdown v-if="item.text" :text="item.text" />
            <p v-if="!live(index) && !item.text" class="halted">
              {{ item.status === "cancelled" ? "已停止回复" : "本次回复未完成" }}
            </p>
            <div v-if="item.references?.length" class="assistant-references sources">
              <span>参考</span>
              <button
                v-for="source of item.references"
                :key="source.material_id + '-' + source.page_no"
                class="citation"
                :title="source.title"
                @click="emit('cite', source.material_id, source.page_no)"
              >
                <GameIcon name="book" /><span
                  >第 {{ source.page_no }} 页<span class="assistant-sr-only">{{ source.title }}</span></span
                ><ArrowUpRight />
              </button>
            </div>
            <div v-if="!live(index)" class="msg-actions answer-actions">
              <button
                v-if="item.text"
                class="message-copy"
                :aria-label="copiedIndex === index ? '已复制回复' : '复制回复'"
                @click="copyReply(item.text, index)"
              >
                <Check v-if="copiedIndex === index" /><Copy v-else />{{ copiedIndex === index ? "已复制" : "复制" }}
              </button>
              <button
                v-if="item.answer_id && item.text"
                :disabled="locked"
                title="引用回复到输入框"
                @mousedown.prevent
                @click="citeReply(item)"
              >
                <Quote />引用
              </button>
              <button
                v-if="item.answer_id"
                class="retry"
                aria-label="重试"
                :disabled="locked"
                title="从这条提问重新回答，后续对话保留在原版"
                @click="send(index)"
              >
                <RotateCw />重试
              </button>
              <div v-if="item.versions?.length" class="variants" role="group" aria-label="回复版本">
                <button
                  aria-label="上一版回复"
                  :disabled="locked || version(item) === 0"
                  @click="pick(item, index, version(item) - 1)"
                >
                  <ChevronLeft />
                </button>
                <span aria-live="polite">{{ version(item) + 1 }} / {{ item.versions.length }}</span>
                <button
                  aria-label="下一版回复"
                  :disabled="locked || version(item) === item.versions.length - 1"
                  @click="pick(item, index, version(item) + 1)"
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
            <div v-if="prior && index === messages.length - 1" class="branch-note">
              <span
                >{{ prior.index === 0 ? "原版" : "第 " + (prior.index + 1) + " 版" }}保留了后续
                {{ prior.count }} 轮对话</span
              >
              <button :disabled="locked" @click="pick(item, index, prior.index)"><CornerUpLeft />切回查看</button>
            </div>
          </div>
        </article>
        <button v-if="end < total" class="load-turns" :disabled="locked || paging" @click="page(false)">
          查看后续消息
        </button>
      </div>
      <div class="bottom">
        <button v-if="!pinEnd && total && !busy" class="to-bottom" @click="tail">
          <GameIcon name="arrowDown" />最新消息
        </button>
        <p v-if="!allowed" class="assistant-service-notice" role="status">本活动未开放助教，可以继续独立学习。</p>
        <div v-else-if="active && !checkingStatus && !available" class="assistant-service-notice" role="status">
          <span>{{ unavailable || "助教暂不可用，可以继续阅读或练习。" }}</span>
          <button type="button" class="assistant-retry" aria-label="重试连接助教" @click="retryHydration">重试</button>
        </div>
        <div v-else-if="active && !checkingStatus && historyLoadFailed" class="assistant-service-notice" role="status">
          <span>历史会话暂时无法加载，可重试恢复或创建新对话。</span>
          <button type="button" class="assistant-retry" aria-label="重试恢复历史会话" @click="retryHydration">
            重试
          </button>
        </div>
        <p v-if="roleChanged" class="assistant-service-notice">角色设置已更新，开启新对话后生效。</p>
        <div v-if="options.length && !hidden" class="ask-row" role="group" aria-label="推荐问法">
          <button v-for="(tip, i) in options" :key="tip.name" type="button" class="ask-tag"
            :disabled="locked" :aria-pressed="choice === i" :title="plain(tip.body)"
            @mousedown.prevent @click="apply(sources, i)">
            <component :is="tip.icon" />{{ tip.name }}
          </button>
          <button type="button" class="hide-tips" aria-label="收起推荐问法" title="收起推荐问法" @click="hidden = true">
            <GameIcon name="close" />
          </button>
        </div>
        <AssistantComposer
          ref="editor"
          :text="question"
          :role="roleName"
          :input-id="inputId"
          :disabled="(active && !checkingStatus && !available) || !allowed || startingConversation"
          :busy="busy"
          :retrying="retrying"
          :here="here"
          :practice="practice"
          :extras="extras"
          :shortcut="shortcut"
          :sources="sources"
          :can-suggest="canSuggest"
          :can-undo="!!cleared"
          :show-more="hidden && !!options.length"
          @attach="attach"
          @clear="clear"
          @undo="undo"
          @more="hidden = false"
          :catalog="catalog"
          :loading="loadingRefs"
          @change="change"
          @navigate="navigate"
          @load="loadCatalog"
          @send="send()"
          @stop="cancel"
        />
      </div>
    </div>
  </section>
</template>
<script lang="ts">
import { api } from "../../shared/api";

let inFlightAssistantStatus: {
  identityKey: string;
  promise: Promise<{ available: boolean; reason: string }>;
} | null = null;

function fetchAssistantStatusSingleflight(identityKey: string) {
  if (inFlightAssistantStatus && inFlightAssistantStatus.identityKey === identityKey) {
    return inFlightAssistantStatus.promise;
  }
  const promise = api.get<{ available: boolean; reason: string }>("/assistant/status").finally(() => {
    if (inFlightAssistantStatus?.promise === promise) {
      inFlightAssistantStatus = null;
    }
  });
  inFlightAssistantStatus = { identityKey, promise };
  return promise;
}
</script>
<script setup lang="ts">
import { useLessonReader } from "../learning/lessonReader";
import { useCharacterImage } from "../../shared/characterImage";
import GameIcon from "../../shared/GameIcon.vue";
import AssistantMarkdown from "./AssistantMarkdown.vue";
import CharacterSprite from "../../shared/CharacterSprite.vue";
import type { Npc } from "../../shared/types";
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { ApiError, notify, withGetSignal } from "../../shared/api";
import "./assistantUi.css";
import "./conversation.css";
import { useAssistantDraft, type Draft } from "./useAssistantDraft";
import AssistantComposer from "./AssistantComposer.vue";
import AssistantProgress from "./AssistantProgress.vue";
import ConversationMenu from "./ConversationMenu.vue";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  Copy,
  ArrowUpRight,
  CornerUpLeft,
  MessageSquarePlus,
  Quote,
  RotateCw,
} from "@lucide/vue";
import {
  glyph,
  display,
  plain,
  payload,
  formatAttempt,
  mentionKey,
  quoteLabels,
  type DraftRequest,
  type Catalog,
  type Message,
  type Mention,
  type Transcript,
  type Citation,
} from "./conversation";
import type { QuestionOutlineItem } from "../support/questionOutline";
import { randomUUID } from "../../shared/uuid";
import type { AssistantState } from "../../shared/assistantState";
import { useSession } from "../../shared/session";
const props = withDefaults(
  defineProps<{
    active?: boolean;
    activityId?: string;
    materialId?: number;
    roundId?: string;
    roundItemId?: number;
    allowed: boolean;
    pageNo?: number;
    videoTime?: number;
    code?: string;
    state?: AssistantState;
    questionNumber?: number;
    questionOutline?: QuestionOutlineItem[];
    roleName: string;
    portraitUrl?: string;
    sprite?: Npc["sprite"];
  }>(),
  { active: true },
);
const emit = defineEmits<{ cite: [materialId: number, page: number]; question: [key: string] }>();
const session = useSession(),
  available = ref(false),
  checkingStatus = ref(false),
  unavailable = ref(""),
  busy = ref(false),
  startingConversation = ref(false),
  copiedIndex = ref<number | null>(null),
  history = ref<HTMLElement>(),
  messages = ref<Message[]>([]);
const reader = useLessonReader();
const targetKey = computed(
  () =>
    props.activityId ??
    (props.roundId
      ? props.roundItemId != null
        ? `round:${props.roundId}:${props.roundItemId}`
        : `round:${props.roundId}`
      : `material:${props.materialId}`),
);
const phase = ref("正在回复…"),
  roleChanged = ref(false);
let revision = 0;
const storageKey = computed(() => `assistant:${session.user?.id}:${session.classroomId}:${targetKey.value}`);
const inputId = computed(() => `assistant-message-${targetKey.value}`);
const hydrationPhase = ref<"idle" | "loading" | "ready" | "error">("idle"),
  historyLoadFailed = ref(false);
let sessionId = "",
  requestId = "",
  controller: AbortController | undefined,
  restoreController: AbortController | undefined,
  remoteHydrationTask: Promise<void> | undefined,
  hydratedTargetKey = "",
  loadingTargetKey = "",
  activeStreamFlush: ((scrollNow?: boolean) => void) | undefined,
  generation = 0;

const activeId = ref(""),
  title = ref(""),
  drawer = ref(false),
  retrying = ref(false);
const header = ref<HTMLElement>(),
  titleButton = ref<HTMLButtonElement>();
const locked = computed(() => busy.value || startingConversation.value);
const start = ref(0),
  total = ref(0),
  paging = ref(false),
  pinEnd = ref(true);
const end = computed(() => start.value + messages.value.length);
const live = (i: number) => busy.value && i === messages.value.length - 1;
const version = (m: Message) => m.versions?.findIndex((x) => x.id === m.answer_id) ?? 0;
const prior = computed(() => {
  const last = messages.value.at(-1);
  if (!last?.versions || end.value < total.value) return undefined;
  const index = last.versions.findIndex((v) => v.id !== last.answer_id && v.following > 0);
  return index >= 0 ? { index, count: last.versions[index]!.following } : undefined;
});
let sizeObserver: ResizeObserver | undefined;
onMounted(() => {
  if (!history.value || typeof ResizeObserver === "undefined") return;
  sizeObserver = new ResizeObserver(() => {
    const el = history.value;
    if (!el || !el.clientWidth) return;
    el.style.setProperty("--scroll-gutter", Math.max(0, el.offsetWidth - el.clientWidth) + "px");
    if (pinEnd.value && !paging.value && end.value === total.value) scrollDown();
  });
  sizeObserver.observe(history.value);
});
onBeforeUnmount(() => sizeObserver?.disconnect());
const editor = ref<InstanceType<typeof AssistantComposer>>();
const practiceKey = computed(() => [props.state?.round_id, props.state?.round_item_id, props.state?.question_id].join(":"));
const {
  question, sources, inline, choice, hidden, options, canSuggest, cleared,
  apply, edit, change, attach, clear, undo, restore, snapshot,
} = useAssistantDraft(editor, practiceKey);
const overLimit = computed(() => Array.from(question.value).length > 2000);
const drafts = new Map<string, Draft>();
const emptyCatalog = (): Catalog => ({ pages: [], topics: [], questions: [], quotes: [] });
const catalog = ref<Catalog>(emptyCatalog()),
  loadingRefs = ref(false);
const practice = computed(() => !!props.state?.question_id);
const here = computed<Mention | undefined>(() => {
  const id = props.state?.question_id || props.state?.inline_exercise?.question_id;
  if (id) {
    const item = props.questionOutline?.find((x) => x.questionId === id);
    const label = item?.index
      ? "第 " + item.index + " 题"
      : item?.jumpLabel
        ? "第 " + item.jumpLabel.replace("固", " 题·巩固题")
        : props.questionNumber
          ? "第 " + props.questionNumber + " 题"
          : "本题";
    return { type: "question", label, question_id: id, detail: item?.title ?? "当前题目" };
  }
  const n = props.state?.page_no ?? props.pageNo,
    mid = props.state?.material_id ?? props.materialId;
  if (n && mid) return { type: "page", material_id: mid, page_no: n, label: "第 " + n + " 页", detail: "当前课件页" };
  return undefined;
});
const attempt = computed<Mention | undefined>(() => {
  const id = props.state?.question_id;
  if (!id) return;
  const code = props.state?.code;
  // Objective practice also sends an empty code string. Keep false as a real answer.
  const detail = code || formatAttempt(props.state?.answer);
  if (!detail.trim()) return;
  return { type: code ? "code" : "answer", label: code ? "我的代码" : "我的作答", detail,
    question_id: id, practiceKey: practiceKey.value };
});
const extras = computed(() => {
  const list: Mention[] = attempt.value ? [attempt.value] : [];
  const page = sources.value.find(x => x.relatedPage)?.relatedPage;
  if (page) list.push({type: "page", ...page, label: "第 " + page.page_no + " 页", detail: "题目关联课件"});
  return list;
});
const shortcut = computed(() => [here.value, ...extras.value].find(x =>
  x && !sources.value.some(y => mentionKey(x) === mentionKey(y))));
async function setComposerDraft(request: DraftRequest) {
  if (!props.allowed || locked.value) return;
  const review = request.review;
  if (review) {
    const item = here.value;
    if (!item || item.question_id !== review.id) return;
    const outcome = review.correct ? "correct" : "wrong";
    const relatedPage = review.materialId && review.page ? {material_id: review.materialId, page_no: review.page} : undefined;
    const chosen: Mention[] = [{ ...item, detail: review.title, relatedPage, practiceKey: practiceKey.value }];
    if (attempt.value) chosen.push({ ...attempt.value, outcome });
    if (review.programming && !review.correct) {
      chosen.push({
        type: "error", label: review.wrongOutput ? "运行反馈" : "运行报错", detail: review.feedback,
        question_id: review.id, submission_id: review.submissionId, practiceKey: practiceKey.value,
      });
    }
    attach(chosen);
  } else if (request.sources) {
    if (request.sources.some(x => x.type === "excerpt" && x.question_id !== here.value?.question_id)) return;
    attach(request.sources.map(x => x.type === "excerpt" ? { ...x, practiceKey: practiceKey.value } : x));
  } else if (request.draft !== undefined && (request.preserveExistingDraft === false || !question.value.trim())) {
    edit([request.draft]);
  }
  await nextTick();
  editor.value?.focus();
}
defineExpose({ setComposerDraft });

// The reference itself owns the reading location, including when restoring an unsent draft.
function turnState(): AssistantState {
  const state: AssistantState = JSON.parse(
    JSON.stringify(props.state ?? { page_no: props.pageNo, video_time: props.videoTime, code: props.code }),
  );
  if (inline.value?.inline) {
    return { material_id: props.materialId, page_no: inline.value.page_no, inline_exercise: inline.value.inline };
  }
  const quote = sources.value.slice().reverse().find(x => x.quote)?.quote;
  if (quote) return { material_id: props.materialId, page_no: quote.page_no };
  return state;
}
const hints = computed(() =>
  practice.value
    ? ["给我一点提示，不要直接给答案", "这道题要先看哪个条件？"]
    : ["用简单的话解释一下", "举个生活中的例子"],
);
function useHint(text: string) {
  edit([...(here.value ? [here.value, "，"] : []), text]);
  void nextTick(() => editor.value?.focus());
}
function remember() {
  if (activeId.value) drafts.set(activeId.value, snapshot());
}
function navigate(item: Mention) {
  if (["answer", "code", "error", "excerpt", "reply"].includes(item.type) || item.inline) {
    editor.value?.inspect(item);
    return;
  }
  if (item.quote && reader) {
    reader.goToQuote(item.quote);
    return;
  }
  if (item.material_id && item.page_no) {
    emit("cite", item.material_id, item.page_no);
    return;
  }
  if (item.question_id) {
    const row = props.questionOutline?.find((q) => q.questionId === item.question_id);
    if (row) emit("question", row.id);
    else notify(item.detail);
    return;
  }
}
function citeReply(m: Message) {
  const selected = window.getSelection()?.toString().trim();
  const source = selected && m.text.includes(selected) ? selected : m.text.trim();
  const text = Array.from(source).slice(0, 1200).join("");
  if (text) attach([{ type: "reply", label: "助教回复", detail: text, text, answer_id: m.answer_id }]);
}
let catalogRequest = 0;
async function loadCatalog() {
  if (!props.allowed || !available.value) return;
  const key = ++catalogRequest;
  loadingRefs.value = true;
  catalog.value = emptyCatalog();
  try {
    const source = turnState();
    const state = {
      page_no: source?.page_no ?? props.pageNo,
      material_id: source?.material_id,
      question_id: source?.question_id,
      round_id: source?.round_id,
      round_item_id: source?.round_item_id,
      inline_exercise: source?.inline_exercise,
    };
    const data = await api.post<Catalog>("/assistant/mentions", { ...createSessionPayload(), state });
    if (key !== catalogRequest) return;
    // A question or excerpt picked from the inline exercise also owns its chapter and page.
    if (practice.value) for (const x of data.quotes) x.practiceKey = practiceKey.value;
    const origin = inline.value;
    if (origin) {
      for (const item of [...data.questions, ...data.quotes]) {
        if (item.question_id === origin.question_id) {
          item.inline = origin.inline;
          item.page_no = origin.page_no;
        }
      }
    }
    catalog.value = data;
  } catch (error) {
    if (key === catalogRequest) notify(error instanceof Error ? error.message : "无法读取引用");
  } finally {
    if (key === catalogRequest) loadingRefs.value = false;
  }
}
watch(
  () => [props.state?.page_no, props.state?.question_id, inline.value?.question_id],
  () => {
    catalogRequest++;
    catalog.value = emptyCatalog();
    loadingRefs.value = false;
  },
);
function outside(e: Event) {
  if (!header.value?.contains(e.target as Node)) drawer.value = false;
}
function dismiss() {
  drawer.value = false;
  titleButton.value?.focus({ preventScroll: true });
}
onMounted(() => document.addEventListener("pointerdown", outside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
function rowAt(n: number) {
  return history.value?.querySelector<HTMLElement>('[data-row="' + n + '"]');
}
function rowTop(n: number) {
  return rowAt(n)?.getBoundingClientRect().top;
}
async function anchor(n: number, top: number | undefined) {
  await nextTick();
  const el = history.value,
    next = rowTop(n);
  if (el && next !== undefined && top !== undefined) el.scrollTop += next - top;
  syncEnd();
}
function syncEnd() {
  const el = history.value;
  pinEnd.value = end.value >= total.value && (!el || el.scrollHeight - el.scrollTop - el.clientHeight < 48);
}
function scrollDown() {
  const el = history.value;
  if (!el) return;
  el.scrollTo?.({ top: el.scrollHeight });
  el.scrollTop = el.scrollHeight;
  pinEnd.value = true;
}
function publicRows(saved: Transcript): Message[] {
  return saved.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      if (
        m.references !== undefined &&
        (!Array.isArray(m.references) ||
          m.references.some(
            (x) =>
              !x || typeof x.material_id !== "number" || typeof x.title !== "string" || typeof x.page_no !== "number",
          ))
      )
        throw new Error("历史会话引用数据格式异常");
      return { ...m, text: m.content, quote: m.reading_quote };
    });
}
function applyTranscript(saved: Transcript, id: string) {
  const rows = publicRows(saved);
  sessionId = id;
  activeId.value = id;
  copiedIndex.value = null;
  revision = saved.revision ?? 0;
  if (saved.role_changed !== undefined) roleChanged.value = !!saved.role_changed;
  title.value = saved.title ?? "";
  start.value = saved.start ?? 0;
  total.value = saved.total ?? rows.length;
  messages.value = rows;
}
async function choose(id: string) {
  if (locked.value) return;
  drawer.value = false;
  if (id === sessionId) return;
  const current = generation;
  startingConversation.value = true;
  try {
    const data = await api.get<Transcript>("/assistant/sessions/" + id);
    if (current !== generation) return;
    remember();
    restoreController?.abort();
    applyTranscript(data, id);
    generation++;
    startingConversation.value = false;
    paging.value = false;
    sessionStorage.setItem(storageKey.value, id);
    historyLoadFailed.value = false;
    hydrationPhase.value = "ready";
    hydratedTargetKey = storageKey.value;
    restore(drafts.get(id));
    await nextTick();
    scrollDown();
  } catch (error) {
    if (current === generation) notify(error instanceof Error ? error.message : "无法打开对话");
  } finally {
    if (current === generation) startingConversation.value = false;
  }
}
async function page(older: boolean) {
  if (paging.value || locked.value || !sessionId || (older ? start.value === 0 : end.value >= total.value)) return;
  const from = older ? Math.max(0, start.value - 16) : end.value;
  const n = older ? start.value : end.value - 1;
  const current = generation,
    rev = revision;
  paging.value = true;
  try {
    const saved = await api.get<Transcript>(
      "/assistant/sessions/" + sessionId + "?start=" + from + "&limit=" + (older ? start.value - from : 16),
    );
    if (current !== generation || locked.value || revision !== rev) return;
    if (saved.revision !== revision) {
      notify("会话已更新，正在载入最新消息");
      applyTranscript(saved, sessionId);
      return;
    }
    const top = rowTop(n);
    const rows = publicRows(saved);
    if (older) {
      start.value = from;
      messages.value = rows.concat(messages.value).slice(0, 48);
    } else {
      const all = messages.value.concat(rows);
      start.value += Math.max(0, all.length - 48);
      messages.value = all.slice(-48);
    }
    total.value = saved.total;
    copiedIndex.value = null;
    await anchor(n, top);
  } catch {
    if (current === generation) notify("消息加载失败，请重试");
  } finally {
    if (current === generation) paging.value = false;
  }
}
function moved() {
  syncEnd();
  const el = history.value;
  if (!el || locked.value || paging.value) return;
  if (el.scrollTop < 40 && start.value) void page(true);
  else if (el.scrollHeight - el.scrollTop - el.clientHeight < 40 && end.value < total.value) void page(false);
}
async function tail() {
  if (locked.value || !sessionId) return;
  if (end.value < total.value) {
    const current = generation;
    startingConversation.value = true;
    try {
      const saved = await api.get<Transcript>("/assistant/sessions/" + sessionId);
      if (current !== generation) return;
      applyTranscript(saved, sessionId);
    } catch {
      if (current === generation) notify("无法加载最新消息");
      return;
    } finally {
      if (current === generation) startingConversation.value = false;
    }
  }
  await nextTick();
  scrollDown();
}
async function pick(item: Message, index: number, to: number) {
  const selected = item.versions?.[to]?.id;
  if (!selected || locked.value) return;
  const current = generation,
    n = start.value + index;
  startingConversation.value = true;
  try {
    const saved = await api.post<Transcript>("/assistant/sessions/" + sessionId + "/version", {
      current: item.answer_id,
      selected,
      expected_revision: revision,
      start: Math.max(0, n - 7),
    });
    if (current !== generation) return;
    const top = rowTop(n);
    applyTranscript(saved, sessionId);
    await anchor(n, top);
  } catch (e) {
    if (current === generation) notify(e instanceof Error ? e.message : "版本切换失败");
  } finally {
    if (current === generation) startingConversation.value = false;
  }
}

function resetSessionState() {
  drafts.clear();
  drawer.value = false;
  activeId.value = "";
  title.value = "";
  paging.value = false;
  start.value = 0;
  total.value = 0;
  retrying.value = false;
  catalogRequest++;
  loadingRefs.value = false;
  catalog.value = emptyCatalog();
  ++generation;
  restoreController?.abort();
  restoreController = undefined;
  remoteHydrationTask = undefined;
  hydratedTargetKey = "";
  loadingTargetKey = "";
  hydrationPhase.value = "idle";
  historyLoadFailed.value = false;
  cancel();
  sessionId = "";
  revision = 0;
  roleChanged.value = false;
  available.value = false;
  checkingStatus.value = false;
  unavailable.value = props.active ? "正在连接助教…" : "";
  edit([]);
  messages.value = [];
  startingConversation.value = false;
  copiedIndex.value = null;
  if (props.active) {
    void ensureHydrated();
  }
}

function retryHydration() {
  if (checkingStatus.value || busy.value || startingConversation.value || !props.allowed) return;
  hydratedTargetKey = "";
  hydrationPhase.value = "idle";
  void ensureHydrated();
}

function ensureHydrated(): Promise<void> {
  const key = storageKey.value;
  if (hydrationPhase.value === "ready" && hydratedTargetKey === key) {
    return Promise.resolve();
  }
  if (remoteHydrationTask && loadingTargetKey === key) {
    return remoteHydrationTask;
  }
  loadingTargetKey = key;
  const current = generation;
  restoreController?.abort();
  const activeRestore = new AbortController();
  restoreController = activeRestore;
  hydrationPhase.value = "loading";
  checkingStatus.value = true;
  historyLoadFailed.value = false;
  unavailable.value = "正在连接助教…";
  const identityKey = `${api.token() ?? ""}:${session.user?.id ?? ""}:${session.classroomId ?? ""}`;

  const task = (async () => {
    let statusOk = false;
    try {
      const s = await fetchAssistantStatusSingleflight(identityKey);
      if (current !== generation || activeRestore.signal.aborted) return;
      available.value = s.available;
      unavailable.value = s.reason;
      statusOk = s.available;
    } catch {
      if (current !== generation || activeRestore.signal.aborted) return;
      available.value = false;
      unavailable.value = "助教服务暂时不可用";
    } finally {
      if (current === generation && !activeRestore.signal.aborted) {
        checkingStatus.value = false;
      }
    }
    if (current !== generation || activeRestore.signal.aborted) return;
    if (!statusOk) {
      hydrationPhase.value = "error";
      hydratedTargetKey = "";
      return;
    }
    const savedId = sessionStorage.getItem(key) ?? "";
    if (!savedId || sessionId) {
      historyLoadFailed.value = false;
      hydrationPhase.value = "ready";
      hydratedTargetKey = key;
      return;
    }
    try {
      const saved = await withGetSignal(activeRestore.signal, () =>
        api.get<Transcript>(`/assistant/sessions/${savedId}`),
      );
      if (current !== generation || activeRestore.signal.aborted || sessionId) return;
      if (
        !saved ||
        typeof saved !== "object" ||
        !Array.isArray(saved.messages) ||
        saved.messages.some(
          (m) =>
            !m ||
            typeof m !== "object" ||
            typeof m.role !== "string" ||
            ((m.role === "user" || m.role === "assistant") && typeof m.content !== "string"),
        )
      ) {
        throw new Error("历史会话数据格式异常");
      }
      applyTranscript(saved, savedId);
      void nextTick(scrollDown);
      historyLoadFailed.value = false;
      hydrationPhase.value = "ready";
      hydratedTargetKey = key;
    } catch (err) {
      if (current !== generation || activeRestore.signal.aborted) return;
      if (err instanceof ApiError && err.status === 404) {
        sessionStorage.removeItem(key);
        historyLoadFailed.value = false;
        hydrationPhase.value = "ready";
        hydratedTargetKey = key;
        return;
      }
      historyLoadFailed.value = true;
      hydrationPhase.value = "error";
      hydratedTargetKey = "";
    }
  })().finally(() => {
    if (remoteHydrationTask === task) {
      remoteHydrationTask = undefined;
      loadingTargetKey = "";
    }
  });

  remoteHydrationTask = task;
  return task;
}
function cancel() {
  activeStreamFlush?.(false);
  controller?.abort();
  if (requestId) void api.post(`/assistant/requests/${requestId}/cancel`, {}).catch(() => undefined);
  requestId = "";
  busy.value = false;
}
function createSessionPayload() {
  return {
    classroom_id: session.classroomId,
    ...(props.activityId
      ? { activity_id: props.activityId }
      : props.roundId
        ? {
            round_id: props.roundId,
            ...(props.roundItemId != null ? { round_item_id: props.roundItemId } : {}),
          }
        : { material_id: props.materialId }),
  };
}
async function newConversation() {
  if (busy.value || startingConversation.value || !props.allowed || !available.value) return;
  const current = generation,
    key = storageKey.value;
  startingConversation.value = true;
  try {
    const created = await api.post<{ id: string }>("/assistant/sessions", createSessionPayload());
    if (current !== generation) return;
    restoreController?.abort();
    restoreController = undefined;
    sessionStorage.setItem(key, created.id);
    remember();
    drawer.value = false;
    start.value = 0;
    total.value = 0;
    title.value = "";
    paging.value = false;
    sessionId = created.id;
    activeId.value = created.id;
    historyLoadFailed.value = false;
    hydrationPhase.value = "ready";
    hydratedTargetKey = key;
    revision = 0;
    roleChanged.value = false;
    messages.value = [];
    edit([]);
    copiedIndex.value = null;
    startingConversation.value = false;
    generation++;
  } catch (error) {
    if (current === generation) notify(error instanceof Error ? error.message : "新对话创建失败，原对话已保留。");
  } finally {
    if (current === generation) startingConversation.value = false;
  }
}
async function copyReply(text: string, index: number) {
  const current = generation;
  try {
    await navigator.clipboard.writeText(text);
    if (current === generation) {
      copiedIndex.value = index;
      setTimeout(() => {
        if (current === generation && copiedIndex.value === index) copiedIndex.value = null;
      }, 1600);
    }
  } catch {
    notify("复制失败，请选择回复文字复制。");
  }
}
async function send(index?: number) {
  const retry = index !== undefined ? messages.value[index] : undefined;
  const invalid = () => !retry && (!question.value.trim() || overLimit.value);
  if (invalid() || locked.value || !props.allowed || paging.value) return;
  if (!retry && end.value < total.value) {
    await tail();
    if (end.value < total.value) return;
  }
  const key = storageKey.value;
  if (remoteHydrationTask) {
    await remoteHydrationTask;
  } else if (hydrationPhase.value !== "ready" || hydratedTargetKey !== key) {
    await ensureHydrated();
  }
  if (historyLoadFailed.value) {
    notify("历史会话加载失败，请重试恢复或创建新对话。");
    return;
  }
  if (
    invalid() ||
    busy.value ||
    startingConversation.value ||
    !props.allowed ||
    !available.value ||
    key !== storageKey.value
  )
    return;
  const current = generation;
  busy.value = true;
  const activeController = new AbortController();
  controller = activeController;
  const text = retry ? "重试" : question.value;
  const pending = snapshot();
  const parts = pending.parts;
  const hasParts = parts.some((x) => typeof x !== "string");
  const before = { messages: messages.value.slice(), total: total.value, start: start.value };
  const target = before.start + (index ?? 0);
  const previousTop = retry ? rowTop(target) : undefined;
  let completed = false;
  retrying.value = !!retry;
  drawer.value = false;
  copiedIndex.value = null;
  const state = turnState();
  const clientRequestId = randomUUID();
  phase.value = retry ? "正在重新回答…" : "正在回复…";
  if (retry) {
    messages.value = messages.value.slice(0, index);
    messages.value.push({ role: "assistant", text: "", steps: [] });
    total.value = end.value;
  } else {
    edit([]);
    messages.value.push(
      { role: "user", text, quote: state.reading_quote, parts: hasParts ? parts : undefined },
      { role: "assistant", text: "", steps: [] },
    );
    if (!title.value) title.value = Array.from(text).slice(0, 40).join("");
    if (messages.value.length > 48) {
      start.value += 2;
      messages.value.splice(0, 2);
    }
    total.value = end.value;
  }
  pinEnd.value = true;
  void nextTick(scrollDown);
  const reply = messages.value[messages.value.length - 1]!;
  let pendingTokenBuffer = "";
  let streamRafId: number | null = null;
  let scrollScheduled = false;
  const cancelStreamFrame = () => {
    if (streamRafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(streamRafId);
      }
      streamRafId = null;
    }
  };
  const flushStreamBufferSync = (scrollNow = true) => {
    cancelStreamFrame();
    if (current !== generation) {
      pendingTokenBuffer = "";
      scrollScheduled = false;
      return;
    }
    if (pendingTokenBuffer) {
      reply.text += pendingTokenBuffer;
      pendingTokenBuffer = "";
    }
    if (scrollNow || scrollScheduled) {
      scrollScheduled = false;
      void nextTick(() => {
        if (current === generation && pinEnd.value) {
          scrollDown();
        }
      });
    }
  };
  const scheduleStreamFlush = () => {
    scrollScheduled = true;
    if (streamRafId !== null) return;
    if (typeof requestAnimationFrame === "function") {
      streamRafId = requestAnimationFrame(() => {
        streamRafId = null;
        flushStreamBufferSync(false);
      });
    } else {
      flushStreamBufferSync(true);
    }
  };
  activeStreamFlush = flushStreamBufferSync;
  const processEventBlock = (chunk: string) => {
    const event = chunk
      .split("\n")
      .find((l) => l.startsWith("event:"))
      ?.slice(6)
      .trim();
    const raw = chunk
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("\n");
    if (!raw) return;
    const data = JSON.parse(raw) as {
      text?: string;
      detail?: string;
      phase?: string;
      name?: string;
      request_id?: string;
      items?: Citation[];
      revision?: number;
      role_changed?: boolean;
    };
    if (event === "meta") {
      requestId = data.request_id ?? "";
      revision = data.revision ?? revision;
      reply.answer_id = requestId || undefined;
      roleChanged.value = data.role_changed ?? false;
    }
    if (event === "status") {
      if (pendingTokenBuffer) flushStreamBufferSync(false);
      const label = data.text ?? "正在整理上下文…";
      if (data.phase === "message" && reply.text.trimEnd().endsWith(label)) {
        reply.text = reply.text.trimEnd().slice(0, -label.length).trimEnd();
      }
      phase.value = data.phase === "compressing" ? "正在整理上下文…" : "正在查阅资料…";
      reply.steps?.push({ text: label, phase: data.phase ?? "status", name: data.name });
      scheduleStreamFlush();
    }
    if (event === "token") {
      phase.value = "正在回复…";
      pendingTokenBuffer += data.text ?? "";
      scheduleStreamFlush();
    }
    if (event === "references") {
      flushStreamBufferSync(true);
      reply.references = data.items ?? [];
    }
    if (event === "done") {
      completed = true;
      flushStreamBufferSync(true);
    }
    if (event === "error") {
      flushStreamBufferSync(false);
      throw new Error(data.detail ?? "助教服务错误");
    }
  };
  try {
    if (!sessionId) {
      const s = await api.post<{ id: string }>("/assistant/sessions", createSessionPayload());
      if (current !== generation || activeController.signal.aborted) return;
      sessionId = s.id;
      activeId.value = s.id;
      sessionStorage.setItem(key, sessionId);
    }
    const res = await fetch(`/api/assistant/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${api.token()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: text,
        ...(retry ? { retry_of: retry.answer_id } : { state, ...(hasParts ? { parts: payload(parts) } : {}) }),
        client_request_id: clientRequestId,
        expected_revision: revision,
      }),
      signal: activeController.signal,
    });
    if (current !== generation) return;
    if (!res.ok) {
      const e = await res.json();
      if (res.status === 409) {
        const saved = await api.get<Transcript>("/assistant/sessions/" + sessionId).catch(() => undefined);
        if (saved && current === generation && saved.messages) {
          applyTranscript(saved, sessionId);
          before.messages = messages.value;
          before.total = total.value;
          before.start = start.value;
        }
      }
      throw new Error(typeof e.detail === "string" ? e.detail : "请检查提问和引用内容");
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("未收到流式响应");
    let buffer = "";
    const decoder = new TextDecoder();
    while (!activeController.signal.aborted && current === generation) {
      const part = await reader.read();
      if (current !== generation || activeController.signal.aborted) break;
      if (part.done) {
        buffer += decoder.decode();
        buffer = buffer.replace(/\r\n/g, "\n");
        let tailBoundary = buffer.indexOf("\n\n");
        while (tailBoundary >= 0) {
          const chunk = buffer.slice(0, tailBoundary);
          buffer = buffer.slice(tailBoundary + 2);
          processEventBlock(chunk);
          tailBoundary = buffer.indexOf("\n\n");
        }
        break;
      }
      buffer += decoder.decode(part.value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        processEventBlock(chunk);
        boundary = buffer.indexOf("\n\n");
      }
    }
    if (current === generation) {
      flushStreamBufferSync(true);
      if (!completed && !activeController.signal.aborted) throw new Error("回复中断，请稍后重试");
      if (retry && completed) {
        const saved = await api.get<Transcript>("/assistant/sessions/" + sessionId);
        if (current === generation) {
          applyTranscript(saved, sessionId);
          await nextTick();
          scrollDown();
        }
      }
    } else {
      cancelStreamFrame();
      pendingTokenBuffer = "";
    }
  } catch (e) {
    if (current !== generation) {
      cancelStreamFrame();
      pendingTokenBuffer = "";
      return;
    }
    flushStreamBufferSync(false);
    if (retry) {
      if (!activeController.signal.aborted) notify(e instanceof Error ? e.message : "重试失败，已保留原对话");
    } else if (e instanceof Error && e.name === "AbortError") {
      reply.text += "\n[已停止]";
    } else {
      if (!question.value) restore(pending);
      if (!requestId && messages.value.at(-1) === reply) {
        messages.value = before.messages;
        start.value = before.start;
        total.value = before.total;
        if (!before.total) title.value = "";
      }
      const detail = e instanceof Error ? e.message : "助教调用失败";
      reply.text += `\n${detail}`;
      notify(detail);
    }
    void nextTick(() => {
      if (current === generation && !retry) {
        history.value?.scrollTo?.({ top: history.value.scrollHeight });
      }
    });
  } finally {
    cancelStreamFrame();
    if (activeStreamFlush === flushStreamBufferSync) {
      activeStreamFlush = undefined;
    }
    if (current === generation && controller === activeController) {
      if (retry && !completed) {
        messages.value = before.messages;
        start.value = before.start;
        total.value = before.total;
        void anchor(target, previousTop);
      }
      retrying.value = false;
      requestId = "";
      busy.value = false;
    }
  }
}
watch(storageKey, resetSessionState, { immediate: true });
watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      void ensureHydrated();
    }
  },
);
onBeforeUnmount(() => {
  activeStreamFlush?.(false);
  generation++;
  restoreController?.abort();
  cancel();
});
const characterImage = useCharacterImage(computed(() => props.portraitUrl));
</script>
