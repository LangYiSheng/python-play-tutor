<template>
  <section class="assistant-panel assistant-conversation" :class="{ 'quote-chat': !!reader }" :aria-label="`${roleName}助教`">
    <img v-if="characterImage" class="assistant-portrait" :src="characterImage" alt="" aria-hidden="true" />
    <header class="assistant-heading">
      <div class="assistant-identity">
        <CharacterSprite :sprite="sprite" />
        <h3>{{ roleName }}</h3>
      </div>
      <button class="assistant-new" type="button" aria-label="创建新对话" :disabled="busy || startingConversation || !allowed || !available" @click="newConversation"><GameIcon :name="startingConversation ? 'spinner' : 'plus'" />创建新对话</button>
    </header>
    <div
      ref="history"
      class="chat-history"
      role="log"
      aria-label="助教会话记录"
      aria-live="polite"
    >
      <p v-if="!messages.length" class="assistant-empty">
        阅读或练习时遇到问题，可以在这里问我。
      </p>
      <article
        v-for="(item, index) in messages"
        :key="index"
        :class="item.role"
      >
        <div class="message-author"><CharacterSprite v-if="item.role === 'assistant'" :sprite="sprite" />{{ item.role === "user" ? session.user?.name || "我" : roleName }}</div>
        <div v-if="item.role === 'user'" class="user-message">
          <blockquote v-if="item.quote">
            <button type="button" class="revisit-quote" @click="reader?.goToQuote(item.quote)">
              <GameIcon name="book"/>第 {{ item.quote.page_no }} 页 · {{ quoteLabels[item.quote.source] }}
            </button>
            <div>{{ item.quote.text }}</div>
          </blockquote>
          {{ item.text }}
        </div>
        <template v-else>
          <p v-if="busy && index === messages.length - 1" class="assistant-phase" role="status"><GameIcon name="spinner" />{{ phase }}</p>
          <AssistantMarkdown :text="item.text" />
          <details v-if="item.references?.length" class="assistant-references">
            <summary><GameIcon name="book" />引用资料 <span>{{ item.references.length }}</span><GameIcon name="chevronDown" /></summary>
            <button v-for="refItem in item.references" :key="`${refItem.material_id}-${refItem.page_no}`" class="citation" @click="$emit('cite', refItem.material_id, refItem.page_no)">{{ refItem.title }} · 第{{ refItem.page_no }}页 <GameIcon name="external" /></button>
          </details>
          <button v-if="item.text" class="message-copy" :disabled="busy && index === messages.length - 1" :aria-label="copiedIndex === index ? '已复制回复' : '复制回复'" :title="copiedIndex === index ? '已复制' : '复制回复'" @click="copyReply(item.text, index)"><GameIcon :name="copiedIndex === index ? 'check' : 'copy'" /></button>
        </template>
      </article>
    </div>
    <p v-if="!allowed" class="assistant-service-notice" role="status">
      本活动未开放助教，可以继续独立学习。
    </p>
    <div v-else-if="active && !checkingStatus && !available" class="assistant-service-notice" role="status">
      <span>{{ unavailable || "助教暂不可用，可以继续阅读或练习。" }}</span>
      <button type="button" class="assistant-retry" aria-label="重试连接助教" @click="retryHydration">重试</button>
    </div>
    <div v-else-if="active && !checkingStatus && historyLoadFailed" class="assistant-service-notice" role="status">
      <span>历史会话暂时无法加载，可重试恢复或创建新对话。</span>
      <button type="button" class="assistant-retry" aria-label="重试恢复历史会话" @click="retryHydration">重试</button>
    </div>
    <p v-if="roleChanged" class="assistant-service-notice">角色设置已更新，开启新对话后生效。</p>
    <div v-if="activeContextLabel" class="assistant-context-chip" role="status">
      <GameIcon name="practice" />
      <span class="assistant-context-chip-label">{{ activeContextLabel }}</span>
      <button
        type="button"
        class="assistant-context-chip-clear"
        aria-label="清除关联上下文"
        title="清除关联上下文"
        @click="clearContext"
      >
        <GameIcon name="close" />
      </button>
    </div>
    <section v-if="quote && reader" class="attached-quote" aria-label="引用内容">
      <header>
        <GameIcon name="journal" />
        <strong>第 {{ quote.page_no }} 页 · {{ quoteLabels[quote.source] }}</strong>
        <button v-if="!reader.continuous && quote.narration_time != null && reader.playable.includes(quote.page_no)"
          class="revisit-quote" type="button" @click="reader.listen(quote.page_no, quote.narration_time)">
          <GameIcon name="play" />重听原句
        </button>
        <button v-else class="revisit-quote" type="button" @click="reader.goToQuote(quote)">
          <GameIcon name="book" />定位原文
        </button>
        <button type="button" class="remove-quote" title="取消引用" aria-label="取消引用" @click="removeQuote"><GameIcon name="close" /></button>
      </header>
      <blockquote tabindex="0">{{ quote.text }}</blockquote>
    </section>
    <div v-if="quote && (!question.trim() || prompts.some(p => p[1] === question))" class="quote-prompts" role="group" aria-label="提问方式">
      <button v-for="[name,text] in prompts" :key="name" type="button" :disabled="busy" :aria-pressed="question === text"
        @click="setComposerDraft({ draft: text, preserveExistingDraft: false })">{{ name }}</button>
    </div>
    <form class="assistant-composer" @submit.prevent="send">
      <label class="assistant-sr-only" :for="inputId"
        >向助教提问</label
      ><textarea
        ref="textareaRef"
        :id="inputId"
        v-model="question"
        @input="suggestedDraft = undefined"
        placeholder="向助教提问"
        rows="2"
        :disabled="(active && !checkingStatus && !available) || !allowed || busy || startingConversation"
        @keydown="composerKeydown"
        :aria-invalid="overLimit ? 'true' : undefined"
        :aria-describedby="overLimit ? `${inputId}-error` : undefined"
      ></textarea>
      <p v-if="overLimit" :id="`${inputId}-error`" class="assistant-input-error" role="alert">问题最多 2000 字，请删减 {{ questionLength - 2000 }} 字后发送。</p>
      <div class="assistant-form-actions">
        <button v-if="busy" type="button" class="primary assistant-send" aria-label="停止回复" title="停止回复" @click="cancel"><GameIcon name="stop" /></button
        ><button
          v-else
          type="submit"
          class="primary assistant-send"
          aria-label="发送"
          title="发送"
          :disabled="(active && !checkingStatus && !available) || !allowed || startingConversation || !question.trim() || overLimit"
        >
          <GameIcon name="arrowUp" />
        </button>
      </div>
    </form>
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
  const promise = api
    .get<{ available: boolean; reason: string }>("/assistant/status")
    .finally(() => {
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
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { ApiError, notify, withGetSignal } from "../../shared/api";
import "./assistantUi.css";
import { randomUUID } from "../../shared/uuid";
import type { AssistantState, ReadingQuote } from "../../shared/assistantState";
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
    contextLabel?: string;
    roleName: string;
    portraitUrl?: string;
    sprite?: Npc["sprite"];
  }>(),
  { active: true },
);
const emit = defineEmits<{ cite: [materialId: number, page: number]; clearContext: [] }>();
const session = useSession(),
  available = ref(false),
  checkingStatus = ref(false),
  unavailable = ref(""),
  question = ref(""),
  textareaRef = ref<HTMLTextAreaElement>(),
  localContextLabel = ref(""),
  contextClearedLocally = ref(false),
  busy = ref(false),
  startingConversation = ref(false),
  copiedIndex = ref<number | null>(null),
  history = ref<HTMLElement>(),
  messages = ref<{ role: string; text: string; quote?: ReadingQuote; references?: Citation[] }[]>([]);
const reader = useLessonReader();
const quote = computed(() => props.state?.reading_quote);
const quoteLabels = { transcript: "讲稿", outline: "讲义", subtitle: "字幕" };
const prompts=[
  ['通俗解释','能用更简单的话解释一下这段内容吗？'],
  ['举个例子','能举一个生活中的例子，帮我理解这段话吗？'],
  ['分步讲解','这段话里有哪些关键步骤？能一步步讲给我听吗？']
] as const;
function removeQuote() {
  if (suggestedDraft === question.value) question.value = "";
  clearContext();
}
type Citation = { material_id: number; page_no: number; title: string };
const targetKey = computed(
  () =>
    props.activityId ??
    (props.roundId
      ? props.roundItemId != null
        ? `round:${props.roundId}:${props.roundItemId}`
        : `round:${props.roundId}`
      : `material:${props.materialId}`),
);
const phase = ref('正在回复…'), roleChanged = ref(false);
let revision = 0;
const storageKey = computed(() => `assistant:${session.user?.id}:${session.classroomId}:${targetKey.value}`);
const inputId = computed(() => `assistant-message-${targetKey.value}`);
const questionLength = computed(() => Array.from(question.value).length);
const overLimit = computed(() => questionLength.value > 2000);
const activeContextLabel = computed(() =>
  contextClearedLocally.value ? "" : (props.contextLabel || localContextLabel.value),
);
watch(
  () =>
    props.state?.inline_exercise
      ? `${props.state.inline_exercise.chapter_id}:${props.state.inline_exercise.inserted_page_id}:${props.state.inline_exercise.question_id}`
      : "",
  (nextKey) => {
    if (nextKey) {
      contextClearedLocally.value = false;
    } else {
      localContextLabel.value = "";
      contextClearedLocally.value = false;
    }
  },
);
function clearContext() {
  localContextLabel.value = "";
  contextClearedLocally.value = true;
  emit("clearContext");
}
// Drop only an untouched suggestion when the active practice question changes.
let suggestedDraft: string | undefined;
watch(() => props.state?.round_item_id ?? props.state?.question_id, () => {
  if (question.value === suggestedDraft) question.value = "";
  suggestedDraft = undefined;
});
async function setComposerDraft(options?: {
  draft?: string;
  contextLabel?: string;
  preserveExistingDraft?: boolean;
}) {
  contextClearedLocally.value = false;
  if (options?.contextLabel !== undefined) {
    localContextLabel.value = options.contextLabel;
  }
  if (options?.draft !== undefined) {
    const shouldPreserve = options.preserveExistingDraft !== false;
    if (!shouldPreserve || !question.value.trim()) {
      question.value = options.draft;
      suggestedDraft = options.draft;
    }
  }
  await nextTick();
  textareaRef.value?.focus();
}
defineExpose({ setComposerDraft, clearContext });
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

function resetSessionState() {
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
  question.value = "";
  localContextLabel.value = "";
  contextClearedLocally.value = false;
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
        api.get<{ revision: number; role_changed: boolean; messages: { role: string; content: string; reading_quote?: ReadingQuote; references?: Citation[] }[] }>(`/assistant/sessions/${savedId}`),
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
      const nextRevision = typeof saved.revision === "number" ? saved.revision : 0;
      const nextRoleChanged = Boolean(saved.role_changed);
      const nextMessages = saved.messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => {
          let refs: Citation[] | undefined;
          if (m.references !== undefined) {
            if (!Array.isArray(m.references)) {
              throw new Error("历史会话引用数据格式异常");
            }
            const validRefs = m.references.filter(
              (refItem): refItem is Citation =>
                Boolean(refItem) &&
                typeof refItem === "object" &&
                typeof refItem.material_id === "number" &&
                typeof refItem.title === "string" &&
                typeof refItem.page_no === "number",
            );
            if (validRefs.length !== m.references.length) {
              throw new Error("历史会话引用数据格式异常");
            }
            refs = validRefs;
          }
          return { role: m.role, text: m.content, quote: m.reading_quote, references: refs };
        });
      sessionId = savedId;
      revision = nextRevision;
      roleChanged.value = nextRoleChanged;
      messages.value = nextMessages;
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
  if (requestId)
    void api
      .post(`/assistant/requests/${requestId}/cancel`, {})
      .catch(() => undefined);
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
  const current = generation, key = storageKey.value;
  startingConversation.value = true;
  try {
    const created = await api.post<{ id: string }>("/assistant/sessions", createSessionPayload());
    if (current !== generation) return;
    restoreController?.abort();
    restoreController = undefined;
    sessionStorage.setItem(key, created.id);
    sessionId = created.id;
    historyLoadFailed.value = false;
    hydrationPhase.value = "ready";
    hydratedTargetKey = key;
    revision = 0; roleChanged.value = false;
    messages.value = []; question.value = ""; copiedIndex.value = null;
    localContextLabel.value = ""; contextClearedLocally.value = false;
    emit("clearContext");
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
    if (current === generation) copiedIndex.value = index;
  } catch { notify("复制失败，请选择回复文字复制。"); }
}
function composerKeydown(event: KeyboardEvent) {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    void send();
  }
}
async function send() {
  if (!question.value.trim() || overLimit.value || busy.value || startingConversation.value || !props.allowed) return;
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
  if (!question.value.trim() || overLimit.value || busy.value || startingConversation.value || !props.allowed || !available.value || key !== storageKey.value) return;
  const current = generation;
  busy.value = true;
  const activeController = new AbortController();
  controller = activeController;
  const text = question.value;
  const pendingQuote = quote.value;
  const state: AssistantState = JSON.parse(JSON.stringify(props.state ?? { page_no: props.pageNo, video_time: props.videoTime, code: props.code }));
  if (contextClearedLocally.value) {
    delete state.inline_exercise;
  }
  const clientRequestId = randomUUID();
  phase.value = '正在回复…';
  question.value = "";
  messages.value.push({ role: "user", text, quote: state.reading_quote }, { role: "assistant", text: "" });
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
        if (current === generation) {
          history.value?.scrollTo?.({ top: history.value.scrollHeight });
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
      request_id?: string;
      items?: Citation[];
      revision?: number;
      role_changed?: boolean;
    };
    if (event === "meta") {
      requestId = data.request_id ?? "";
      revision = data.revision ?? revision;
      roleChanged.value = data.role_changed ?? false;
    }
    if (event === "status") {
      if (pendingTokenBuffer) flushStreamBufferSync(false);
      phase.value = data.text ?? "正在整理上下文…";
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
      if (pendingQuote && quote.value === pendingQuote) clearContext();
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
      sessionStorage.setItem(
        key,
        sessionId,
      );
    }
    const res = await fetch(`/api/assistant/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${api.token()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: text,
        state,
        client_request_id: clientRequestId,
        expected_revision: revision,
      }),
      signal: activeController.signal,
    });
    if (current !== generation) return;
    if (!res.ok) {
      const e = await res.json();
      throw new Error(e.detail ?? "助教调用失败");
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
    if (e instanceof Error && e.name === "AbortError") {
      reply.text += "\n[已停止]";
    } else {
      if (!question.value) question.value = text;
      const detail = e instanceof Error ? e.message : "助教调用失败";
      reply.text += `\n${detail}`;
      notify(detail);
    }
    void nextTick(() => {
      if (current === generation) {
        history.value?.scrollTo?.({ top: history.value.scrollHeight });
      }
    });
  } finally {
    cancelStreamFrame();
    if (activeStreamFlush === flushStreamBufferSync) {
      activeStreamFlush = undefined;
    }
    if (current === generation && controller === activeController) {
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
