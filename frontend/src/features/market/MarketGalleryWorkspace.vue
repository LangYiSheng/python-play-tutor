<template>
  <section class="market-workspace market-gallery">
    <div v-if="loading" class="market-state-card" role="status">
      <GameIcon name="spinner" class="market-spin" />
      <span>正在布置学子展馆…</span>
    </div>
    <div v-else-if="loadError" class="market-state-card is-error" role="alert">
      <GameIcon name="alertCircle" />
      <p>{{ loadError }}</p>
      <button type="button" class="town-secondary" @click="loadState">
        <GameIcon name="refresh" /><span>重试</span>
      </button>
    </div>
    <section v-else class="market-card gallery-shell-card">
      <GamePanelHeader :tabs="true">
        <div
          class="gallery-tabs"
          role="tablist"
          aria-label="学子展馆展区"
          data-tutorial-target="market-gallery-tabs"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'frames'"
            @click="activeTab = 'frames'"
          >
            <GameIcon name="code" />
            <span>代码装裱</span>
            <small>({{ codeFrames.length }}/{{ FRAME_SLOTS.length }})</small>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'trophies'"
            @click="activeTab = 'trophies'"
          >
            <GameIcon name="award" />
            <span>学习纪念物</span>
            <small>({{ unlockedTrophyCount }}/{{ trophies.length }})</small>
          </button>
        </div>
        <template #actions>
          <span class="pinecone-pill" :aria-label="`当前松果余额 ${wallet.balance}`">
            <GameIcon name="leaf" />
            <span>{{ wallet.balance }} 松果</span>
          </span>
        </template>
      </GamePanelHeader>

      <div class="gallery-body">
        <p v-if="actionError" class="market-inline-error" role="alert">
          <GameIcon name="alertCircle" />
          <span>{{ actionError }}</span>
        </p>

        <!-- Tab 1: Code Framing -->
        <div v-if="activeTab === 'frames'" role="tabpanel" aria-label="代码装裱" class="frames-layout">
          <section class="gallery-subpanel">
            <div class="subpanel-head">
              <h3 class="game-card-title">
                <GameIcon name="code" />
                <span>我的代码画廊</span>
              </h3>
              <span class="subpanel-note">把你亲自写通的得意 Python 代码装进暖木相框，随时回看成长足迹</span>
            </div>

            <div class="framed-gallery">
              <article
                v-for="frameSlot in FRAME_SLOTS"
                :key="frameSlot.slot"
                class="code-frame-card"
                :class="{
                  'is-empty': !frameBySlot(frameSlot.slot),
                  'is-target': selectedFrameSlot === frameSlot.slot,
                }"
              >
                <div class="code-frame-mat">
                  <header class="frame-header">
                    <div class="frame-title-group">
                      <span class="frame-slot-tag">{{ frameSlot.label }}</span>
                      <strong>
                        {{
                          frameBySlot(frameSlot.slot)?.title ||
                            frameBySlot(frameSlot.slot)?.question_title ||
                            "虚位以待"
                        }}
                      </strong>
                    </div>
                    <span
                      v-if="frameBySlot(frameSlot.slot)?.chapter_title"
                      class="frame-chapter-pill"
                    >
                      {{ frameBySlot(frameSlot.slot)?.chapter_title }}
                    </span>
                  </header>

                  <template v-if="frameBySlot(frameSlot.slot)">
                    <pre class="frame-code-block"><code>{{ frameBySlot(frameSlot.slot)!.code }}</code></pre>
                    <div class="frame-caption-box">
                      <p v-if="frameBySlot(frameSlot.slot)!.note" class="frame-note">
                        “{{ frameBySlot(frameSlot.slot)!.note }}”
                      </p>
                      <p v-else class="frame-note is-muted">尚未写下编程心得</p>
                      <div class="frame-meta-row">
                        <span class="frame-date">
                          <GameIcon name="clock" />
                          <span>提交于 {{ formatDate(frameBySlot(frameSlot.slot)!.submitted_at) }}</span>
                        </span>
                        <div class="frame-actions">
                          <button
                            type="button"
                            class="town-secondary frame-mini-btn"
                            @click="copyCode(frameBySlot(frameSlot.slot)!.code)"
                          >
                            <GameIcon name="copy" /><span>复制</span>
                          </button>
                          <button
                            type="button"
                            class="town-secondary frame-mini-btn"
                            :disabled="busy"
                            @click="selectedFrameSlot = frameSlot.slot"
                          >
                            更换
                          </button>
                          <button
                            type="button"
                            class="town-secondary frame-mini-btn"
                            :disabled="busy"
                            @click="removeFrame(frameSlot.slot)"
                          >
                            撤下
                          </button>
                        </div>
                      </div>
                    </div>
                  </template>
                  <div v-else class="frame-empty-body">
                    <GameIcon name="code" />
                    <p>从右侧选择一道已正式通过的编程练习代码，装裱到「{{ frameSlot.label }}」吧。</p>
                    <button
                      type="button"
                      class="town-secondary"
                      @click="selectedFrameSlot = frameSlot.slot"
                    >
                      选择此相框
                    </button>
                  </div>
                </div>
              </article>
            </div>
          </section>

          <section class="gallery-subpanel frame-picker-panel">
            <div class="subpanel-head">
              <div class="picker-title-row">
                <h3 class="game-card-title">
                  <GameIcon name="sparkles" />
                  <span>挑选已通过的代码装裱</span>
                </h3>
                <span v-if="eligibleLoaded && eligibleTotal > 0" class="picker-count-pill">
                  共 {{ eligibleTotal }} 题
                </span>
              </div>
              <button
                type="button"
                class="town-secondary frame-mini-btn"
                :disabled="eligibleLoading"
                @click="loadEligibleCodes()"
              >
                <GameIcon name="refresh" /><span>刷新列表</span>
              </button>
            </div>

            <div class="frame-slot-picker">
              <span class="picker-label">装裱位置</span>
              <div class="game-segmented" role="group" aria-label="选择相框槽位">
                <button
                  v-for="fs in FRAME_SLOTS"
                  :key="fs.slot"
                  type="button"
                  :aria-pressed="selectedFrameSlot === fs.slot"
                  @click="selectedFrameSlot = fs.slot"
                >
                  {{ fs.label }}
                </button>
              </div>
            </div>

            <form
              v-if="eligibleLoaded && (eligibleUniqueQuestions > 0 || eligibleQuery)"
              class="eligible-search-form"
              aria-label="按题名搜索已通过代码"
              @submit.prevent="submitEligibleSearch"
            >
              <GameIcon name="search" class="eligible-search-icon" />
              <input
                v-model="eligibleSearchInput"
                type="search"
                class="eligible-search-input"
                maxlength="40"
                placeholder="搜索题名…"
                aria-label="搜索题名"
                @search="onEligibleSearchInput"
              />
              <button
                v-if="eligibleSearchInput || eligibleQuery"
                type="button"
                class="eligible-clear-btn"
                aria-label="清空搜索"
                @click="clearEligibleSearch"
              >
                清空
              </button>
              <button type="submit" class="town-secondary frame-mini-btn" :disabled="eligibleLoading">
                搜索
              </button>
            </form>

            <div v-if="eligibleLoading && !eligibleCodes.length" class="picker-status" role="status">
              <GameIcon name="spinner" class="market-spin" />
              <span>正在读取你已通过的编程练习记录…</span>
            </div>
            <div v-else-if="eligibleError && !eligibleCodes.length" class="picker-status is-error" role="alert">
              <GameIcon name="alertCircle" />
              <span>{{ eligibleError }}</span>
            </div>
            <div v-else-if="!eligibleCodes.length" class="town-empty">
              <GameIcon name="code" />
              <p v-if="eligibleQuery">
                没有找到匹配「{{ eligibleQuery }}」的已通过题目，试试换个关键词。
              </p>
              <p v-else>还没有可装裱的编程代码。去编程实验室完成并正式通过一道编程题再来挑选吧！</p>
            </div>
            <template v-else>
              <p v-if="eligibleError" class="market-inline-error" role="alert">
                <GameIcon name="alertCircle" />
                <span>{{ eligibleError }}</span>
              </p>
              <div class="eligible-list" role="listbox" aria-label="可装裱的编程提交">
                <button
                  v-for="item in eligibleCodes"
                  :key="item.submission_id"
                  type="button"
                  role="option"
                  class="eligible-item"
                  :aria-selected="selectedSubmissionId === item.submission_id"
                  @click="pickSubmission(item)"
                >
                  <div class="eligible-item-head">
                    <span class="eligible-title-wrap">
                      <strong>{{ item.question_title }}</strong>
                      <span
                        v-if="framedSlotLabelFor(item.submission_id)"
                        class="eligible-framed-tag"
                      >
                        {{ framedSlotLabelFor(item.submission_id) }}
                      </span>
                    </span>
                    <span class="eligible-date">{{ formatDate(item.submitted_at) }}</span>
                  </div>
                  <div class="eligible-item-sub">
                    <span v-if="item.chapter_title">
                      {{
                        item.chapter_order_index
                          ? `第 ${item.chapter_order_index} 章 · ${item.chapter_title}`
                          : item.chapter_title
                      }}
                    </span>
                    <span v-if="typeof item.passed_count === 'number' && typeof item.total_count === 'number'">
                      · {{ item.passed_count }}/{{ item.total_count }} 样例通过
                    </span>
                  </div>
                  <pre
                    v-if="selectedSubmissionId === item.submission_id"
                    class="eligible-code-snippet"
                  ><code>{{ snippet(item.code) }}</code></pre>
                </button>
              </div>

              <nav
                v-if="eligibleTotalPages > 1"
                class="eligible-pagination"
                aria-label="已通过代码分页"
              >
                <button
                  type="button"
                  class="town-secondary frame-mini-btn"
                  :disabled="eligibleLoading || eligiblePage <= 1"
                  @click="goToEligiblePage(eligiblePage - 1)"
                >
                  <GameIcon name="chevronLeft" /><span>上一页</span>
                </button>
                <span class="eligible-page-info">
                  第 {{ eligiblePage }} / {{ eligibleTotalPages }} 页 · 共 {{ eligibleTotal }} 题
                </span>
                <button
                  type="button"
                  class="town-secondary frame-mini-btn"
                  :disabled="eligibleLoading || eligiblePage >= eligibleTotalPages"
                  @click="goToEligiblePage(eligiblePage + 1)"
                >
                  <span>下一页</span><GameIcon name="chevron" />
                </button>
              </nav>

              <form v-if="selectedSubmission" class="frame-form" @submit.prevent="submitCodeFrame">
                <label class="town-field">
                  <span>装裱标题（必填）</span>
                  <input
                    v-model="frameTitle"
                    type="text"
                    maxlength="40"
                    required
                    placeholder="例如：我的第一个递归解"
                    :disabled="busy"
                  />
                </label>
                <label class="town-field">
                  <span>编程心得（选填，最多 120 字）</span>
                  <textarea
                    v-model="frameNote"
                    rows="2"
                    maxlength="120"
                    placeholder="记录解出这道题时的灵感或收获…"
                    :disabled="busy"
                  />
                </label>
                <button
                  type="submit"
                  class="town-primary frame-submit-btn"
                  :disabled="
                    busy ||
                    eligibleLoading ||
                    Boolean(eligibleError) ||
                    !frameTitle.trim() ||
                    wallet.balance < FRAME_COST
                  "
                >
                  <GameIcon name="save" />
                  <span>
                    {{
                      busy
                        ? "装裱中…"
                        : wallet.balance < FRAME_COST
                          ? `松果不足（需 ${FRAME_COST} 松果）`
                          : `装裱到「${selectedFrameSlotLabel}」· ${FRAME_COST} 松果`
                    }}
                  </span>
                </button>
              </form>
            </template>
          </section>
        </div>

        <!-- Tab 2: Learning Trophies -->
        <div v-else role="tabpanel" aria-label="学习纪念物" class="trophies-panel">
          <p v-if="!trophies.length" class="town-empty">
            <GameIcon name="award" />
            <span>完成章节探索、收集满星与 Python 之禅卷轴后，学习纪念物会自动陈列在这里。</span>
          </p>
          <div v-else class="trophy-grid">
            <article
              v-for="trophy in trophies"
              :key="trophy.id"
              class="trophy-card"
              :class="{ 'is-unlocked': trophy.unlocked }"
            >
              <span class="trophy-icon-box" aria-hidden="true">
                <span
                  v-if="trophy.unlocked && trophyIconStyle(trophy.icon)"
                  class="trophy-pixel-sprite"
                  :style="trophyIconStyle(trophy.icon)!"
                />
                <img
                  v-else-if="trophy.unlocked && trophy.icon && trophy.icon.startsWith('/')"
                  :src="withWorldAssetVersion(trophy.icon)"
                  alt=""
                  class="trophy-pixel-img"
                />
                <GameIcon v-else :name="trophy.unlocked ? 'award' : 'lock'" />
              </span>
              <div class="trophy-info">
                <div class="trophy-head">
                  <strong>{{ trophy.name }}</strong>
                  <span v-if="trophy.unlocked" class="pill-badge is-equipped">已点亮</span>
                  <span v-else class="pill-badge is-locked">待解锁</span>
                </div>
                <p class="trophy-desc">{{ trophy.description }}</p>
                <small v-if="trophy.unlocked && trophy.unlocked_at" class="trophy-meta">
                  获得于 {{ formatDate(trophy.unlocked_at) }}
                </small>
                <small v-else-if="trophy.progress_text" class="trophy-meta">
                  进度：{{ trophy.progress_text }}
                </small>
              </div>
            </article>
          </div>
        </div>
      </div>
    </section>
    <TutorialSpotlight
      module-id="market_gallery"
      target='[data-tutorial-target="market-gallery-tabs"]'
      placement="bottom"
      action-label="知道了"
      :active="!loading && !loadError"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import { notify } from "../../shared/api";
import { useSession } from "../../shared/session";
import { randomUUID } from "../../shared/uuid";
import { withWorldAssetVersion } from "../../game/config/srwAssets.config";
import { resolveSpriteThumbStyle } from "./pixelPreview";
import {
  clearCottageCodeFrame,
  fetchEligibleCodes,
  fetchMarketState,
  frameCottageCode,
} from "../../shared/marketApi";
import type {
  CottageCodeFrame,
  CottageDecorState,
  CottageTrophy,
  EligibleCodeItem,
  MarketChangedPayload,
  MarketWallet,
} from "../../shared/marketTypes";

const props = withDefaults(
  defineProps<{
    initialTab?: "frames" | "trophies";
  }>(),
  {
    initialTab: "frames",
  },
);

const emit = defineEmits<{
  marketChanged: [payload: MarketChangedPayload];
}>();

const session = useSession();

const FRAME_COST = 40;

const FRAME_SLOTS = [
  { slot: "frame_1", label: "1 号相框" },
  { slot: "frame_2", label: "2 号相框" },
  { slot: "frame_3", label: "3 号相框" },
] as const;

const activeTab = ref<"frames" | "trophies">(props.initialTab);
const loading = ref(true);
const loadError = ref("");
const actionError = ref("");
const busy = ref(false);

const wallet = ref<MarketWallet>({ balance: 0, total_earned: 0, total_spent: 0 });
const cottageDecor = ref<CottageDecorState>({
  placements: {},
  code_frames: [],
  trophies: [],
});

const eligibleCodes = ref<EligibleCodeItem[]>([]);
const eligibleTotal = ref(0);
const eligibleUniqueQuestions = ref(0);
const eligiblePage = ref(1);
const ELIGIBLE_PAGE_SIZE = 10;
const eligibleTotalPages = ref(1);
const eligibleSearchInput = ref("");
const eligibleQuery = ref("");
const eligibleLoading = ref(false);
const eligibleError = ref("");
const eligibleLoaded = ref(false);

const selectedFrameSlot = ref<string>("frame_1");
const selectedSubmissionId = ref<string>("");
const selectedSubmissionCache = ref<EligibleCodeItem | null>(null);
const frameTitle = ref("");
const frameNote = ref("");
const pendingFrameIdempotencyKey = ref<string | null>(null);

let loadSeq = 0;
let eligibleSeq = 0;

const codeFrames = computed<CottageCodeFrame[]>(() => cottageDecor.value.code_frames ?? []);
const trophies = computed<CottageTrophy[]>(() => cottageDecor.value.trophies ?? []);
const unlockedTrophyCount = computed(() => trophies.value.filter((t) => t.unlocked).length);

const selectedSubmission = computed(
  () =>
    eligibleCodes.value.find((c) => c.submission_id === selectedSubmissionId.value) ??
    (selectedSubmissionCache.value?.submission_id === selectedSubmissionId.value
      ? selectedSubmissionCache.value
      : null),
);

const selectedFrameSlotLabel = computed(
  () => FRAME_SLOTS.find((fs) => fs.slot === selectedFrameSlot.value)?.label ?? selectedFrameSlot.value,
);

function framedSlotLabelFor(submissionId: string): string {
  const matched = codeFrames.value.find((f) => f.submission_id === submissionId);
  if (!matched) return "";
  return FRAME_SLOTS.find((fs) => fs.slot === matched.slot)?.label ?? "已装裱";
}

function trophyIconStyle(icon?: string | null): Record<string, string> | null {
  if (!icon || !icon.startsWith("/")) return null;
  return resolveSpriteThumbStyle(icon, { scale: 1 });
}

function frameBySlot(slot: string): CottageCodeFrame | undefined {
  return codeFrames.value.find((f) => f.slot === slot);
}

function formatDate(raw: string): string {
  if (!raw) return "近期";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10);
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function snippet(code: string): string {
  const lines = code.split(/\r?\n/);
  const head = lines.slice(0, 6);
  return head.join("\n") + (lines.length > 6 ? "\n…" : "");
}

function pickSubmission(item: EligibleCodeItem) {
  selectedSubmissionId.value = item.submission_id;
  selectedSubmissionCache.value = item;
  frameTitle.value = item.question_title || "我的 Python 代码";
  pendingFrameIdempotencyKey.value = null;
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    notify("已复制代码到剪贴板。");
  } catch {
    notify("当前环境暂不支持自动复制，请手动选中代码复制。");
  }
}

async function loadState() {
  const cid = session.classroomId;
  if (!cid) {
    loading.value = false;
    loadError.value = "请先加入班级后再访问学子展馆。";
    return;
  }
  const seq = ++loadSeq;
  loading.value = true;
  loadError.value = "";
  actionError.value = "";
  try {
    const data = await fetchMarketState(cid);
    if (seq !== loadSeq || session.classroomId !== cid) return;
    wallet.value = data.wallet;
    cottageDecor.value = data.cottage_decor ?? {
      placements: {},
      code_frames: [],
      trophies: [],
    };
  } catch (err) {
    if (seq !== loadSeq) return;
    loadError.value = err instanceof Error ? err.message : "学子展馆加载失败，请重试。";
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

async function loadEligibleCodes(targetPage = eligiblePage.value) {
  const cid = session.classroomId;
  if (!cid) return;
  const seq = ++eligibleSeq;
  eligibleLoading.value = true;
  eligibleError.value = "";
  const safePage = Math.max(1, targetPage);
  try {
    const res = await fetchEligibleCodes(cid, {
      page: safePage,
      page_size: ELIGIBLE_PAGE_SIZE,
      q: eligibleQuery.value,
    });
    if (seq !== eligibleSeq || session.classroomId !== cid) return;
    const items = res.items ?? [];
    eligibleCodes.value = items;
    eligibleTotal.value = res.total ?? items.length;
    eligibleUniqueQuestions.value = res.unique_questions ?? eligibleTotal.value;
    eligiblePage.value = res.page ?? safePage;
    eligibleTotalPages.value = Math.max(
      1,
      res.total_pages ?? Math.ceil(eligibleTotal.value / ELIGIBLE_PAGE_SIZE),
    );
    eligibleLoaded.value = true;
    if (
      items.length &&
      (!selectedSubmissionId.value ||
        !items.some((c) => c.submission_id === selectedSubmissionId.value))
    ) {
      pickSubmission(items[0]!);
    }
  } catch (err) {
    if (seq !== eligibleSeq) return;
    eligibleError.value = err instanceof Error ? err.message : "可装裱代码加载失败，请重试。";
  } finally {
    if (seq === eligibleSeq) eligibleLoading.value = false;
  }
}

function submitEligibleSearch() {
  eligibleQuery.value = eligibleSearchInput.value.trim();
  void loadEligibleCodes(1);
}

function onEligibleSearchInput() {
  const next = eligibleSearchInput.value.trim();
  if (next !== eligibleQuery.value) {
    eligibleQuery.value = next;
    void loadEligibleCodes(1);
  }
}

function clearEligibleSearch() {
  eligibleSearchInput.value = "";
  eligibleQuery.value = "";
  void loadEligibleCodes(1);
}

function goToEligiblePage(page: number) {
  const bounded = Math.max(1, Math.min(eligibleTotalPages.value, page));
  if (bounded === eligiblePage.value && !eligibleError.value) return;
  void loadEligibleCodes(bounded);
}

async function submitCodeFrame() {
  const cid = session.classroomId;
  const title = frameTitle.value.trim();
  if (!cid || busy.value || !selectedSubmission.value || !title) return;
  busy.value = true;
  actionError.value = "";
  if (!pendingFrameIdempotencyKey.value) {
    pendingFrameIdempotencyKey.value = randomUUID();
  }
  try {
    const nextDecor = await frameCottageCode({
      classroom_id: cid,
      slot: selectedFrameSlot.value,
      submission_id: selectedSubmission.value.submission_id,
      title,
      note: frameNote.value.trim(),
      idempotency_key: pendingFrameIdempotencyKey.value,
    });
    if (session.classroomId !== cid) return;
    cottageDecor.value = nextDecor;
    pendingFrameIdempotencyKey.value = null;
    frameNote.value = "";
    const nextWallet: MarketWallet = nextDecor.wallet ?? {
      ...wallet.value,
      balance: Math.max(0, wallet.value.balance - FRAME_COST),
      total_spent: wallet.value.total_spent + FRAME_COST,
    };
    wallet.value = nextWallet;
    emit("marketChanged", { wallet: nextWallet, cottageDecor: nextDecor });
    notify(`已将「${title}」装裱到「${selectedFrameSlotLabel.value}」！`);
  } catch (err) {
    if (session.classroomId !== cid) return;
    // Preserve pendingFrameIdempotencyKey so immediate retry reuses the same key.
    actionError.value = err instanceof Error ? err.message : "代码装裱失败，请重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

async function removeFrame(slot: string) {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  busy.value = true;
  actionError.value = "";
  try {
    const nextDecor = await clearCottageCodeFrame(cid, slot);
    if (session.classroomId !== cid) return;
    cottageDecor.value = nextDecor;
    emit("marketChanged", { cottageDecor: nextDecor });
    notify("已撤下该相框的装裱代码。");
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "撤下相框失败，请重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

watch([selectedFrameSlot, selectedSubmissionId, frameTitle, frameNote], () => {
  pendingFrameIdempotencyKey.value = null;
});

watch(
  () => props.initialTab,
  (tab) => {
    if (tab) activeTab.value = tab;
  },
);

watch(activeTab, (tab) => {
  actionError.value = "";
  if (tab === "frames" && !eligibleLoaded.value) {
    void loadEligibleCodes();
  }
});

watch(
  () => session.classroomId,
  () => {
    loadSeq++;
    eligibleSeq++;
    eligibleCodes.value = [];
    eligibleTotal.value = 0;
    eligibleError.value = "";
    eligibleLoading.value = false;
    eligibleLoaded.value = false;
    eligiblePage.value = 1;
    eligibleTotalPages.value = 1;
    eligibleQuery.value = "";
    eligibleSearchInput.value = "";
    eligibleUniqueQuestions.value = 0;
    selectedSubmissionId.value = "";
    selectedSubmissionCache.value = null;
    actionError.value = "";
    busy.value = false;
    pendingFrameIdempotencyKey.value = null;
    void loadState();
    if (activeTab.value === "frames") void loadEligibleCodes(1);
  },
);

onMounted(() => {
  void loadState();
  if (activeTab.value === "frames") {
    void loadEligibleCodes();
  }
});

onBeforeUnmount(() => {
  loadSeq++;
  eligibleSeq++;
});
</script>

<style scoped>
.market-workspace {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  color: var(--game-ink);
}

.market-state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex: 1;
  padding: 24px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
  color: var(--game-muted);
  text-align: center;
}

.market-state-card.is-error {
  color: #8a3529;
}

.market-spin {
  width: 24px;
  height: 24px;
  animation: market-spin 0.9s linear infinite;
}

@keyframes market-spin {
  to {
    transform: rotate(360deg);
  }
}

.market-card {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
}

.gallery-tabs {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  overflow-x: auto;
}

.gallery-tabs small {
  color: var(--game-muted);
  font-weight: 500;
}

.pinecone-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border: 1px solid #d5ba86;
  border-radius: 999px;
  background: #fbf0d5;
  color: #7c5215;
  font-size: var(--game-caption-size);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.pinecone-pill .game-icon {
  width: 14px;
  height: 14px;
  color: #a96d1a;
}

.gallery-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--game-panel-padding);
}

.market-inline-error {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid #d59f92;
  border-radius: var(--game-control-radius);
  background: #faebe6;
  color: #8a3529;
  font-size: var(--game-caption-size);
}

.frames-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.gallery-subpanel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.subpanel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.subpanel-note {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.framed-gallery {
  display: grid;
  gap: 12px;
}

.code-frame-card {
  padding: 6px;
  border: 2px solid #c69c56;
  border-radius: var(--game-radius);
  background: linear-gradient(135deg, #d7b272 0%, #b5853c 100%);
}

.code-frame-card.is-empty {
  border-style: dashed;
  border-color: #cbb896;
  background: #eee7d6;
}

.code-frame-card.is-target {
  box-shadow: 0 0 0 2px var(--game-forest);
}

.code-frame-mat {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 7px;
  background: #fffaf0;
}

.frame-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.frame-title-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.frame-title-group strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
}

.frame-slot-tag {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f5e5be;
  color: #7c5112;
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.frame-chapter-pill {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.frame-code-block {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid #1b342b;
  border-radius: 6px;
  background: #1c352d;
  color: #f6ebd5;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: var(--game-caption-size);
  line-height: 1.55;
  overflow-x: auto;
  max-height: 220px;
}

.frame-caption-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.frame-note {
  margin: 0;
  padding: 8px 10px;
  border-left: 3px solid var(--game-gold);
  background: #fbf3df;
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.frame-note.is-muted {
  color: var(--game-muted);
}

.frame-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.frame-date {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.frame-date .game-icon {
  width: 14px;
  height: 14px;
}

.frame-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.frame-mini-btn {
  min-height: 28px;
  padding: 3px 9px;
  font-size: var(--game-caption-size);
}

.frame-empty-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 14px 10px;
  color: var(--game-muted);
  text-align: center;
  font-size: var(--game-caption-size);
}

.frame-empty-body .game-icon {
  width: 22px;
  height: 22px;
}

.frame-empty-body p {
  margin: 0;
}

.frame-slot-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.picker-label {
  font-size: var(--game-label-size);
  font-weight: 600;
  color: var(--game-forest);
}

.picker-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.picker-status.is-error {
  color: #8a3529;
}

.picker-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.picker-count-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f3ead4;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.eligible-search-form {
  display: flex;
  align-items: center;
  gap: 6px;
}

.eligible-search-icon {
  width: 15px;
  height: 15px;
  color: var(--game-muted);
  flex-shrink: 0;
}

.eligible-search-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 4px 8px;
  border: 1px solid var(--game-line);
  border-radius: 6px;
  background: var(--game-paper);
  color: var(--game-ink);
  font-size: var(--game-caption-size);
}

.eligible-clear-btn {
  border: 0;
  background: transparent;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  padding: 2px 6px;
  cursor: pointer;
}

.eligible-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 290px;
  overflow: auto;
  overscroll-behavior: contain;
}

.eligible-item {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 4px;
  width: 100%;
  padding: 9px 10px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper);
  text-align: left;
  color: inherit;
  cursor: pointer;
}

.eligible-item[aria-selected="true"] {
  border-color: var(--game-forest);
  background: #e8eddf;
}

.eligible-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.eligible-title-wrap {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.eligible-item-head strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  line-height: 1.35;
}

.eligible-framed-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: #f5e5be;
  color: #7c5112;
  font-size: 0.7rem;
  font-weight: 700;
}

.eligible-date,
.eligible-item-sub {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.35;
}

.eligible-code-snippet {
  margin: 4px 0 0;
  padding: 8px 10px;
  border-radius: 5px;
  background: #223d34;
  color: #f2e7d0;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 0.75rem;
  line-height: 1.45;
  max-height: 132px;
  overflow: auto;
  white-space: pre-wrap;
}

.eligible-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.eligible-page-info {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.frame-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--game-line);
}

.frame-submit-btn {
  width: 100%;
}

.trophy-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px;
}

.trophy-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: #f2ece0;
}

.trophy-card.is-unlocked {
  border-color: #d6ba84;
  background: var(--game-paper-raised);
}

.trophy-icon-box {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 8px;
  background: #e5dcc9;
  color: var(--game-muted);
  flex-shrink: 0;
}

.trophy-card.is-unlocked .trophy-icon-box {
  background: var(--game-forest);
  color: var(--game-gold);
}

.trophy-pixel-img {
  width: 24px;
  height: 24px;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

.trophy-pixel-sprite {
  display: inline-block;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

.trophy-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.trophy-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

.trophy-head strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
}

.trophy-desc {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

.trophy-meta {
  color: #825614;
  font-size: var(--game-caption-size);
}

.pill-badge {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: var(--game-caption-size);
  font-weight: 600;
  white-space: nowrap;
}

.pill-badge.is-equipped {
  background: #d5e6c8;
  color: var(--game-forest);
}

.pill-badge.is-locked {
  background: #ebe3d5;
  color: var(--game-muted);
}

@media (max-width: 900px) {
  .frames-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .market-spin {
    animation: none;
  }
}

html[data-reduced-motion="true"] .market-spin {
  animation: none;
}
</style>
