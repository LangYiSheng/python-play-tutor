<template>
  <section
    class="cottage-editor-overlay"
    aria-label="小屋装修模式"
    :data-escape-layer="hasLocalEscapeLayer ? 'true' : undefined"
  >
    <!-- Floating Top Compact Toolbar -->
    <header class="editor-topbar">
      <div class="editor-topbar-left">
        <div class="editor-brand">
          <GameIcon name="building" class="editor-brand-icon" />
          <h2 class="editor-title">小屋装修模式</h2>
          <span class="editor-count-pill" :title="`当前已摆 ${draftItems.length} 件，上限 40 件`">
            {{ draftItems.length }}/{{ COTTAGE_MAX_ITEMS }}
          </span>
          <span v-if="isDirty" class="editor-dirty-dot" title="有尚未保存的布置改动">未保存</span>
        </div>

        <div class="editor-history-group" role="group" aria-label="布局编辑操作">
          <button
            type="button"
            class="editor-tool-btn"
            :disabled="!canUndo || editLocked"
            title="撤销上一步 (Ctrl+Z)"
            aria-label="撤销 (Ctrl+Z)"
            @click="undo"
          >
            <GameIcon name="reset" />
            <span>撤销</span>
          </button>
          <button
            type="button"
            class="editor-tool-btn"
            :disabled="!canRedo || editLocked"
            title="重做下一步 (Ctrl+Y)"
            aria-label="重做 (Ctrl+Y)"
            @click="redo"
          >
            <GameIcon name="refresh" />
            <span>重做</span>
          </button>
          <button
            type="button"
            class="editor-tool-btn"
            :disabled="(draftItems.length === 0 && ghostItems.length === 0) || editLocked"
            title="将当前小屋内已摆家具全部收回仓库"
            @click="clearAllFurniture"
          >
            <GameIcon name="circleX" />
            <span>全部收回</span>
          </button>
        </div>

        <div
          v-if="presets.length"
          class="editor-preset-picker"
          data-tutorial-target="cottage-preset-picker"
        >
          <GameSelect
            v-model="selectedPresetKey"
            class="editor-preset-select"
            :options="presetOptions"
            :disabled="loading || editLocked"
            placeholder="一键主题预设"
            aria-label="一键主题预设"
            @update:model-value="onPresetSelected"
          />
        </div>
      </div>

      <div class="editor-topbar-right">
        <span class="editor-pinecone-pill" :aria-label="`当前松果余额 ${wallet.balance}`">
          <span
            v-if="pineconeCoinStyle"
            class="editor-pinecone-icon"
            :style="pineconeCoinStyle"
            aria-hidden="true"
          />
          <img
            v-else
            :src="pineconeCoinUrl"
            alt=""
            width="15"
            height="15"
            class="editor-pinecone-icon"
          />
          <span>{{ wallet.balance }} 松果</span>
        </span>
        <button
          type="button"
          class="editor-cancel-btn"
          :disabled="saving || batchBusy"
          @click="requestCancel"
        >
          取消
        </button>
        <button
          type="button"
          class="editor-save-btn"
          data-tutorial-target="cottage-save-btn"
          :disabled="loading || saving || batchBusy || Boolean(loadError) || !layoutLoaded"
          @click="submitLayout()"
        >
          <GameIcon :name="saving ? 'spinner' : 'save'" :class="{ 'editor-spin': saving }" />
          <span>{{ saving ? "保存中…" : "保存布置" }}</span>
        </button>
      </div>
    </header>

    <!-- Middle Click-Through Canvas Zone (only status pills & selection bar catch pointers) -->
    <div class="editor-canvas-passthrough">
      <div v-if="loading" class="editor-center-card" role="status">
        <GameIcon name="spinner" class="editor-spin" />
        <span>正在读取小屋布局与家具目录…</span>
      </div>

      <div v-else-if="loadError" class="editor-center-card is-error" role="alert">
        <GameIcon name="alertCircle" />
        <p>{{ loadError }}</p>
        <div class="editor-center-actions">
          <button type="button" class="town-secondary" @click="loadLayout()">
            <GameIcon name="refresh" /><span>重试</span>
          </button>
          <button type="button" class="town-secondary" @click="emit('close')">返回小屋</button>
        </div>
      </div>

      <template v-else>
        <!-- Top floating notices -->
        <div class="editor-notices-stack">
          <div v-if="draftRestoredNotice" class="editor-notice-pill is-draft" role="status">
            <GameIcon name="sparkles" />
            <span>已自动恢复上次未保存草稿</span>
            <button type="button" class="notice-link-btn" @click="revertToServerLayout">
              还原已保存布局
            </button>
            <button
              type="button"
              class="notice-close-btn"
              aria-label="关闭草稿提示"
              @click="draftRestoredNotice = false"
            >
              <GameIcon name="close" />
            </button>
          </div>

          <div
            v-if="actionError"
            class="editor-notice-pill is-error"
            role="alert"
          >
            <GameIcon name="alertCircle" />
            <span>{{ actionError }}</span>
            <button
              type="button"
              class="notice-close-btn"
              aria-label="关闭错误提示"
              @click="actionError = ''"
            >
              <GameIcon name="close" />
            </button>
          </div>

          <div
            v-else-if="activeToolHint"
            class="editor-notice-pill"
            :class="{ 'is-warn': Boolean(hoverInvalidReason) }"
            role="status"
          >
            <GameIcon :name="hoverInvalidReason ? 'alertCircle' : 'crosshair'" />
            <span>{{ hoverInvalidReason || activeToolHint }}</span>
            <button
              type="button"
              class="notice-link-btn"
              @click="cancelActiveTool"
            >
              取消选中
            </button>
          </div>
        </div>

        <!-- Floating Quick-Action Capsule for Selected Placed Furniture -->
        <div
          v-if="selectedItem && selectedSpec && !placingItemId"
          class="editor-selection-pill"
          :style="selectionPillStyle"
          role="region"
          aria-label="已选家具操作"
        >
          <div class="selection-info">
            <strong>{{ selectedSpec.name }}</strong>
            <span v-if="selectedVariantLabel" class="selection-variant">{{ selectedVariantLabel }}</span>
            <small class="selection-drag-tip">可直接拖动</small>
          </div>
          <div class="selection-actions">
            <button
              type="button"
              class="selection-btn"
              :class="{ 'is-active': movingInstanceId === selectedItem.instanceId }"
              @click="toggleMoveSelected"
            >
              <GameIcon name="navigation" />
              <span>{{ movingInstanceId === selectedItem.instanceId ? "点房间落位" : "移动" }}</span>
            </button>
            <button
              v-if="selectedSpec.variants.length > 1"
              type="button"
              class="selection-btn"
              @click="cycleSelectedVariant"
            >
              <GameIcon name="sparkles" />
              <span>换款 ({{ selectedVariantIndex + 1 }}/{{ selectedSpec.variants.length }})</span>
            </button>
            <button
              type="button"
              class="selection-btn is-danger"
              @click="removeSelectedItem"
            >
              <GameIcon name="close" />
              <span>收回</span>
            </button>
          </div>
        </div>

        <!-- Preset Missing Items Banner -->
        <div
          v-if="presetMissingSummary.items.length > 0"
          class="editor-preset-banner"
          role="region"
          aria-label="主题预设缺失家具提示"
        >
          <div class="preset-banner-copy">
            <GameIcon name="sparkles" class="preset-banner-icon" />
            <span>
              <strong>「{{ activePresetObj?.name }}」</strong>预设预览中：还差
              <strong>{{ presetMissingSummary.totalUnits }}</strong> 件家具（画布金色虚影），共
              <strong>{{ presetMissingSummary.totalCost }} 松果</strong>
            </span>
          </div>
          <div class="preset-banner-actions">
            <button
              type="button"
              class="town-primary preset-buy-btn"
              :disabled="batchBusy"
              @click="openBatchConfirm"
            >
              一键补齐并套用（{{ presetMissingSummary.totalCost }} 松果）
            </button>
            <button
              type="button"
              class="town-secondary preset-keep-btn"
              :disabled="batchBusy"
              @click="dismissPresetGhosts"
            >
              仅保留已拥有
            </button>
          </div>
        </div>
      </template>
    </div>

    <!-- Bottom Collapsible Modern Furniture Drawer -->
    <aside
      v-if="!loading && !loadError"
      class="editor-drawer"
      :class="{ 'is-collapsed': drawerCollapsed }"
      data-tutorial-target="cottage-drawer"
      aria-label="家具仓库与商店抽屉"
    >
      <div class="drawer-header">
        <div class="drawer-categories" role="tablist" aria-label="家具分类">
          <button
            v-for="cat in CATEGORY_TABS"
            :key="cat.key"
            type="button"
            role="tab"
            class="cat-pill"
            :aria-selected="activeCategory === cat.key"
            @click="selectCategory(cat.key)"
          >
            <span>{{ cat.label }}</span>
            <small v-if="cat.key !== 'all'">{{ categoryCount(cat.key) }}</small>
          </button>
        </div>

        <div class="drawer-controls">
          <button
            type="button"
            class="drawer-filter-pill"
            :aria-pressed="ownedOnly"
            @click="toggleOwnedFilter"
          >
            仅看已拥有
          </button>
          <button
            type="button"
            class="drawer-toggle-btn"
            :aria-expanded="!drawerCollapsed"
            @click="drawerCollapsed = !drawerCollapsed"
          >
            <GameIcon name="chevronDown" class="drawer-chevron" :class="{ 'is-up': drawerCollapsed }" />
            <span>{{ drawerCollapsed ? "展开家具栏" : "收起" }}</span>
          </button>
        </div>
      </div>

      <div v-show="!drawerCollapsed" class="drawer-body">
        <p v-if="!filteredCatalog.length" class="drawer-empty">
          当前分类下暂无符合条件的家具。
        </p>
        <div v-else class="drawer-cards-strip">
          <article
            v-for="item in filteredCatalog"
            :key="item.id"
            class="drawer-card"
            :class="{
              'is-active': placingItemId === item.id,
              'is-owned': ownedCount(item.id) > 0,
            }"
          >
            <button
              type="button"
              class="drawer-card-main"
              :aria-pressed="placingItemId === item.id"
              @click="onCardMainClick(item)"
            >
              <div class="drawer-thumb">
                <span
                  v-if="thumbStyleById[item.id]"
                  class="drawer-frame-sprite"
                  :style="thumbStyleById[item.id]!"
                  role="img"
                  :aria-label="item.name"
                />
                <img
                  v-else
                  :src="resolveThumbUrl(item)"
                  :alt="item.name"
                  class="drawer-pixel-img"
                />
                <span class="drawer-footprint-badge">
                  {{ item.footprint_w }}×{{ item.footprint_d }}
                </span>
                <span v-if="item.variants.length > 1" class="drawer-tag-badge">
                  {{ item.variants.length }}款
                </span>
                <span v-else-if="item.surface" class="drawer-tag-badge">可置摆件</span>
                <span v-else-if="item.layer === 'wall'" class="drawer-tag-badge">北墙</span>
              </div>

              <div class="drawer-card-info">
                <strong class="drawer-card-name" :title="item.name">{{ item.name }}</strong>
                <div class="drawer-card-stats">
                  <span
                    class="drawer-qty-badge"
                    :class="{ 'has-stock': ownedCount(item.id) > placedCount(item.id) }"
                  >
                    已摆 {{ placedCount(item.id) }} / 已有 {{ ownedCount(item.id) }}
                  </span>
                  <span class="drawer-price-text">{{ item.price }} 松果</span>
                </div>
              </div>
            </button>

            <div class="drawer-card-foot">
              <button
                v-if="ownedCount(item.id) === 0"
                type="button"
                class="drawer-action-btn is-buy"
                :disabled="buyingItemId === item.id || wallet.balance < item.price"
                @click="buyAndSelectFurniture(item)"
              >
                {{
                  buyingItemId === item.id
                    ? "购买中…"
                    : wallet.balance < item.price
                      ? "松果不足"
                      : `购买 · ${item.price}`
                }}
              </button>
              <template v-else-if="placedCount(item.id) < ownedCount(item.id)">
                <button
                  type="button"
                  class="drawer-action-btn is-place"
                  :class="{ 'is-selected': placingItemId === item.id }"
                  @click="togglePlaceItem(item)"
                >
                  {{ placingItemId === item.id ? "点击房间放置" : "摆放" }}
                </button>
                <button
                  v-if="ownedCount(item.id) < item.max_owned"
                  type="button"
                  class="drawer-plus-btn"
                  :disabled="buyingItemId === item.id || wallet.balance < item.price"
                  :title="
                    wallet.balance < item.price
                      ? `松果不足（需 ${item.price} 松果）`
                      : `再买 1 件（${item.price} 松果，上限 ${item.max_owned} 件）`
                  "
                  :aria-label="`再购买一件${item.name}`"
                  @click="buyAndSelectFurniture(item)"
                >
                  <GameIcon name="plus" />
                </button>
              </template>
              <button
                v-else-if="ownedCount(item.id) < item.max_owned"
                type="button"
                class="drawer-action-btn is-buy-more"
                :disabled="buyingItemId === item.id || wallet.balance < item.price"
                @click="buyAndSelectFurniture(item)"
              >
                {{
                  buyingItemId === item.id
                    ? "购买中…"
                    : wallet.balance < item.price
                      ? "松果不足"
                      : `增购 +1 · ${item.price}`
                }}
              </button>
              <button
                v-else
                type="button"
                class="drawer-action-btn is-maxed"
                disabled
              >
                已全摆 ({{ ownedCount(item.id) }}/{{ item.max_owned }})
              </button>
            </div>
          </article>
        </div>
      </div>
    </aside>

    <!-- Modal 1: Preset Batch Purchase Confirmation -->
    <div
      v-if="batchConfirmOpen"
      class="editor-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="确认一键补齐家具"
      data-escape-layer="true"
    >
      <div class="editor-modal-card">
        <header class="editor-modal-head">
          <h3>
            <GameIcon name="sparkles" />
            <span>确认补齐「{{ activePresetObj?.name }}」缺失家具</span>
          </h3>
          <button
            type="button"
            class="modal-close-btn"
            aria-label="关闭弹窗"
            :disabled="batchBusy"
            @click="batchConfirmOpen = false"
          >
            <GameIcon name="close" />
          </button>
        </header>

        <p class="editor-modal-lead">
          以下 {{ presetMissingSummary.totalUnits }} 件家具将以单笔交易购入，并立即应用到小屋布置中：
        </p>

        <ul class="batch-items-list">
          <li v-for="entry in presetMissingSummary.items" :key="entry.item.id" class="batch-item-row">
            <span class="batch-item-name">
              <strong>{{ entry.item.name }}</strong>
              <small>×{{ entry.count }}</small>
            </span>
            <span class="batch-item-cost">{{ entry.item.price * entry.count }} 松果</span>
          </li>
        </ul>

        <div class="batch-summary-box">
          <div>
            <span>合计需付</span>
            <strong class="batch-total-val">{{ presetMissingSummary.totalCost }} 松果</strong>
          </div>
          <div>
            <span>当前余额</span>
            <span>{{ wallet.balance }} 松果</span>
          </div>
          <p v-if="wallet.balance < presetMissingSummary.totalCost" class="batch-shortage">
            松果不足，还差 {{ presetMissingSummary.totalCost - wallet.balance }} 松果。
          </p>
        </div>

        <p v-if="batchError" class="modal-inline-error" role="alert">{{ batchError }}</p>

        <footer class="editor-modal-actions">
          <button
            type="button"
            class="town-secondary"
            :disabled="batchBusy"
            @click="batchConfirmOpen = false"
          >
            取消
          </button>
          <button
            type="button"
            class="town-primary batch-confirm-submit"
            :disabled="batchBusy || wallet.balance < presetMissingSummary.totalCost"
            @click="confirmBatchPurchase"
          >
            <GameIcon :name="batchBusy ? 'spinner' : 'check'" :class="{ 'editor-spin': batchBusy }" />
            <span>
              {{
                batchBusy
                  ? "正在购买并套用…"
                  : `确认支付 ${presetMissingSummary.totalCost} 松果并套用`
              }}
            </span>
          </button>
        </footer>
      </div>
    </div>

    <!-- Modal 2: 409 Optimistic Lock Conflict -->
    <div
      v-if="conflictOpen"
      class="editor-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="布局版本冲突处理"
      data-escape-layer="true"
    >
      <div class="editor-modal-card">
        <header class="editor-modal-head">
          <h3>
            <GameIcon name="alertCircle" />
            <span>小屋布局已在其他窗口更新</span>
          </h3>
        </header>
        <p class="editor-modal-lead">
          {{ conflictMessage || "服务器上的小屋布局版本号已变化。你可以载入最新布局，或保留当前草稿重新提交。" }}
        </p>
        <footer class="editor-modal-actions">
          <button
            type="button"
            class="town-secondary conflict-reload-btn"
            :disabled="saving"
            @click="resolveConflictByReloading"
          >
            载入最新布局
          </button>
          <button
            type="button"
            class="town-primary conflict-resubmit-btn"
            :disabled="saving"
            @click="resolveConflictByResubmitting"
          >
            保留我的草稿重新提交
          </button>
        </footer>
      </div>
    </div>

    <!-- Modal 3: Unsaved Draft Cancel Choice -->
    <div
      v-if="exitConfirmOpen"
      class="editor-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="离开装修模式确认"
      data-escape-layer="true"
    >
      <div class="editor-modal-card">
        <header class="editor-modal-head">
          <h3>
            <GameIcon name="building" />
            <span>当前有未保存的装修草稿</span>
          </h3>
        </header>
        <p class="editor-modal-lead">
          你可以保留草稿（下次进入装修模式自动恢复），也可以放弃本次修改并恢复原有布置。
        </p>
        <footer class="editor-modal-actions">
          <button type="button" class="town-secondary" @click="exitConfirmOpen = false">
            继续装修
          </button>
          <button type="button" class="town-secondary" @click="discardAndExit">
            放弃改动离开
          </button>
          <button type="button" class="town-primary" @click="keepDraftAndExit">
            暂存草稿离开
          </button>
        </footer>
      </div>
    </div>

    <TutorialSpotlight
      module-id="market_cottage_buy"
      target='[data-tutorial-target="cottage-drawer"]'
      placement="top"
      :action-label="cottageBuyActionLabel"
      :active="cottageTutorialReady"
    />
    <TutorialSpotlight
      module-id="market_cottage_preset"
      target='[data-tutorial-target="cottage-preset-picker"]'
      placement="bottom"
      :action-label="cottagePresetActionLabel"
      :complete-on-target-click="true"
      :active="showCottagePresetTutorial"
    />
    <TutorialSpotlight
      module-id="market_cottage_save"
      target='[data-tutorial-target="cottage-save-btn"]'
      placement="bottom"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="showCottageSaveTutorial"
    />
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type CSSProperties,
} from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import GameSelect from "../../shared/GameSelect.vue";
import { ApiError, notify } from "../../shared/api";
import { useSession } from "../../shared/session";
import { useTutorialGuide } from "../../shared/tutorialGuide";
import { randomUUID } from "../../shared/uuid";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import { isTextFocus } from "../../game/pathfinding";
import { withWorldAssetVersion } from "../../game/config/srwAssets.config";
import { lookupAtlasImage } from "../../../../shared/world/worldAtlas";
import { resolveSpriteThumbStyle } from "./pixelPreview";
import {
  fetchCottageLayout,
  fetchMarketState,
  purchaseMarketBatch,
  purchaseMarketItem,
  saveCottageLayout,
} from "../../shared/marketApi";
import type {
  CottageDecorState,
  CottageFurnitureCategoryGroup,
  CottageFurnitureMeta,
  CottagePreset,
  MarketChangedPayload,
  MarketWallet,
} from "../../shared/marketTypes";
import {
  COTTAGE_FARMING_ATLAS_HEIGHT,
  COTTAGE_FARMING_ATLAS_WIDTH,
  COTTAGE_MAX_ITEMS,
  DEFAULT_COTTAGE_FURNITURE_CATALOG,
  buildCatalogMap,
  clearCottageDraft,
  cottageEditorBridge,
  findDependentTabletopIds,
  loadCottageDraft,
  normalizeCottageAssetUrl,
  normalizeLayoutItems,
  saveCottageDraft,
  type CottageDraftItem,
  type CottageEditorEvent,
  type CottageGhostItem,
} from "../../game/world/cottageEditorBridge";

const emit = defineEmits<{
  marketChanged: [payload: MarketChangedPayload];
  close: [];
}>();

const session = useSession();
const tutorialGuide = useTutorialGuide();

const MAX_HISTORY = 30;
const PINECONE_COIN_ASSET = "/assets/pixel/props/market/pinecone_coin.png";
const pineconeCoinUrl = withWorldAssetVersion(PINECONE_COIN_ASSET);
const pineconeCoinStyle = resolveSpriteThumbStyle(PINECONE_COIN_ASSET, { scale: 1 });

type CategoryFilter = "all" | CottageFurnitureCategoryGroup;

const CATEGORY_TABS: ReadonlyArray<{ key: CategoryFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "floor", label: "地面" },
  { key: "desk", label: "桌椅" },
  { key: "storage", label: "收纳" },
  { key: "lighting", label: "灯饰" },
  { key: "plant", label: "绿植" },
  { key: "wall", label: "墙面" },
  { key: "decor", label: "桌面摆件" },
];

const loading = ref(true);
const layoutLoaded = ref(false);
const loadError = ref("");
const actionError = ref("");
const saving = ref(false);
const buyingItemId = ref<string | null>(null);
const batchBusy = ref(false);
const batchError = ref("");
const editLocked = computed(() => saving.value || batchBusy.value || Boolean(buyingItemId.value));

const wallet = ref<MarketWallet>({
  balance: session.world?.wallet?.balance ?? session.world?.market?.wallet?.balance ?? 0,
  total_earned: session.world?.wallet?.total_earned ?? session.world?.market?.wallet?.total_earned ?? 0,
  total_spent: session.world?.wallet?.total_spent ?? session.world?.market?.wallet?.total_spent ?? 0,
});

const serverVersion = ref(0);
const draftBaseVersion = ref<number | null>(null);
const serverPresetKey = ref<string | null>(null);
const serverItems = ref<CottageDraftItem[]>([]);

const catalogList = ref<CottageFurnitureMeta[]>([...DEFAULT_COTTAGE_FURNITURE_CATALOG]);
const ownedQuantities = ref<Record<string, number>>({});
const presets = ref<CottagePreset[]>([]);

const draftItems = ref<CottageDraftItem[]>([]);
const activePresetKey = ref<string | null>(null);
const selectedPresetKey = ref<string>("");
const ghostItems = ref<CottageGhostItem[]>([]);

const activeCategory = ref<CategoryFilter>("all");
const ownedOnly = ref(false);
const drawerCollapsed = ref(false);

const placingItemId = ref<string | null>(null);
const placingVariant = ref<string | null>(null);
const selectedInstanceId = ref<string | null>(null);
const selectedScreenPos = ref<{ x: number; y: number } | null>(null);
const movingInstanceId = ref<string | null>(null);
const hoverFeedback = ref<{ x: number; y: number; valid: boolean; reason?: string } | null>(null);

const draftRestoredNotice = ref(false);
const batchConfirmOpen = ref(false);
const conflictOpen = ref(false);
const conflictMessage = ref("");
const exitConfirmOpen = ref(false);

const pendingBatchKey = ref<string | null>(null);
const pendingSingleKeys: Record<string, string> = {};
const everPlacedItemIds = new Set<string>();

// 30-step local undo/redo stack
const history = ref<CottageDraftItem[][]>([]);
const historyIndex = ref(-1);

let loadSeq = 0;
let contextGen = 0;
let isUnmounted = false;
let instanceCounter = 0;
let lastCommittedDecor: CottageDecorState | null = null;
let unsubscribeBridge: (() => void) | null = null;

function isCurrentContext(uid: number | undefined, cid: number | null, gen: number): boolean {
  return (
    !isUnmounted &&
    gen === contextGen &&
    session.user?.id === uid &&
    session.classroomId === cid
  );
}

const catalogMap = computed<Record<string, CottageFurnitureMeta>>(() =>
  buildCatalogMap(catalogList.value),
);

const presetOptions = computed(() =>
  presets.value.map((preset) => ({
    value: preset.key,
    label: `主题 · ${preset.name}`,
  })),
);

const activePresetObj = computed<CottagePreset | null>(
  () => presets.value.find((p) => p.key === activePresetKey.value) ?? null,
);

const placedCountById = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = {};
  for (const item of draftItems.value) {
    counts[item.item_id] = (counts[item.item_id] ?? 0) + 1;
  }
  return counts;
});

function ownedCount(itemId: string): number {
  return ownedQuantities.value[itemId] ?? 0;
}

function placedCount(itemId: string): number {
  return placedCountById.value[itemId] ?? 0;
}

function categoryCount(key: CottageFurnitureCategoryGroup): number {
  return catalogList.value.filter((item) => item.category_group === key).length;
}

const filteredCatalog = computed(() =>
  catalogList.value.filter((item) => {
    if (activeCategory.value !== "all" && item.category_group !== activeCategory.value) {
      return false;
    }
    if (ownedOnly.value && ownedCount(item.id) <= 0) {
      return false;
    }
    return true;
  }),
);

function serializeComparable(items: readonly CottageDraftItem[]): string {
  return JSON.stringify(
    items
      .map((it) => ({
        item_id: it.item_id,
        variant: it.variant ?? null,
        x: it.x,
        y: it.y,
      }))
      .sort((a, b) =>
        a.item_id.localeCompare(b.item_id) ||
        a.x - b.x ||
        a.y - b.y ||
        (a.variant ?? "").localeCompare(b.variant ?? ""),
      ),
  );
}

const isDirty = computed(
  () =>
    serializeComparable(draftItems.value) !== serializeComparable(serverItems.value) ||
    ghostItems.value.length > 0,
);

const canUndo = computed(() => historyIndex.value > 0);
const canRedo = computed(
  () => historyIndex.value >= 0 && historyIndex.value < history.value.length - 1,
);

const selectedItem = computed<CottageDraftItem | null>(
  () => draftItems.value.find((it) => it.instanceId === selectedInstanceId.value) ?? null,
);

const selectedSpec = computed<CottageFurnitureMeta | null>(() =>
  selectedItem.value ? (catalogMap.value[selectedItem.value.item_id] ?? null) : null,
);

const selectedVariantIndex = computed(() => {
  const spec = selectedSpec.value;
  const item = selectedItem.value;
  if (!spec || !item || !spec.variants.length) return 0;
  if (!item.variant) return 0;
  const idx = spec.variants.findIndex((v) => v.id === item.variant);
  return idx >= 0 ? idx : 0;
});

const selectedVariantLabel = computed(() => {
  const spec = selectedSpec.value;
  if (!spec || spec.variants.length <= 1) return "";
  return spec.variants[selectedVariantIndex.value]?.label ?? "";
});

const selectionPillStyle = computed<CSSProperties>(() => {
  const pos = selectedScreenPos.value;
  if (!pos || typeof window === "undefined") {
    return {};
  }
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const minY = 82;
  const maxY = Math.max(minY + 20, vh - (drawerCollapsed.value ? 105 : 290));
  const clampedX = Math.max(170, Math.min(vw - 170, pos.x));
  const clampedY = Math.max(minY, Math.min(maxY, pos.y - 18));
  return {
    position: "fixed",
    left: `${clampedX}px`,
    top: `${clampedY}px`,
    transform: "translate(-50%, -100%)",
  };
});

const hoverInvalidReason = computed(() =>
  hoverFeedback.value && !hoverFeedback.value.valid
    ? hoverFeedback.value.reason ?? "此处无法摆放"
    : "",
);

const activeToolHint = computed(() => {
  if (placingItemId.value) {
    const spec = catalogMap.value[placingItemId.value];
    if (!spec) return "";
    const tip =
      spec.layer === "wall"
        ? "请贴近北墙展馆两侧放置"
        : spec.layer === "tabletop"
          ? "请放在书桌或木柜表面"
          : "点击房间绿色格子摆放";
    return `正在摆放「${spec.name}」· ${tip}（右键或 Esc 取消）`;
  }
  if (movingInstanceId.value) {
    const moving = draftItems.value.find((it) => it.instanceId === movingInstanceId.value);
    const spec = moving ? catalogMap.value[moving.item_id] : null;
    if (spec) {
      return `正在移动「${spec.name}」· 点击新位置放下（右键或 Esc 取消）`;
    }
  }
  return "";
});

const presetMissingSummary = computed(() => {
  const preset = activePresetObj.value;
  if (!preset || ghostItems.value.length === 0) {
    return {
      items: [] as Array<{ item: CottageFurnitureMeta; count: number }>,
      totalUnits: 0,
      totalCost: 0,
    };
  }
  const requiredMap = new Map<string, number>();
  for (const entry of preset.items) {
    requiredMap.set(entry.item_id, (requiredMap.get(entry.item_id) ?? 0) + 1);
  }
  const items: Array<{ item: CottageFurnitureMeta; count: number }> = [];
  let totalUnits = 0;
  let totalCost = 0;
  for (const [itemId, required] of requiredMap.entries()) {
    const missing = Math.max(0, required - ownedCount(itemId));
    if (missing <= 0) continue;
    const meta = catalogMap.value[itemId];
    if (!meta) continue;
    items.push({ item: meta, count: missing });
    totalUnits += missing;
    totalCost += meta.price * missing;
  }
  return { items, totalUnits, totalCost };
});

const hasLocalEscapeLayer = computed(() =>
  Boolean(
    batchConfirmOpen.value ||
      conflictOpen.value ||
      exitConfirmOpen.value ||
      placingItemId.value ||
      movingInstanceId.value ||
      selectedInstanceId.value ||
      isDirty.value,
  ),
);

const cottageTutorialReady = computed(
  () => !loading.value && !loadError.value && layoutLoaded.value &&
    !batchConfirmOpen.value && !conflictOpen.value && !exitConfirmOpen.value,
);

const showCottagePresetTutorial = computed(
  () =>
    cottageTutorialReady.value &&
    presets.value.length > 0 &&
    (tutorialGuide.getModuleStatus("market_cottage_buy").seen ||
      tutorialGuide.forcedModuleId === "market_cottage_preset"),
);

const showCottageSaveTutorial = computed(
  () =>
    cottageTutorialReady.value &&
    (tutorialGuide.forcedModuleId === "market_cottage_save" ||
      (presets.value.length === 0
        ? tutorialGuide.getModuleStatus("market_cottage_buy").seen
        : tutorialGuide.getModuleStatus("market_cottage_preset").seen)),
);

const cottageBuyActionLabel = computed(() => {
  const hasNext =
    presets.value.length > 0
      ? tutorialGuide.resolveModule("market_cottage_preset") !== null ||
        tutorialGuide.resolveModule("market_cottage_save") !== null
      : tutorialGuide.resolveModule("market_cottage_save") !== null;
  return hasNext ? "下一步" : "知道了";
});

const cottagePresetActionLabel = computed(() =>
  tutorialGuide.resolveModule("market_cottage_save") !== null ? "下一步" : "知道了",
);

function nextInstanceId(itemId: string): string {
  instanceCounter += 1;
  return `${itemId}:local_${instanceCounter}`;
}

function cloneItems(items: readonly CottageDraftItem[]): CottageDraftItem[] {
  return items.map((it) => ({ ...it }));
}

function resetHistory(initial: readonly CottageDraftItem[]) {
  history.value = [cloneItems(initial)];
  historyIndex.value = 0;
}

function commitDraft(
  nextItems: CottageDraftItem[],
  options?: { clearPresetGhosts?: boolean },
) {
  draftItems.value = nextItems;
  if (options?.clearPresetGhosts) {
    ghostItems.value = [];
    if (activePresetKey.value) {
      activePresetKey.value = null;
      selectedPresetKey.value = "";
    }
  }
  const nextStack = history.value.slice(0, historyIndex.value + 1);
  nextStack.push(cloneItems(nextItems));
  if (nextStack.length > MAX_HISTORY) {
    nextStack.shift();
  }
  history.value = nextStack;
  historyIndex.value = nextStack.length - 1;
  persistDraftLocally();
}

function undo() {
  if (!canUndo.value || editLocked.value) return;
  historyIndex.value -= 1;
  draftItems.value = cloneItems(history.value[historyIndex.value]!);
  ghostItems.value = [];
  if (
    selectedInstanceId.value &&
    !draftItems.value.some((it) => it.instanceId === selectedInstanceId.value)
  ) {
    selectedInstanceId.value = null;
    selectedScreenPos.value = null;
  }
  movingInstanceId.value = null;
  actionError.value = "";
  persistDraftLocally();
}

function redo() {
  if (!canRedo.value || editLocked.value) return;
  historyIndex.value += 1;
  draftItems.value = cloneItems(history.value[historyIndex.value]!);
  ghostItems.value = [];
  movingInstanceId.value = null;
  actionError.value = "";
  persistDraftLocally();
}

function persistDraftLocally() {
  const uid = session.user?.id;
  const cid = session.classroomId;
  if (!uid || !cid) return;
  if (serializeComparable(draftItems.value) === serializeComparable(serverItems.value)) {
    draftBaseVersion.value = null;
    clearCottageDraft(uid, cid);
    return;
  }
  saveCottageDraft(uid, cid, {
    baseVersion: draftBaseVersion.value ?? serverVersion.value,
    presetKey: activePresetKey.value,
    items: draftItems.value.map((it) => ({
      item_id: it.item_id,
      variant: it.variant ?? null,
      x: it.x,
      y: it.y,
    })),
    updatedAt: Date.now(),
  });
}

function resolveRawThumbUrl(item: CottageFurnitureMeta): string {
  const url =
    item.variants.length > 0 && item.variants[0]?.asset
      ? item.variants[0].asset
      : item.asset;
  return normalizeCottageAssetUrl(url);
}

function resolveThumbUrl(item: CottageFurnitureMeta): string {
  return withWorldAssetVersion(resolveRawThumbUrl(item));
}

function framePreviewStyle(item: CottageFurnitureMeta): CSSProperties {
  const frame = item.frame;
  if (!frame) return {};
  const maxDim = Math.max(frame.w, frame.h, 1);
  const scale = Math.max(1, Math.min(3, Math.floor((44 / maxDim) * 2) / 2));
  const url = withWorldAssetVersion(normalizeCottageAssetUrl(item.asset));
  return {
    width: `${Math.round(frame.w * scale)}px`,
    height: `${Math.round(frame.h * scale)}px`,
    backgroundImage: `url("${url}")`,
    backgroundRepeat: "no-repeat",
    backgroundPosition: `${-Math.round(frame.x * scale)}px ${-Math.round(frame.y * scale)}px`,
    backgroundSize: `${Math.round(COTTAGE_FARMING_ATLAS_WIDTH * scale)}px ${Math.round(COTTAGE_FARMING_ATLAS_HEIGHT * scale)}px`,
  };
}

function resolveThumbSpriteStyle(item: CottageFurnitureMeta): CSSProperties | null {
  if (item.frame) {
    return framePreviewStyle(item);
  }
  const rawUrl = resolveRawThumbUrl(item);
  const packed = lookupAtlasImage(rawUrl);
  if (!packed) return null;
  const maxDim = Math.max(packed.w, packed.h, 1);
  const opts = maxDim > 52 ? { scale: 52 / maxDim } : { maxSize: 44 };
  return resolveSpriteThumbStyle(rawUrl, opts);
}

const thumbStyleById = computed<Record<string, CSSProperties | null>>(() => {
  const map: Record<string, CSSProperties | null> = {};
  for (const item of catalogList.value) {
    map[item.id] = resolveThumbSpriteStyle(item);
  }
  return map;
});

function markFurnitureGuideSeen() {
  if (tutorialGuide.shouldShowModule("market_cottage_buy")) {
    tutorialGuide.completeModule("market_cottage_buy");
  }
}

function toggleOwnedFilter() {
  ownedOnly.value = !ownedOnly.value;
  markFurnitureGuideSeen();
}

function selectCategory(cat: CategoryFilter) {
  activeCategory.value = cat;
  markFurnitureGuideSeen();
  if (drawerCollapsed.value) {
    drawerCollapsed.value = false;
  }
}

function togglePlaceItem(item: CottageFurnitureMeta) {
  if (editLocked.value) return;
  actionError.value = "";
  movingInstanceId.value = null;
  selectedInstanceId.value = null;
  selectedScreenPos.value = null;
  if (placingItemId.value === item.id) {
    placingItemId.value = null;
    placingVariant.value = null;
    return;
  }
  if (ownedCount(item.id) <= placedCount(item.id)) {
    actionError.value = `「${item.name}」已全部摆放在房间里，可增购或先收回一件。`;
    return;
  }
  markFurnitureGuideSeen();
  placingItemId.value = item.id;
  placingVariant.value = item.variants[0]?.id ?? null;
}

function onCardMainClick(item: CottageFurnitureMeta) {
  if (editLocked.value) return;
  if (ownedCount(item.id) === 0) {
    void buyAndSelectFurniture(item);
    return;
  }
  if (placedCount(item.id) < ownedCount(item.id)) {
    togglePlaceItem(item);
    return;
  }
  if (ownedCount(item.id) < item.max_owned) {
    void buyAndSelectFurniture(item);
  }
}

async function buyAndSelectFurniture(item: CottageFurnitureMeta) {
  const uid = session.user?.id;
  const cid = session.classroomId;
  if (!cid || editLocked.value) return;
  if (ownedCount(item.id) >= item.max_owned) {
    actionError.value = `${item.name}最多可拥有 ${item.max_owned} 件。`;
    return;
  }
  markFurnitureGuideSeen();
  if (wallet.value.balance < item.price) {
    actionError.value = `松果不足，购买「${item.name}」还差 ${item.price - wallet.value.balance} 松果。`;
    return;
  }
  const gen = contextGen;
  const idempotencyKey = pendingSingleKeys[item.id] ?? (pendingSingleKeys[item.id] = randomUUID());
  buyingItemId.value = item.id;
  actionError.value = "";
  try {
    const res = await purchaseMarketItem(cid, item.id, idempotencyKey);
    delete pendingSingleKeys[item.id];
    if (!isCurrentContext(uid, cid, gen)) return;
    wallet.value = res.wallet;
    if (res.owned_quantities) {
      ownedQuantities.value = { ...res.owned_quantities };
    } else {
      ownedQuantities.value = {
        ...ownedQuantities.value,
        [item.id]: ownedCount(item.id) + 1,
      };
    }
    emit("marketChanged", { wallet: res.wallet });
    notify(`已购入「${item.name}」，点击房间绿格即可摆放！`);
    // Immediately select for placement on the real Phaser canvas!
    selectedInstanceId.value = null;
    selectedScreenPos.value = null;
    movingInstanceId.value = null;
    placingItemId.value = item.id;
    placingVariant.value = item.variants[0]?.id ?? null;
  } catch (err) {
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
      delete pendingSingleKeys[item.id];
    }
    if (!isCurrentContext(uid, cid, gen)) return;
    actionError.value = err instanceof Error ? err.message : "家具购买失败，请重试。";
  } finally {
    if (!isUnmounted && gen === contextGen) {
      buyingItemId.value = null;
    }
  }
}

function toggleMoveSelected() {
  if (!selectedItem.value || editLocked.value) return;
  actionError.value = "";
  placingItemId.value = null;
  placingVariant.value = null;
  if (movingInstanceId.value === selectedItem.value.instanceId) {
    movingInstanceId.value = null;
  } else {
    movingInstanceId.value = selectedItem.value.instanceId;
  }
}

function cycleSelectedVariant() {
  if (editLocked.value) return;
  const item = selectedItem.value;
  const spec = selectedSpec.value;
  if (!item || !spec || spec.variants.length <= 1) return;
  const nextIdx = (selectedVariantIndex.value + 1) % spec.variants.length;
  const nextVariant = spec.variants[nextIdx]!.id;
  const nextItems = draftItems.value.map((entry) =>
    entry.instanceId === item.instanceId
      ? { ...entry, variant: nextVariant }
      : entry,
  );
  commitDraft(nextItems);
  cottageEditorBridge.playPlaceJuice(item.instanceId, false);
}

function removeSelectedItem() {
  if (editLocked.value) return;
  const item = selectedItem.value;
  if (!item) return;
  const dependents = findDependentTabletopIds(
    item.instanceId,
    draftItems.value,
    catalogMap.value,
  );
  const removeSet = new Set([item.instanceId, ...dependents]);
  const nextItems = draftItems.value.filter((entry) => !removeSet.has(entry.instanceId));
  selectedInstanceId.value = null;
  selectedScreenPos.value = null;
  movingInstanceId.value = null;
  commitDraft(nextItems);
  if (dependents.length > 0) {
    notify(`已收回家具，并同步收回桌面上的 ${dependents.length} 件摆件。`);
  }
}

function clearAllFurniture() {
  if (editLocked.value || (!draftItems.value.length && !ghostItems.value.length)) return;
  placingItemId.value = null;
  placingVariant.value = null;
  selectedInstanceId.value = null;
  selectedScreenPos.value = null;
  movingInstanceId.value = null;
  ghostItems.value = [];
  activePresetKey.value = null;
  selectedPresetKey.value = "";
  actionError.value = "";
  commitDraft([]);
  notify("已将小屋内家具全部收回仓库，可按 Ctrl+Z 撤销。");
}

function cancelActiveTool() {
  placingItemId.value = null;
  placingVariant.value = null;
  movingInstanceId.value = null;
  hoverFeedback.value = null;
}

function onPresetSelected(key: string) {
  const preset = presets.value.find((p) => p.key === key);
  if (!preset) return;
  if (
    tutorialGuide.activeModuleId === "market_cottage_preset" ||
    tutorialGuide.shouldShowModule("market_cottage_preset")
  ) {
    tutorialGuide.completeModule("market_cottage_preset");
  }
  applyPresetPreview(preset);
}

function partitionPresetItems(preset: CottagePreset): {
  validPlaced: CottageDraftItem[];
  ghosts: CottageGhostItem[];
} {
  const remainingStock: Record<string, number> = { ...ownedQuantities.value };
  const placed: CottageDraftItem[] = [];
  const ghosts: CottageGhostItem[] = [];

  preset.items.forEach((entry, idx) => {
    const spec = catalogMap.value[entry.item_id];
    const variant = entry.variant ?? spec?.variants[0]?.id ?? null;
    const stock = remainingStock[entry.item_id] ?? 0;
    if (stock > 0) {
      remainingStock[entry.item_id] = stock - 1;
      placed.push({
        instanceId: nextInstanceId(entry.item_id),
        item_id: entry.item_id,
        variant,
        x: entry.x,
        y: entry.y,
      });
    } else {
      ghosts.push({
        key: `ghost:${preset.key}:${idx}:${entry.item_id}`,
        item_id: entry.item_id,
        variant,
        x: entry.x,
        y: entry.y,
      });
    }
  });

  // Tabletop items in `placed` that would sit on a ghost surface must also preview as ghosts until the table is owned.
  const placedSurfaces = new Set<string>();
  for (const item of placed) {
    const spec = catalogMap.value[item.item_id];
    if (!spec?.surface) continue;
    for (let dx = 0; dx < spec.footprint_w; dx += 1) {
      for (let dy = 0; dy < spec.footprint_d; dy += 1) {
        placedSurfaces.add(`${item.x + dx},${item.y - dy}`);
      }
    }
  }
  const validPlaced: CottageDraftItem[] = [];
  for (const item of placed) {
    const spec = catalogMap.value[item.item_id];
    if (spec?.layer === "tabletop" && !placedSurfaces.has(`${item.x},${item.y}`)) {
      ghosts.push({
        key: `ghost-tabletop:${preset.key}:${item.instanceId}`,
        item_id: item.item_id,
        variant: item.variant,
        x: item.x,
        y: item.y,
      });
    } else {
      validPlaced.push(item);
    }
  }
  return { validPlaced, ghosts };
}

function applyPresetPreview(preset: CottagePreset) {
  if (editLocked.value) return;
  actionError.value = "";
  placingItemId.value = null;
  placingVariant.value = null;
  selectedInstanceId.value = null;
  selectedScreenPos.value = null;
  movingInstanceId.value = null;
  pendingBatchKey.value = null;

  const { validPlaced, ghosts } = partitionPresetItems(preset);

  activePresetKey.value = preset.key;
  selectedPresetKey.value = preset.key;
  ghostItems.value = ghosts;
  commitDraft(validPlaced);

  if (ghosts.length === 0) {
    notify(`已将「${preset.name}」主题家具全部摆入草稿，点击「保存布置」即可生效！`);
  }
}

function dismissPresetGhosts() {
  ghostItems.value = [];
  activePresetKey.value = null;
  selectedPresetKey.value = "";
  pendingBatchKey.value = null;
}

function openBatchConfirm() {
  batchError.value = "";
  batchConfirmOpen.value = true;
}

async function confirmBatchPurchase() {
  const uid = session.user?.id;
  const cid = session.classroomId;
  const preset = activePresetObj.value;
  if (!cid || !preset || batchBusy.value || saving.value) return;

  const missingPayload = presetMissingSummary.value.items.map((entry) => ({
    item_id: entry.item.id,
    count: entry.count,
  }));
  if (!missingPayload.length) {
    batchConfirmOpen.value = false;
    return;
  }

  if (!pendingBatchKey.value) {
    pendingBatchKey.value = randomUUID();
  }
  const gen = contextGen;
  batchBusy.value = true;
  batchError.value = "";
  let shouldSave = false;

  try {
    const stateRes = await purchaseMarketBatch(
      cid,
      missingPayload,
      pendingBatchKey.value,
    );
    pendingBatchKey.value = null;
    if (!isCurrentContext(uid, cid, gen)) return;
    wallet.value = stateRes.wallet;
    if (stateRes.owned_quantities) {
      ownedQuantities.value = { ...stateRes.owned_quantities };
    } else {
      const nextOwned = { ...ownedQuantities.value };
      for (const line of missingPayload) {
        nextOwned[line.item_id] = (nextOwned[line.item_id] ?? 0) + line.count;
      }
      ownedQuantities.value = nextOwned;
    }

    // Promote full preset into real draft items and clear ghosts
    const fullItems: CottageDraftItem[] = preset.items.map((entry) => {
      const spec = catalogMap.value[entry.item_id];
      return {
        instanceId: nextInstanceId(entry.item_id),
        item_id: entry.item_id,
        variant: entry.variant ?? spec?.variants[0]?.id ?? null,
        x: entry.x,
        y: entry.y,
      };
    });
    ghostItems.value = [];
    commitDraft(fullItems);
    batchConfirmOpen.value = false;
    emit("marketChanged", { wallet: stateRes.wallet });
    notify(`已补齐「${preset.name}」全部家具，正在保存小屋布置…`);
    shouldSave = true;
  } catch (err) {
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
      pendingBatchKey.value = null;
    }
    if (!isCurrentContext(uid, cid, gen)) return;
    // Keep pendingBatchKey on network/5xx failure so immediate retry reuses the same key.
    batchError.value =
      err instanceof Error ? err.message : "批量补齐失败，请重试。";
  } finally {
    if (!isUnmounted && gen === contextGen) {
      batchBusy.value = false;
    }
  }
  if (shouldSave && isCurrentContext(uid, cid, gen)) {
    await submitLayout();
  }
}

function buildCommittedDecorFromLayout(
  version: number,
  presetKey: string | null,
  items: readonly CottageDraftItem[],
): CottageDecorState {
  const existing = session.world?.cottage_decor ?? session.world?.market?.cottage_decor;
  return {
    placements: existing?.placements ?? {},
    slots: existing?.slots,
    code_frames: existing?.code_frames ?? [],
    trophies: existing?.trophies ?? [],
    max_code_frames: existing?.max_code_frames ?? 3,
    layout: {
      version,
      preset_key: presetKey,
      items: items.map((it) => ({
        instance_id: it.instanceId,
        item_id: it.item_id,
        variant: it.variant,
        x: it.x,
        y: it.y,
        layer: catalogMap.value[it.item_id]?.layer,
      })),
    },
  };
}

async function submitLayout(overrideVersion?: number) {
  const uid = session.user?.id;
  const cid = session.classroomId;
  if (!cid || saving.value || batchBusy.value || !layoutLoaded.value || Boolean(loadError.value)) {
    return;
  }
  if (
    tutorialGuide.activeModuleId === "market_cottage_save" ||
    tutorialGuide.shouldShowModule("market_cottage_save")
  ) {
    tutorialGuide.completeModule("market_cottage_save");
  }
  const gen = contextGen;
  saving.value = true;
  actionError.value = "";
  try {
    const res = await saveCottageLayout({
      classroom_id: cid,
      version: overrideVersion ?? draftBaseVersion.value ?? serverVersion.value,
      preset_key: ghostItems.value.length === 0 ? activePresetKey.value : null,
      items: draftItems.value.map((it) => ({
        item_id: it.item_id,
        variant: it.variant ?? null,
        x: it.x,
        y: it.y,
      })),
    });
    if (!isCurrentContext(uid, cid, gen)) return;

    serverVersion.value = res.version;
    draftBaseVersion.value = null;
    serverPresetKey.value = res.preset_key ?? null;
    ownedQuantities.value = { ...res.owned_quantities };
    if (res.furniture_catalog?.length) catalogList.value = res.furniture_catalog;
    if (res.presets?.length) presets.value = res.presets;

    const saved = normalizeLayoutItems(res.items);
    serverItems.value = cloneItems(saved);
    draftItems.value = cloneItems(saved);
    ghostItems.value = [];
    activePresetKey.value = res.preset_key ?? null;
    selectedPresetKey.value = res.preset_key ?? "";
    draftRestoredNotice.value = false;
    conflictOpen.value = false;
    resetHistory(saved);

    if (uid) {
      clearCottageDraft(uid, cid);
    }

    const nextDecor = buildCommittedDecorFromLayout(
      res.version,
      res.preset_key ?? null,
      saved,
    );
    lastCommittedDecor = nextDecor;
    emit("marketChanged", { cottageDecor: nextDecor });
    notify("小屋布置已保存！");
  } catch (err) {
    if (!isCurrentContext(uid, cid, gen)) return;
    if (err instanceof ApiError && err.status === 409) {
      conflictMessage.value = err.message;
      conflictOpen.value = true;
      return;
    }
    // 422 or network error: report honestly and preserve draft intact!
    actionError.value =
      err instanceof Error ? err.message : "保存小屋布置失败，草稿已保留，请重试。";
  } finally {
    if (!isUnmounted && gen === contextGen) {
      saving.value = false;
    }
  }
}

async function resolveConflictByReloading() {
  const uid = session.user?.id;
  const cid = session.classroomId;
  const gen = contextGen;
  conflictOpen.value = false;
  const ok = await loadLayout({ ignoreLocalDraft: true });
  if (!ok || !isCurrentContext(uid, cid, gen)) return;
  if (uid && cid) {
    clearCottageDraft(uid, cid);
  }
  notify("已载入服务器最新小屋布局。");
}

async function resolveConflictByResubmitting() {
  const uid = session.user?.id;
  const cid = session.classroomId;
  if (!cid || saving.value) return;
  const gen = contextGen;
  conflictOpen.value = false;
  saving.value = true;
  actionError.value = "";
  let latestVersion = serverVersion.value;
  try {
    const latest = await fetchCottageLayout(cid);
    if (!isCurrentContext(uid, cid, gen)) return;
    serverVersion.value = latest.version;
    draftBaseVersion.value = null;
    ownedQuantities.value = { ...latest.owned_quantities };
    latestVersion = latest.version;
  } catch (err) {
    if (!isUnmounted && gen === contextGen) {
      saving.value = false;
      actionError.value =
        err instanceof Error ? err.message : "获取最新布局版本失败，请重试。";
    }
    return;
  }
  if (!isCurrentContext(uid, cid, gen)) return;
  saving.value = false;
  await submitLayout(latestVersion);
}

function revertToServerLayout() {
  draftItems.value = cloneItems(serverItems.value);
  ghostItems.value = [];
  draftBaseVersion.value = null;
  activePresetKey.value = serverPresetKey.value;
  selectedPresetKey.value = serverPresetKey.value ?? "";
  draftRestoredNotice.value = false;
  selectedInstanceId.value = null;
  selectedScreenPos.value = null;
  movingInstanceId.value = null;
  resetHistory(serverItems.value);
  if (session.user?.id && session.classroomId) {
    clearCottageDraft(session.user.id, session.classroomId);
  }
  notify("已还原为上次保存的小屋布局。");
}

function requestCancel() {
  if (isDirty.value) {
    exitConfirmOpen.value = true;
    return;
  }
  emit("close");
}

function discardAndExit() {
  exitConfirmOpen.value = false;
  if (session.user?.id && session.classroomId) {
    clearCottageDraft(session.user.id, session.classroomId);
  }
  draftItems.value = cloneItems(serverItems.value);
  ghostItems.value = [];
  emit("close");
}

function keepDraftAndExit() {
  if (tutorialGuide.shouldShowModule("market_cottage_save")) {
    tutorialGuide.completeModule("market_cottage_save");
  }
  exitConfirmOpen.value = false;
  persistDraftLocally();
  notify("未保存草稿已暂存，下次进入装修模式将自动恢复。");
  emit("close");
}

function handleBridgeEvent(event: CottageEditorEvent) {
  if (event.type === "hover") {
    hoverFeedback.value = event.cell;
    return;
  }
  if (event.type === "cancelTool") {
    cancelActiveTool();
    return;
  }
  if (event.type === "placeRejected") {
    actionError.value = event.reason;
    return;
  }
  if (event.type === "moveRejected") {
    actionError.value = event.reason;
    return;
  }
  if (event.type === "select") {
    selectedInstanceId.value = event.instanceId;
    selectedScreenPos.value =
      event.instanceId &&
      typeof event.screenX === "number" &&
      typeof event.screenY === "number"
        ? { x: event.screenX, y: event.screenY }
        : null;
    if (!event.instanceId) {
      movingInstanceId.value = null;
    }
    actionError.value = "";
    return;
  }
  if (event.type === "place") {
    if (editLocked.value) return;
    if (ownedCount(event.item_id) <= placedCount(event.item_id)) {
      actionError.value = "该家具库存已全部摆出。";
      placingItemId.value = null;
      placingVariant.value = null;
      return;
    }
    const newId = nextInstanceId(event.item_id);
    const firstTime = !everPlacedItemIds.has(event.item_id);
    everPlacedItemIds.add(event.item_id);
    const nextItems: CottageDraftItem[] = [
      ...draftItems.value,
      {
        instanceId: newId,
        item_id: event.item_id,
        variant: event.variant ?? null,
        x: event.x,
        y: event.y,
      },
    ];
    actionError.value = "";
    commitDraft(nextItems);
    syncEditorBridge();
    cottageEditorBridge.playPlaceJuice(newId, firstTime);

    // If no more stock left of this item, exit placing mode and select it
    if (ownedCount(event.item_id) <= placedCount(event.item_id)) {
      placingItemId.value = null;
      placingVariant.value = null;
      selectedInstanceId.value = newId;
    }
    return;
  }
  if (event.type === "move") {
    if (editLocked.value) return;
    const nextItems = draftItems.value.map((entry) =>
      entry.instanceId === event.instanceId
        ? { ...entry, x: event.x, y: event.y }
        : entry,
    );
    actionError.value = "";
    movingInstanceId.value = null;
    commitDraft(nextItems);
    syncEditorBridge();
    cottageEditorBridge.playPlaceJuice(event.instanceId, false);
  }
}

function syncEditorBridge() {
  if (loading.value || loadError.value) return;
  const payload = {
    items: draftItems.value,
    ghostItems: ghostItems.value,
    placingItemId: placingItemId.value,
    placingVariant: placingVariant.value,
    selectedInstanceId: selectedInstanceId.value,
    movingInstanceId: movingInstanceId.value,
    catalog: catalogMap.value,
    drawerCollapsed: drawerCollapsed.value,
  };
  if (!cottageEditorBridge.isActive()) {
    cottageEditorBridge.enter(payload);
  } else {
    cottageEditorBridge.update(payload);
  }
}

async function loadLayout(options?: { ignoreLocalDraft?: boolean }): Promise<boolean> {
  const uid = session.user?.id;
  const cid = session.classroomId;
  if (!cid) {
    loading.value = false;
    layoutLoaded.value = false;
    loadError.value = "请先加入班级后再装修学子小屋。";
    return false;
  }
  const seq = ++loadSeq;
  const gen = contextGen;
  loading.value = true;
  layoutLoaded.value = false;
  loadError.value = "";
  actionError.value = "";

  try {
    const [layoutRes, marketStateRes] = await Promise.all([
      fetchCottageLayout(cid),
      fetchMarketState(cid).catch(() => null),
    ]);
    if (seq !== loadSeq || !isCurrentContext(uid, cid, gen)) return false;

    if (marketStateRes?.wallet) {
      wallet.value = marketStateRes.wallet;
    } else if (session.world?.wallet ?? session.world?.market?.wallet) {
      wallet.value = (session.world?.wallet ?? session.world?.market?.wallet)!;
    }

    serverVersion.value = layoutRes.version;
    draftBaseVersion.value = null;
    serverPresetKey.value = layoutRes.preset_key ?? null;
    ownedQuantities.value = { ...(layoutRes.owned_quantities ?? {}) };
    if (layoutRes.furniture_catalog?.length) {
      catalogList.value = layoutRes.furniture_catalog;
    }
    presets.value = layoutRes.presets ?? [];

    const normalizedServer = normalizeLayoutItems(layoutRes.items);
    serverItems.value = cloneItems(normalizedServer);
    for (const item of normalizedServer) {
      everPlacedItemIds.add(item.item_id);
    }

    lastCommittedDecor = buildCommittedDecorFromLayout(
      layoutRes.version,
      layoutRes.preset_key ?? null,
      normalizedServer,
    );

    // Check for unsaved localStorage draft isolated by user_id + classroom_id
    let initialItems = cloneItems(normalizedServer);
    let initialPreset = layoutRes.preset_key ?? null;
    let initialGhosts: CottageGhostItem[] = [];
    draftRestoredNotice.value = false;

    if (!options?.ignoreLocalDraft && uid) {
      const savedDraft = loadCottageDraft(uid, cid);
      if (savedDraft) {
        const normalizedDraft = normalizeLayoutItems(savedDraft.items);
        // Only restore items still within current owned_quantities
        const used: Record<string, number> = {};
        const validDraft = normalizedDraft.filter((it) => {
          const nextCount = (used[it.item_id] ?? 0) + 1;
          if (nextCount > ownedCount(it.item_id)) return false;
          used[it.item_id] = nextCount;
          return true;
        });
        const matchedPreset = savedDraft.presetKey
          ? presets.value.find((p) => p.key === savedDraft.presetKey) ?? null
          : null;
        const restoredGhosts = matchedPreset ? partitionPresetItems(matchedPreset).ghosts : [];
        if (
          serializeComparable(validDraft) !== serializeComparable(normalizedServer) ||
          restoredGhosts.length > 0
        ) {
          initialItems = validDraft;
          initialPreset = savedDraft.presetKey;
          initialGhosts = restoredGhosts;
          draftBaseVersion.value = savedDraft.baseVersion;
          draftRestoredNotice.value = true;
        } else {
          clearCottageDraft(uid, cid);
        }
      }
    }

    draftItems.value = initialItems;
    activePresetKey.value = initialPreset;
    selectedPresetKey.value = initialPreset ?? "";
    ghostItems.value = initialGhosts;
    layoutLoaded.value = true;
    resetHistory(initialItems);
    return true;
  } catch (err) {
    if (seq !== loadSeq || !isCurrentContext(uid, cid, gen)) return false;
    loadError.value =
      err instanceof Error ? err.message : "学子小屋装修模式加载失败，请重试。";
    return false;
  } finally {
    if (seq === loadSeq && isCurrentContext(uid, cid, gen)) {
      loading.value = false;
      syncEditorBridge();
    }
  }
}

function onEditorKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.defaultPrevented) return;
  const key = event.key.toLowerCase();

  if (event.key === "Escape") {
    if (batchConfirmOpen.value) {
      event.preventDefault();
      event.stopPropagation();
      if (!batchBusy.value) batchConfirmOpen.value = false;
      return;
    }
    if (conflictOpen.value) {
      event.preventDefault();
      event.stopPropagation();
      conflictOpen.value = false;
      return;
    }
    if (exitConfirmOpen.value) {
      event.preventDefault();
      event.stopPropagation();
      exitConfirmOpen.value = false;
      return;
    }
    if (placingItemId.value || movingInstanceId.value) {
      event.preventDefault();
      event.stopPropagation();
      cancelActiveTool();
      return;
    }
    if (selectedInstanceId.value) {
      event.preventDefault();
      event.stopPropagation();
      selectedInstanceId.value = null;
      selectedScreenPos.value = null;
      return;
    }
    if (isDirty.value) {
      event.preventDefault();
      event.stopPropagation();
      if (!saving.value && !batchBusy.value) requestCancel();
    }
    return;
  }

  if (isTextFocus(document.activeElement) || editLocked.value) return;

  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
      return;
    }
    if (key === "y" || (key === "z" && event.shiftKey)) {
      event.preventDefault();
      redo();
      return;
    }
  }

  if (
    (event.key === "Delete" || event.key === "Backspace") &&
    selectedInstanceId.value &&
    !placingItemId.value &&
    !batchConfirmOpen.value &&
    !conflictOpen.value &&
    !exitConfirmOpen.value
  ) {
    event.preventDefault();
    removeSelectedItem();
  }
}

watch(
  [
    draftItems,
    ghostItems,
    placingItemId,
    placingVariant,
    selectedInstanceId,
    movingInstanceId,
    catalogMap,
    drawerCollapsed,
  ],
  () => {
    syncEditorBridge();
  },
  { deep: false },
);

watch(
  [() => session.classroomId, () => session.user?.id],
  () => {
    contextGen++;
    for (const key of Object.keys(pendingSingleKeys)) {
      delete pendingSingleKeys[key];
    }
    pendingBatchKey.value = null;
    saving.value = false;
    batchBusy.value = false;
    buyingItemId.value = null;
    layoutLoaded.value = false;
    draftBaseVersion.value = null;
    conflictOpen.value = false;
    batchConfirmOpen.value = false;
    exitConfirmOpen.value = false;
    lastCommittedDecor = null;
    void loadLayout();
  },
);

onMounted(() => {
  unsubscribeBridge = cottageEditorBridge.subscribeEvents(handleBridgeEvent);
  window.addEventListener("keydown", onEditorKeydown, true);
  void loadLayout();
});

onBeforeUnmount(() => {
  isUnmounted = true;
  contextGen++;
  loadSeq++;
  window.removeEventListener("keydown", onEditorKeydown, true);
  unsubscribeBridge?.();
  unsubscribeBridge = null;
  cottageEditorBridge.exit(lastCommittedDecor);
});
</script>

<style scoped>
.cottage-editor-overlay {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
  user-select: none;
}

/* Top compact floating bar */
.editor-topbar {
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: max(10px, var(--safe-top, 0px)) max(14px, var(--safe-right, 0px)) 0 max(14px, var(--safe-left, 0px));
  padding: 8px 12px;
  border: 1px solid rgba(230, 190, 118, 0.42);
  border-radius: 12px;
  background: linear-gradient(
    180deg,
    rgba(22, 46, 37, 0.92) 0%,
    rgba(14, 32, 25, 0.94) 100%
  );
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow:
    0 10px 26px rgba(7, 19, 14, 0.36),
    inset 0 1px 0 rgba(255, 244, 214, 0.14);
  color: #fff3d7;
}

.editor-topbar-left,
.editor-topbar-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.editor-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding-right: 4px;
}

.editor-brand-icon {
  width: 18px;
  height: 18px;
  color: #f0c971;
  flex-shrink: 0;
}

.editor-title {
  margin: 0;
  font-size: 0.98rem;
  font-weight: 700;
  color: #fff4da;
  white-space: nowrap;
}

.editor-count-pill {
  padding: 1px 7px;
  border: 1px solid rgba(230, 190, 118, 0.34);
  border-radius: 999px;
  background: rgba(255, 245, 220, 0.1);
  color: #ebd39a;
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.editor-dirty-dot {
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(242, 169, 68, 0.24);
  color: #ffd791;
  font-size: 0.72rem;
  font-weight: 600;
}

.editor-history-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.editor-tool-btn,
.editor-cancel-btn,
.editor-save-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 10px;
  border-radius: 8px;
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.editor-tool-btn,
.editor-cancel-btn {
  border: 1px solid rgba(214, 185, 130, 0.36);
  background: rgba(35, 65, 53, 0.86);
  color: #f4e6ca;
}

.editor-tool-btn:hover:not(:disabled),
.editor-cancel-btn:hover:not(:disabled) {
  background: rgba(52, 88, 72, 0.95);
  border-color: rgba(240, 206, 136, 0.68);
  color: #fff8e6;
}

.editor-save-btn {
  border: 1px solid #e6be76;
  background: linear-gradient(180deg, #dfba6c 0%, #c49743 100%);
  color: #1f2e24;
  font-weight: 700;
}

.editor-save-btn:hover:not(:disabled) {
  background: linear-gradient(180deg, #ebd089 0%, #d2a650 100%);
}

.editor-tool-btn > .game-icon,
.editor-save-btn > .game-icon {
  width: 14px;
  height: 14px;
}

.editor-preset-picker {
  min-width: 146px;
}

.editor-preset-picker :deep(.game-select-trigger) {
  min-height: 32px;
  padding: 4px 10px;
  border-color: rgba(230, 190, 118, 0.42);
  background: rgba(35, 65, 53, 0.88);
  color: #f7ebd2;
  font-size: 0.8125rem;
}

.editor-preset-picker :deep(.game-select-trigger:hover:not(:disabled)) {
  border-color: #f0c971;
  background: rgba(52, 88, 72, 0.95);
  color: #fff8e6;
}

.editor-preset-picker :deep(.game-select-arrow) {
  color: #e8cb86;
}

.editor-pinecone-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid rgba(242, 200, 114, 0.5);
  border-radius: 999px;
  background: rgba(32, 46, 28, 0.86);
  color: #ffe399;
  font-size: 0.8125rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.editor-pinecone-icon {
  display: inline-block;
  flex-shrink: 0;
  width: 15px;
  height: 15px;
  image-rendering: pixelated;
}

/* Middle click-through zone */
.editor-canvas-passthrough {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  pointer-events: none;
}

.editor-center-card {
  pointer-events: auto;
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 20px 24px;
  border: 1px solid var(--game-line);
  border-radius: 12px;
  background: rgba(251, 245, 233, 0.96);
  color: var(--game-ink);
  box-shadow: 0 12px 28px rgba(8, 22, 16, 0.34);
  text-align: center;
}

.editor-center-card.is-error {
  color: #8a3529;
}

.editor-center-actions {
  display: flex;
  gap: 8px;
}

.editor-notices-stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: min(44rem, 100%);
  pointer-events: none;
}

.editor-notice-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px;
  border: 1px solid rgba(230, 190, 118, 0.52);
  border-radius: 999px;
  background: rgba(19, 41, 33, 0.9);
  color: #fff2d4;
  font-size: 0.8125rem;
  box-shadow: 0 6px 16px rgba(7, 19, 14, 0.28);
}

.editor-notice-pill.is-draft {
  border-color: rgba(140, 212, 168, 0.6);
  background: rgba(23, 55, 42, 0.92);
}

.editor-notice-pill.is-warn,
.editor-notice-pill.is-error {
  border-color: #e07b6e;
  background: rgba(94, 30, 24, 0.94);
  color: #ffece8;
}

.editor-notice-pill > .game-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.notice-link-btn {
  min-height: 24px;
  padding: 1px 8px;
  border: 1px solid rgba(255, 238, 196, 0.45);
  border-radius: 999px;
  background: rgba(255, 245, 220, 0.14);
  color: #ffe9b5;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
}

.notice-close-btn {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  min-height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.notice-close-btn > .game-icon {
  width: 13px;
  height: 13px;
}

/* Floating Quick-Action Capsule for Selected Placed Furniture */
.editor-selection-pill {
  pointer-events: auto;
  z-index: 35;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border: 1.5px solid #e6be76;
  border-radius: 999px;
  background: rgba(20, 42, 34, 0.94);
  backdrop-filter: blur(8px);
  color: #fff4da;
  box-shadow: 0 10px 24px rgba(7, 19, 14, 0.42);
}

.selection-info {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-left: 4px;
  font-size: 0.8125rem;
}

.selection-variant {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(230, 190, 118, 0.22);
  color: #ffe29e;
  font-size: 0.72rem;
}

.selection-drag-tip {
  color: #b7c9be;
  font-size: 0.72rem;
}

.selection-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.selection-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid rgba(230, 190, 118, 0.42);
  border-radius: 999px;
  background: rgba(38, 70, 57, 0.9);
  color: #fff2d6;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
}

.selection-btn:hover,
.selection-btn.is-active {
  border-color: #f5d280;
  background: #366852;
}

.selection-btn.is-danger {
  border-color: rgba(232, 134, 122, 0.52);
  background: rgba(114, 42, 36, 0.88);
  color: #ffdeda;
}

.selection-btn > .game-icon {
  width: 13px;
  height: 13px;
}

/* Preset Missing Items Banner */
.editor-preset-banner {
  pointer-events: auto;
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  width: min(56rem, 100%);
  padding: 8px 14px;
  border: 1.5px solid #e6be76;
  border-radius: 10px;
  background: rgba(255, 249, 235, 0.96);
  color: var(--game-ink);
  box-shadow: 0 8px 22px rgba(7, 19, 14, 0.34);
  font-size: 0.84rem;
}

.preset-banner-copy {
  display: flex;
  align-items: center;
  gap: 7px;
}

.preset-banner-icon {
  width: 16px;
  height: 16px;
  color: #b4781c;
  flex-shrink: 0;
}

.preset-banner-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.preset-buy-btn,
.preset-keep-btn {
  min-height: 30px;
  padding: 4px 12px;
  font-size: 0.8125rem;
}

/* Bottom Collapsible Modern Furniture Drawer */
.editor-drawer {
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  margin: 0 max(14px, var(--safe-right, 0px)) max(10px, var(--safe-bottom, 0px)) max(14px, var(--safe-left, 0px));
  border: 1px solid rgba(215, 199, 169, 0.92);
  border-top: 2px solid #e0b96e;
  border-radius: 14px;
  background: rgba(251, 245, 233, 0.93);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 -8px 28px rgba(7, 19, 14, 0.34);
  color: var(--game-ink);
  overflow: hidden;
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 12px;
  border-bottom: 1px solid rgba(215, 199, 169, 0.72);
  background: rgba(244, 236, 219, 0.82);
}

.editor-drawer.is-collapsed .drawer-header {
  border-bottom: 0;
}

.drawer-categories {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow-x: auto;
}

.cat-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: #65523b;
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.cat-pill small {
  color: #8b775c;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.cat-pill:hover {
  background: rgba(255, 250, 240, 0.75);
}

.cat-pill[aria-selected="true"] {
  border-color: var(--game-forest);
  background: var(--game-forest);
  color: #fff4da;
}

.cat-pill[aria-selected="true"] small {
  color: #e9d199;
}

.drawer-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.drawer-filter-pill,
.drawer-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid #cbb793;
  border-radius: 8px;
  background: #fffaf0;
  color: #5b462e;
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.drawer-filter-pill[aria-pressed="true"] {
  border-color: var(--game-forest);
  background: #e4ecdc;
  color: var(--game-forest);
}

.drawer-chevron {
  width: 14px;
  height: 14px;
  transition: transform 0.16s ease;
}

.drawer-chevron.is-up {
  transform: rotate(180deg);
}

.drawer-body {
  padding: 10px 12px;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior: contain;
}

.drawer-empty {
  margin: 14px 0;
  text-align: center;
  color: var(--game-muted);
  font-size: 0.875rem;
}

.drawer-cards-strip {
  display: flex;
  align-items: stretch;
  gap: 10px;
  min-width: max-content;
}

.drawer-card {
  display: flex;
  flex-direction: column;
  width: 156px;
  flex-shrink: 0;
  padding: 7px;
  border: 1px solid #d7c7a9;
  border-radius: 10px;
  background: #fffdf8;
  gap: 6px;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}

.drawer-card.is-owned {
  background: #fdfaf2;
}

.drawer-card.is-active {
  border-color: var(--game-forest);
  background: #e7efe0;
  box-shadow: inset 0 0 0 1px var(--game-forest);
}

.drawer-card-main {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0;
  min-height: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.drawer-thumb {
  position: relative;
  display: grid;
  place-items: center;
  height: 60px;
  border-radius: 7px;
  background: #efe7d4;
  overflow: hidden;
}

.drawer-pixel-img {
  max-width: 52px;
  max-height: 52px;
  width: auto;
  height: auto;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

.drawer-frame-sprite {
  display: inline-block;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

.drawer-footprint-badge {
  position: absolute;
  top: 4px;
  left: 4px;
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(24, 48, 39, 0.78);
  color: #f7ebd0;
  font-size: 0.68rem;
  font-weight: 700;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}

.drawer-tag-badge {
  position: absolute;
  top: 4px;
  right: 4px;
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(230, 190, 118, 0.88);
  color: #463115;
  font-size: 0.66rem;
  font-weight: 700;
  line-height: 1.45;
}

.drawer-card-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.drawer-card-name {
  font-size: 0.8125rem;
  color: var(--game-forest);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.drawer-card-stats {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 0.71rem;
  font-variant-numeric: tabular-nums;
}

.drawer-qty-badge {
  color: #7c6b55;
}

.drawer-qty-badge.has-stock {
  color: #26593d;
  font-weight: 700;
}

.drawer-price-text {
  color: #936016;
  font-weight: 700;
  white-space: nowrap;
}

.drawer-card-foot {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: auto;
}

.drawer-action-btn {
  flex: 1;
  min-height: 28px;
  padding: 3px 6px;
  border: 1px solid #c9b18d;
  border-radius: 7px;
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.drawer-action-btn.is-buy {
  border-color: #234438;
  background: var(--game-forest);
  color: #fff4da;
}

.drawer-action-btn.is-place {
  border-color: #95b08f;
  background: #edf3e6;
  color: var(--game-forest);
}

.drawer-action-btn.is-place.is-selected {
  border-color: var(--game-forest);
  background: var(--game-forest);
  color: #fff4da;
}

.drawer-action-btn.is-buy-more {
  border-color: #d6b67d;
  background: #fbf0d6;
  color: #794e12;
}

.drawer-action-btn.is-maxed {
  background: #eee7d9;
  color: var(--game-muted);
}

.drawer-plus-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  min-height: 28px;
  padding: 0;
  border: 1px solid #d6b67d;
  border-radius: 7px;
  background: #fbf0d6;
  color: #794e12;
  flex-shrink: 0;
  cursor: pointer;
}

.drawer-plus-btn > .game-icon {
  width: 14px;
  height: 14px;
}

/* Modal dialogs */
.editor-modal-backdrop {
  pointer-events: auto;
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(11, 27, 21, 0.56);
  backdrop-filter: blur(3px);
}

.editor-modal-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(28rem, 100%);
  max-height: min(80dvh, 36rem);
  overflow: auto;
  padding: 16px 18px;
  border: 1.5px solid #284b43;
  border-radius: 12px;
  background: var(--game-paper);
  color: var(--game-ink);
  box-shadow: 0 18px 36px rgba(7, 19, 14, 0.42);
}

.editor-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.editor-modal-head h3 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  color: var(--game-forest);
  font-size: 1rem;
}

.editor-modal-head h3 > .game-icon {
  width: 18px;
  height: 18px;
  color: #b4781c;
}

.modal-close-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  min-height: 28px;
  padding: 0;
  border: 1px solid var(--game-line);
  border-radius: 7px;
  background: var(--game-paper-raised);
  color: var(--game-ink);
  cursor: pointer;
}

.editor-modal-lead {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.55;
  color: var(--game-ink);
}

.batch-items-list {
  list-style: none;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--game-line);
  border-radius: 8px;
  background: var(--game-paper-raised);
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 200px;
  overflow: auto;
}

.batch-item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.84rem;
}

.batch-item-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.batch-item-name small {
  color: var(--game-muted);
  font-weight: 600;
}

.batch-item-cost {
  color: #8c5a12;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.batch-summary-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f3ead6;
  font-size: 0.84rem;
}

.batch-summary-box > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.batch-total-val {
  color: #8c5a12;
  font-size: 0.98rem;
}

.batch-shortage,
.modal-inline-error {
  margin: 4px 0 0;
  color: #8a3529;
  font-size: 0.8125rem;
  font-weight: 600;
}

.editor-modal-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
}

.editor-spin {
  animation: editor-spin 0.9s linear infinite;
}

@keyframes editor-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 820px) {
  .editor-topbar {
    margin: 8px 8px 0;
    padding: 7px 9px;
  }
  .editor-drawer {
    margin: 0 8px 8px;
  }
  .selection-drag-tip {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .editor-spin {
    animation: none;
  }
}

html[data-reduced-motion="true"] .editor-spin {
  animation: none;
}
</style>
