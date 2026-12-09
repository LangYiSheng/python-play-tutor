<template>
  <section class="market-workspace market-zen">
    <div v-if="loading" class="market-state-card" role="status">
      <GameIcon name="spinner" class="market-spin" />
      <span>正在展开《Python 之禅》19 卷轴…</span>
    </div>
    <div v-else-if="loadError" class="market-state-card is-error" role="alert">
      <GameIcon name="alertCircle" />
      <p>{{ loadError }}</p>
      <button type="button" class="town-secondary" @click="loadState">
        <GameIcon name="refresh" /><span>重试</span>
      </button>
    </div>
    <div v-else class="market-book">
      <aside class="market-card zen-index-card">
        <GamePanelHeader
          icon="book"
          title="19 卷轴目录"
          :detail="`已藏 ${collectedCount}/${totalCount} 卷`"
        />
        <div class="zen-progress-box" data-tutorial-target="market-zen-stage">
          <div class="zen-progress-head">
            <strong>Pythonista 荣誉进度</strong>
            <span>{{ collectedCount }} / {{ totalCount }} 卷</span>
          </div>
          <progress
            class="support-progress-bar"
            aria-label="Python 之禅收集进度"
            :value="collectedCount"
            :max="Math.max(1, totalCount)"
          />
          <p class="zen-honor-tip" :class="{ 'is-complete': pythonistaUnlocked }">
            <GameIcon :name="pythonistaUnlocked ? 'award' : 'sparkles'" />
            <span v-if="pythonistaUnlocked">
              恭喜集齐全部 19 卷！已获授荣誉称号「Pythonista」，可前往松荫衣装铺佩戴。
            </span>
            <span v-else>
              集齐全部 {{ totalCount }} 卷即可自动获授荣誉称号「Pythonista」（还差 {{ Math.max(0, totalCount - collectedCount) }} 卷）。
            </span>
          </p>

          <div class="game-segmented zen-filter" role="group" aria-label="筛选卷轴">
            <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">全部</button>
            <button type="button" :aria-pressed="filter === 'owned'" @click="filter = 'owned'">已收藏</button>
            <button type="button" :aria-pressed="filter === 'locked'" @click="filter = 'locked'">未收藏</button>
          </div>
        </div>

        <nav class="zen-list" aria-label="Python 之禅卷轴列表">
          <p v-if="!filteredScrolls.length" class="town-empty">当前筛选下没有卷轴。</p>
          <button
            v-for="scroll in filteredScrolls"
            :key="scroll.id"
            type="button"
            class="zen-list-item"
            :class="{
              'is-current': selectedScroll?.id === scroll.id,
              'is-owned': scroll.owned,
            }"
            :aria-pressed="selectedScroll?.id === scroll.id"
            @click="selectedId = scroll.id"
          >
            <span class="zen-num">{{ String(scroll.order_index).padStart(2, "0") }}</span>
            <span class="zen-item-text">
              <strong class="zen-item-zh">{{ scroll.owned ? scroll.zh_line : `第 ${scroll.order_index} 卷 · 未解锁` }}</strong>
              <small v-if="scroll.owned" class="zen-item-en">{{ scroll.en_line }}</small>
              <small v-else class="zen-item-en is-locked">消耗 {{ scroll.price }} 松果解锁后研读</small>
            </span>
            <span v-if="scroll.owned" class="zen-state-icon is-owned" aria-label="已收藏">
              <GameIcon name="check" />
            </span>
            <span v-else class="zen-price-tag">{{ scroll.price }}</span>
          </button>
        </nav>
      </aside>

      <section class="market-card zen-reader-card">
        <GamePanelHeader
          icon="sparkles"
          :title="selectedScroll ? `第 ${selectedScroll.order_index} 卷 · Python 之禅` : '卷轴研读台'"
          :detail="selectedScroll ? (selectedScroll.owned ? '已收藏' : `${selectedScroll.price} 松果`) : undefined"
        >
          <template #actions>
            <span class="pinecone-pill" :aria-label="`当前松果余额 ${wallet.balance}`">
              <GameIcon name="leaf" />
              <span>{{ wallet.balance }} 松果</span>
            </span>
          </template>
        </GamePanelHeader>

        <main v-if="selectedScroll" class="zen-reader-body">
          <p v-if="actionError" class="market-inline-error" role="alert">
            <GameIcon name="alertCircle" />
            <span>{{ actionError }}</span>
          </p>

          <header class="zen-scroll-banner" :class="{ 'is-sealed': !selectedScroll.owned }">
            <span class="zen-banner-eyebrow">
              《Python 之禅》 · 第 {{ selectedScroll.order_index }} / {{ totalCount }} 卷
            </span>
            <template v-if="selectedScroll.owned">
              <h3 class="zen-en-quote">{{ selectedScroll.en_line }}</h3>
              <p class="zen-zh-quote">{{ selectedScroll.zh_line }}</p>
            </template>
            <template v-else>
              <h3 class="zen-en-quote is-sealed">第 {{ selectedScroll.order_index }} 卷 · 尚未解锁</h3>
              <p class="zen-zh-quote is-sealed">解锁此卷后可研读中英文原句、中文释义与前后代码重构示例</p>
            </template>
          </header>

          <template v-if="selectedScroll.owned">
            <section class="zen-explanation-card">
              <h4 class="game-card-title">
                <GameIcon name="hint" />
                <span>中文释义</span>
              </h4>
              <p>{{ selectedScroll.explanation }}</p>
            </section>

            <section class="zen-compare-grid" aria-label="Pythonic 前后对比代码示例">
              <article class="zen-code-card is-before">
                <header class="zen-code-head">
                  <GameIcon name="circleX" />
                  <span>重构前 · 不够 Pythonic</span>
                </header>
                <pre class="zen-code-pre"><code>{{ selectedScroll.bad_code }}</code></pre>
              </article>

              <article class="zen-code-card is-after">
                <header class="zen-code-head">
                  <GameIcon name="check" />
                  <span>重构后 · 更 Pythonic</span>
                  <button
                    type="button"
                    class="zen-copy-btn"
                    aria-label="复制推荐写法代码"
                    @click="copyCode(selectedScroll.good_code)"
                  >
                    <GameIcon name="copy" /><span>复制</span>
                  </button>
                </header>
                <pre class="zen-code-pre"><code>{{ selectedScroll.good_code }}</code></pre>
              </article>
            </section>
          </template>

          <section v-else class="zen-unlock-card">
            <GameIcon name="lock" class="zen-lock-icon" />
            <h4>尚未收藏此卷轴</h4>
            <p>
              使用松果收藏后，可永久研读本卷中文释义与「重构前 / 重构后」Python 代码对比卡片，并推进「Pythonista」荣誉称号进度。
            </p>
            <button
              type="button"
              class="town-primary zen-buy-btn"
              :disabled="busy || wallet.balance < selectedScroll.price"
              @click="buyScroll(selectedScroll)"
            >
              <GameIcon name="sparkles" />
              <span>
                {{
                  busy
                    ? "正在收藏…"
                    : `花费 ${selectedScroll.price} 松果收藏第 ${selectedScroll.order_index} 卷`
                }}
              </span>
            </button>
            <p v-if="wallet.balance < selectedScroll.price" class="zen-shortfall-note">
              松果不足，还差 {{ selectedScroll.price - wallet.balance }} 松果。完成章节任务升星可获得更多松果。
            </p>
          </section>

          <footer class="zen-nav-footer">
            <button
              type="button"
              class="town-secondary"
              :disabled="selectedIndex <= 0"
              @click="goRelative(-1)"
            >
              <GameIcon name="chevronLeft" /><span>上一卷</span>
            </button>
            <span class="zen-nav-counter">
              第 {{ selectedScroll.order_index }} / {{ totalCount }} 卷
            </span>
            <button
              type="button"
              class="town-secondary"
              :disabled="selectedIndex < 0 || selectedIndex >= filteredScrolls.length - 1"
              @click="goRelative(1)"
            >
              <span>下一卷</span><GameIcon name="chevron" />
            </button>
          </footer>
        </main>
        <p v-else class="town-empty">
          {{
            filter === "owned"
              ? "还没有收藏任何《Python 之禅》卷轴，切换至「全部」或「未收藏」开始研读吧。"
              : filter === "locked"
                ? "恭喜！全部《Python 之禅》卷轴均已收藏。"
                : "暂无可研读的《Python 之禅》卷轴。"
          }}
        </p>
      </section>
    </div>
    <TutorialSpotlight
      module-id="market_zen"
      target='[data-tutorial-target="market-zen-stage"]'
      placement="right"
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
import {
  fetchMarketState,
  purchaseMarketItem,
} from "../../shared/marketApi";
import type {
  MarketChangedPayload,
  MarketWallet,
  ZenScrollItem,
} from "../../shared/marketTypes";

const emit = defineEmits<{
  marketChanged: [payload: MarketChangedPayload];
}>();

const session = useSession();

const loading = ref(true);
const loadError = ref("");
const actionError = ref("");
const busy = ref(false);
const filter = ref<"all" | "owned" | "locked">("all");

const wallet = ref<MarketWallet>({ balance: 0, total_earned: 0, total_spent: 0 });
const scrolls = ref<ZenScrollItem[]>([]);
const selectedId = ref<string>("");
const serverPythonistaUnlocked = ref(false);

let loadSeq = 0;

const totalCount = computed(() => scrolls.value.length || 19);
const collectedCount = computed(() => scrolls.value.filter((s) => s.owned).length);
const pythonistaUnlocked = computed(
  () =>
    serverPythonistaUnlocked.value ||
    (scrolls.value.length >= 19 && collectedCount.value >= scrolls.value.length),
);

const filteredScrolls = computed(() => {
  if (filter.value === "owned") return scrolls.value.filter((s) => s.owned);
  if (filter.value === "locked") return scrolls.value.filter((s) => !s.owned);
  return scrolls.value;
});

const selectedScroll = computed(
  () =>
    filteredScrolls.value.find((s) => s.id === selectedId.value) ??
    filteredScrolls.value[0] ??
    null,
);

const selectedIndex = computed(() =>
  selectedScroll.value
    ? filteredScrolls.value.findIndex((s) => s.id === selectedScroll.value!.id)
    : -1,
);

function goRelative(delta: number) {
  const next = filteredScrolls.value[selectedIndex.value + delta];
  if (next) {
    actionError.value = "";
    selectedId.value = next.id;
  }
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    notify("已复制代码示例到剪贴板。");
  } catch {
    notify("当前环境暂不支持自动复制，请手动复制。");
  }
}

async function loadState() {
  const cid = session.classroomId;
  if (!cid) {
    loading.value = false;
    loadError.value = "请先加入班级后再访问 Python 之禅收藏馆。";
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
    serverPythonistaUnlocked.value = Boolean(data.pythonista_unlocked);
    const ownedSet = new Set(data.owned_item_ids ?? []);
    const rawScrolls: ZenScrollItem[] =
      data.zen_scrolls ??
      (data.catalog ?? [])
        .filter((item) => item.category === "zen_scroll")
        .map((item, idx) => {
          const meta = item.meta ?? {};
          return {
            id: item.id,
            order_index: Number(meta.order_index ?? idx + 1),
            en_line: String(meta.en_line ?? item.name),
            zh_line: String(meta.zh_line ?? item.description),
            explanation: String(meta.explanation ?? item.description),
            bad_code: String(meta.bad_code ?? ""),
            good_code: String(meta.good_code ?? ""),
            price: item.price,
            owned: Boolean(item.owned || ownedSet.has(item.id)),
          };
        });
    scrolls.value = rawScrolls
      .map((s) => ({ ...s, owned: Boolean(s.owned || ownedSet.has(s.id)) }))
      .sort((a, b) => a.order_index - b.order_index);
    if (!scrolls.value.some((s) => s.id === selectedId.value)) {
      selectedId.value =
        scrolls.value.find((s) => !s.owned)?.id ?? scrolls.value[0]?.id ?? "";
    }
  } catch (err) {
    if (seq !== loadSeq) return;
    loadError.value = err instanceof Error ? err.message : "Python 之禅收藏馆加载失败，请重试。";
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

async function buyScroll(scroll: ZenScrollItem) {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  if (wallet.value.balance < scroll.price) {
    actionError.value = `松果不足，还差 ${scroll.price - wallet.value.balance} 松果。`;
    return;
  }
  busy.value = true;
  actionError.value = "";
  try {
    const res = await purchaseMarketItem(cid, scroll.id);
    if (session.classroomId !== cid) return;
    wallet.value = res.wallet;
    if (res.zen_scrolls?.length) {
      const ownedSet = new Set(res.owned_item_ids ?? []);
      scrolls.value = res.zen_scrolls
        .map((s) => ({ ...s, owned: Boolean(s.owned || ownedSet.has(s.id)) }))
        .sort((a, b) => a.order_index - b.order_index);
    } else {
      scrolls.value = scrolls.value.map((s) =>
        s.id === scroll.id ? { ...s, owned: true } : s,
      );
      const updated = scrolls.value.find((s) => s.id === scroll.id);
      if (updated && !updated.en_line && !updated.zh_line) {
        void loadState();
      }
    }
    if (res.pythonista_unlocked) {
      serverPythonistaUnlocked.value = true;
    }
    emit("marketChanged", {
      wallet: res.wallet,
      ...(res.appearance ? { appearance: res.appearance } : {}),
    });
    if (pythonistaUnlocked.value) {
      notify("恭喜集齐 19 卷《Python 之禅》，荣誉称号「Pythonista」已解锁！");
    } else {
      notify(`已收藏第 ${scroll.order_index} 卷《Python 之禅》！`);
    }
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "卷轴收藏失败，请重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

watch(() => session.classroomId, () => {
  loadSeq++;
  actionError.value = "";
  busy.value = false;
  selectedId.value = "";
  void loadState();
});

onMounted(() => {
  void loadState();
});

onBeforeUnmount(() => {
  loadSeq++;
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

.market-book {
  display: grid;
  grid-template-columns: minmax(290px, 34%) minmax(0, 1fr);
  gap: var(--game-gap);
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.market-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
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

.zen-progress-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-bottom: 1px solid var(--game-line);
  background: var(--game-paper-raised);
}

.zen-progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--game-label-size);
}

.zen-progress-head strong {
  color: var(--game-forest);
}

.zen-progress-head span {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.zen-honor-tip {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid #dcc59b;
  border-radius: var(--game-control-radius);
  background: #fbf3df;
  color: #744f15;
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

.zen-honor-tip.is-complete {
  border-color: #9ab38f;
  background: #e8eddf;
  color: var(--game-forest);
  font-weight: 600;
}

.zen-honor-tip .game-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  margin-top: 2px;
}

.zen-filter button {
  flex: 1;
}

.zen-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 12px;
}

.zen-list-item {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  width: 100%;
  min-height: 54px;
  padding: 10px 12px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  text-align: left;
  color: inherit;
  cursor: pointer;
}

.zen-list-item.is-current {
  border-color: var(--game-forest);
  background: #e8eddf;
}

.zen-num {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: #ece4d2;
  color: var(--game-muted);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: var(--game-caption-size);
  font-weight: 700;
  flex-shrink: 0;
}

.zen-list-item.is-owned .zen-num {
  background: var(--game-forest);
  color: #fff4d8;
}

.zen-item-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  gap: 4px;
}

.zen-item-zh {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zen-item-en {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zen-state-icon {
  display: inline-flex;
  color: var(--game-forest);
  flex-shrink: 0;
}

.zen-state-icon .game-icon {
  width: 16px;
  height: 16px;
}

.zen-price-tag {
  padding: 1px 7px;
  border-radius: 999px;
  background: #f8e9c4;
  color: #825410;
  font-size: var(--game-caption-size);
  font-weight: 700;
  flex-shrink: 0;
}

.zen-reader-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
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

.zen-scroll-banner {
  padding: 16px 18px;
  border: 1px solid #d5ba86;
  border-radius: var(--game-control-radius);
  background: linear-gradient(180deg, #fffaf0 0%, #f7ecd2 100%);
}

.zen-scroll-banner.is-sealed {
  border-style: dashed;
  background: #f3ede0;
}

.zen-banner-eyebrow {
  display: block;
  margin-bottom: 6px;
  color: #8a5e19;
  font-size: var(--game-caption-size);
  font-weight: 700;
  letter-spacing: 0.02em;
}

.zen-en-quote {
  margin: 0 0 6px;
  color: var(--game-forest);
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 1.05rem;
  line-height: 1.45;
}

.zen-zh-quote {
  margin: 0;
  color: var(--game-ink);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
}

.zen-zh-quote.is-sealed {
  color: var(--game-muted);
  font-weight: 500;
  font-size: var(--game-label-size);
}

.zen-explanation-card {
  padding: 12px 14px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.zen-explanation-card p {
  margin: 8px 0 0;
  line-height: 1.7;
}

.zen-compare-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.zen-code-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  overflow: hidden;
  background: var(--game-paper-raised);
}

.zen-code-card.is-before {
  border-color: #d7b2a6;
}

.zen-code-card.is-after {
  border-color: #8eb095;
}

.zen-code-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.zen-code-head .game-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.zen-code-card.is-before .zen-code-head {
  background: #f6e7e1;
  color: #8c3d29;
}

.zen-code-card.is-after .zen-code-head {
  background: #e2ede3;
  color: var(--game-forest);
}

.zen-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  min-height: 26px;
  padding: 2px 8px;
  border: 1px solid #b8ccb9;
  background: #fffaf0;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
}

.zen-code-pre {
  margin: 0;
  padding: 12px;
  flex: 1;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: var(--game-caption-size);
  line-height: 1.55;
  overflow-x: auto;
}

.zen-code-card.is-before .zen-code-pre {
  background: #2f2624;
  color: #f4e4dc;
}

.zen-code-card.is-after .zen-code-pre {
  background: #1c352d;
  color: #f4ebd4;
}

.zen-unlock-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px 18px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  text-align: center;
}

.zen-lock-icon {
  width: 28px;
  height: 28px;
  color: #966a22;
}

.zen-unlock-card h4 {
  margin: 0;
  color: var(--game-forest);
}

.zen-unlock-card p {
  margin: 0;
  max-width: 44ch;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.6;
}

.zen-shortfall-note {
  color: #8a3529;
  font-size: var(--game-caption-size);
}

.zen-nav-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--game-line);
}

.zen-nav-counter {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 860px) {
  .market-book {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 38%) minmax(0, 1fr);
  }
  .zen-compare-grid {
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
