<template>
  <section class="market-workspace market-tailor">
    <div v-if="loading" class="market-state-card" role="status">
      <GameIcon name="spinner" class="market-spin" />
      <span>正在整理松荫衣装铺的衣架与染缸…</span>
    </div>
    <div v-else-if="loadError" class="market-state-card is-error" role="alert">
      <GameIcon name="alertCircle" />
      <p>{{ loadError }}</p>
      <button type="button" class="town-secondary" @click="loadState">
        <GameIcon name="refresh" /><span>重试</span>
      </button>
    </div>
    <div v-else class="market-book">
      <aside class="market-card market-mirror-card">
        <GamePanelHeader icon="sparkles" title="试衣镜">
          <template #actions>
            <span class="pinecone-pill" :aria-label="`当前松果余额 ${wallet.balance}`">
              <GameIcon name="leaf" />
              <span>{{ wallet.balance }} 松果</span>
            </span>
          </template>
        </GamePanelHeader>
        <div class="mirror-body">
          <div
            class="mirror-stage"
            :class="{ 'is-previewing': hasUnsavedPreview }"
            data-tutorial-target="market-tailor-stage"
          >
            <span v-if="previewTitleObj" class="mirror-title-badge">
              <GameIcon name="award" />
              <span>{{ previewTitleObj.name }}</span>
            </span>
            <div class="mirror-sprite-box">
              <canvas
                ref="previewCanvas"
                class="pixel-canvas"
                width="80"
                height="100"
                :aria-label="`装束预览：${previewOutfitObj?.name ?? '默认装束'}`"
              />
              <span v-if="previewImageError" class="preview-unavailable-badge" role="status">
                预览图暂不可用
              </span>
              <span class="mirror-shadow" aria-hidden="true" />
            </div>
            <div class="mirror-status-line">
              <span v-if="needsPurchaseItem" class="status-tag is-unowned">正在试穿 · 未购买</span>
              <span v-else-if="hasUnsavedPreview" class="status-tag is-changed">试穿中 · 尚未保存</span>
              <span v-else class="status-tag is-equipped">当前已穿戴</span>
            </div>
          </div>

          <div class="mirror-controls" aria-label="试衣镜视角与动作控制">
            <div class="game-segmented mirror-dir-group" role="group" aria-label="角色朝向">
              <button
                v-for="dir in directionOptions"
                :key="dir.value"
                type="button"
                :aria-pressed="direction === dir.value"
                @click="direction = dir.value"
              >
                {{ dir.label }}
              </button>
            </div>
            <button
              type="button"
              class="town-secondary mirror-play-btn"
              :aria-pressed="walking"
              :aria-label="walking ? '暂停行走预览' : '播放行走预览'"
              @click="walking = !walking"
            >
              <GameIcon :name="walking ? 'pause' : 'play'" />
              <span>{{ walking ? "暂停" : "行走" }}</span>
            </button>
          </div>

          <dl class="mirror-summary">
            <div>
              <dt>装束</dt>
              <dd>{{ previewOutfitObj?.name ?? "青松学子装" }}</dd>
            </div>
            <div>
              <dt>染色</dt>
              <dd>
                <span
                  class="dye-dot-mini"
                  :style="{ backgroundColor: previewDyeSwatch }"
                  aria-hidden="true"
                />
                <span>{{ previewDyeObj?.name ?? "原色" }}</span>
              </dd>
            </div>
            <div>
              <dt>称号</dt>
              <dd>{{ previewTitleObj?.name ?? "未佩戴" }}</dd>
            </div>
          </dl>

          <p v-if="actionError" class="market-inline-error" role="alert">
            <GameIcon name="alertCircle" />
            <span>{{ actionError }}</span>
          </p>

          <div class="mirror-actions">
            <template v-if="needsPurchaseItem">
              <button
                type="button"
                class="town-primary mirror-main-btn"
                :disabled="busy || wallet.balance < needsPurchaseItem.price"
                @click="buyItem(needsPurchaseItem.id, needsPurchaseItem.name, needsPurchaseItem.price)"
              >
                <GameIcon name="sparkles" />
                <span>
                  {{
                    busy
                      ? "正在购买…"
                      : `购买「${needsPurchaseItem.name}」· ${needsPurchaseItem.price} 松果`
                  }}
                </span>
              </button>
              <p v-if="wallet.balance < needsPurchaseItem.price" class="market-hint-text">
                松果不足，还差 {{ needsPurchaseItem.price - wallet.balance }} 松果，可去章节任务升星获取。
              </p>
            </template>
            <button
              v-else
              type="button"
              class="town-primary mirror-main-btn"
              :disabled="busy || !hasUnsavedPreview"
              @click="savePreviewAppearance"
            >
              <GameIcon name="check" />
              <span>{{ busy ? "保存中…" : hasUnsavedPreview ? "保存并穿戴" : "已穿戴当前搭配" }}</span>
            </button>
            <button
              v-if="hasUnsavedPreview"
              type="button"
              class="town-secondary"
              :disabled="busy"
              @click="resetPreview"
            >
              <GameIcon name="reset" /><span>还原当前穿戴</span>
            </button>
          </div>
        </div>
      </aside>

      <section class="market-card market-catalog-card">
        <GamePanelHeader :tabs="true">
          <div class="tailor-tabs" role="tablist" aria-label="衣装铺分类">
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'outfits'"
              @click="activeTab = 'outfits'"
            >
              <GameIcon name="sparkles" />
              <span>装束衣橱</span>
              <small>({{ outfits.length }})</small>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'dyes'"
              @click="activeTab = 'dyes'"
            >
              <GameIcon name="filter" />
              <span>染色调色板</span>
              <small>({{ dyes.length }})</small>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'titles'"
              @click="activeTab = 'titles'"
            >
              <GameIcon name="award" />
              <span>学习称号</span>
              <small>({{ unlockedTitlesCount }}/{{ titles.length }})</small>
            </button>
          </div>
        </GamePanelHeader>

        <div class="catalog-body">
          <div v-if="activeTab === 'outfits'" role="tabpanel" aria-label="装束衣橱">
            <p v-if="!outfits.length" class="town-empty">衣装铺暂未上架装束。</p>
            <div v-else class="outfit-grid">
              <article
                v-for="item in outfits"
                :key="item.id"
                class="tailor-item-card"
                :class="{
                  'is-selected': previewOutfitId === item.id,
                  'is-equipped': appearance.outfit_id === item.id,
                }"
              >
                <button
                  type="button"
                  class="tailor-card-select"
                  :aria-pressed="previewOutfitId === item.id"
                  @click="selectOutfit(item)"
                >
                  <div class="outfit-thumb-stage">
                    <span
                      class="outfit-thumb-sprite"
                      :style="outfitThumbStyle(item)"
                      aria-hidden="true"
                    />
                  </div>
                  <div class="tailor-item-meta">
                    <div class="tailor-item-head">
                      <strong>{{ item.name }}</strong>
                      <span v-if="appearance.outfit_id === item.id" class="pill-badge is-equipped">穿戴中</span>
                      <span v-else-if="item.owned" class="pill-badge is-owned">已拥有</span>
                      <span v-else class="pill-badge is-price">{{ item.price }} 松果</span>
                    </div>
                    <p class="tailor-item-desc">{{ item.description }}</p>
                  </div>
                </button>
                <div class="tailor-item-foot">
                  <button
                    v-if="!item.owned"
                    type="button"
                    class="town-primary tailor-mini-btn"
                    :disabled="busy || wallet.balance < item.price"
                    @click="buyItem(item.id, item.name, item.price)"
                  >
                    {{ wallet.balance < item.price ? "松果不足" : `购买 · ${item.price} 松果` }}
                  </button>
                  <button
                    v-else-if="appearance.outfit_id !== item.id"
                    type="button"
                    class="town-secondary tailor-mini-btn"
                    :disabled="busy"
                    @click="quickEquipOutfit(item.id)"
                  >
                    立即穿戴
                  </button>
                  <span v-else class="tailor-equipped-note">
                    <GameIcon name="check" />当前装束
                  </span>
                </div>
              </article>
            </div>
          </div>

          <div v-else-if="activeTab === 'dyes'" role="tabpanel" aria-label="染色调色板">
            <p class="catalog-intro">点击色卡可在左侧试衣镜实时试染当前装束，共 {{ dyes.length }} 种色泽，染色效果会同步到小镇与班级合影墙。</p>
            <div class="dye-grid">
              <article
                v-for="dye in dyes"
                :key="dye.id"
                class="dye-card"
                :class="{
                  'is-selected': normalizedPreviewDyeId === dye.id,
                  'is-equipped': normalizedSavedDyeId === dye.id,
                }"
              >
                <button
                  type="button"
                  class="dye-card-select"
                  :aria-pressed="normalizedPreviewDyeId === dye.id"
                  :title="dye.description ? `${dye.name} · ${dye.description}` : dye.name"
                  @click="selectDye(dye)"
                >
                  <span
                    class="dye-swatch"
                    :style="{ backgroundColor: dyeSwatch(dye) }"
                    aria-hidden="true"
                  >
                    <GameIcon
                      v-if="normalizedSavedDyeId === dye.id"
                      name="check"
                      class="dye-swatch-check"
                    />
                  </span>
                  <div class="dye-card-info">
                    <strong class="dye-card-name">{{ dye.name }}</strong>
                    <span v-if="normalizedSavedDyeId === dye.id" class="pill-badge is-equipped">使用中</span>
                    <span v-else-if="dye.owned" class="pill-badge is-owned">已拥有</span>
                    <span v-else class="pill-badge is-price">{{ dye.price }} 松果</span>
                  </div>
                </button>
                <div class="dye-card-foot">
                  <button
                    v-if="!dye.owned"
                    type="button"
                    class="town-primary dye-mini-btn"
                    :disabled="busy || wallet.balance < dye.price"
                    @click="buyItem(dye.id, dye.name, dye.price)"
                  >
                    {{ wallet.balance < dye.price ? "松果不足" : `解锁 · ${dye.price} 松果` }}
                  </button>
                  <button
                    v-else-if="normalizedSavedDyeId !== dye.id"
                    type="button"
                    class="town-secondary dye-mini-btn"
                    :disabled="busy"
                    @click="quickApplyDye(dye.id)"
                  >
                    应用此色
                  </button>
                  <span v-else class="tailor-equipped-note dye-equipped-note">
                    <GameIcon name="check" />当前染色
                  </span>
                </div>
              </article>
            </div>
          </div>

          <div v-else role="tabpanel" aria-label="学习称号">
            <p class="catalog-intro">称号记录你在青松学镇的学习里程碑，佩戴后会显示在星星排行榜与班级合影墙中。</p>
            <p v-if="!titles.length" class="town-empty">暂无可用学习称号。</p>
            <ul v-else class="title-list">
              <li
                v-for="item in titles"
                :key="item.id"
                class="title-row"
                :class="{
                  'is-unlocked': item.unlocked,
                  'is-equipped': appearance.title_id === item.id,
                }"
              >
                <span class="title-icon-box" aria-hidden="true">
                  <GameIcon :name="item.unlocked ? 'award' : 'lock'" />
                </span>
                <div class="title-info">
                  <div class="tailor-item-head">
                    <strong>{{ item.name }}</strong>
                    <span v-if="appearance.title_id === item.id" class="pill-badge is-equipped">佩戴中</span>
                    <span v-else-if="item.unlocked" class="pill-badge is-owned">已获得</span>
                    <span v-else class="pill-badge is-locked">未解锁</span>
                  </div>
                  <p class="tailor-item-desc">{{ item.description }}</p>
                  <small v-if="!item.unlocked && item.unlock_condition" class="title-unlock-hint">
                    解锁条件：{{ item.unlock_condition }}
                  </small>
                </div>
                <div class="title-actions">
                  <button
                    v-if="item.unlocked && appearance.title_id === item.id"
                    type="button"
                    class="town-secondary"
                    :disabled="busy"
                    @click="equipTitle(null)"
                  >
                    卸下
                  </button>
                  <button
                    v-else-if="item.unlocked"
                    type="button"
                    class="town-primary"
                    :disabled="busy"
                    @click="equipTitle(item.id)"
                  >
                    佩戴称号
                  </button>
                  <button
                    v-else
                    type="button"
                    class="town-secondary"
                    disabled
                  >
                    尚未解锁
                  </button>
                </div>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
    <TutorialSpotlight
      module-id="market_tailor"
      target='[data-tutorial-target="market-tailor-stage"]'
      placement="right"
      action-label="知道了"
      :active="!loading && !loadError"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import { notify } from "../../shared/api";
import { useSession } from "../../shared/session";
import { useUiPreferences } from "../../shared/uiPreferences";
import {
  fetchMarketState,
  purchaseMarketItem,
  updateMarketAppearance,
} from "../../shared/marketApi";
import type {
  MarketAppearance,
  MarketCatalogItem,
  MarketChangedPayload,
  MarketDyeItem,
  MarketTitleItem,
  MarketWallet,
} from "../../shared/marketTypes";
import {
  DEFAULT_DYE,
  PRESET_DYES,
  directionToRow,
  drawSpriteFrame,
  isNeutralDye,
  loadPixelImage,
  resolveOutfitSpriteUrl,
  resolveSpriteThumbStyle,
  type SpriteDirection,
} from "./pixelPreview";

const emit = defineEmits<{
  marketChanged: [payload: MarketChangedPayload];
}>();

const session = useSession();
const uiPrefs = useUiPreferences();

const loading = ref(true);
const loadError = ref("");
const actionError = ref("");
const busy = ref(false);
const activeTab = ref<"outfits" | "dyes" | "titles">("outfits");

const wallet = ref<MarketWallet>({ balance: 0, total_earned: 0, total_spent: 0 });
const appearance = ref<MarketAppearance>({
  outfit_id: "chara_0",
  dye_id: null,
  pet_id: null,
  pet_name: null,
  title_id: null,
});

const outfits = ref<MarketCatalogItem[]>([]);
const dyes = ref<MarketDyeItem[]>([]);
const titles = ref<MarketTitleItem[]>([]);

const previewOutfitId = ref("chara_0");
const previewDyeId = ref<string | null>(null);
const previewTitleId = ref<string | null>(null);

const direction = ref<SpriteDirection>("down");
const walking = ref(!uiPrefs.reducedMotion);
const walkFrameIndex = ref(0);
const previewCanvas = ref<HTMLCanvasElement | null>(null);
const previewImageError = ref(false);

const directionOptions: ReadonlyArray<{ value: SpriteDirection; label: string }> = [
  { value: "down", label: "正" },
  { value: "left", label: "左" },
  { value: "right", label: "右" },
  { value: "up", label: "背" },
];

const WALK_SEQUENCE = [1, 0, 1, 2] as const;

let loadSeq = 0;
let walkTimer: number | null = null;
let renderSeq = 0;

const defaultDyeId = computed(
  () => dyes.value.find((d) => isNeutralDye(d))?.id ?? DEFAULT_DYE.id,
);

function normalizeDyeId(id: string | null | undefined): string {
  return id || defaultDyeId.value;
}

const normalizedSavedDyeId = computed(() => normalizeDyeId(appearance.value.dye_id));
const normalizedPreviewDyeId = computed(() => normalizeDyeId(previewDyeId.value));

const previewOutfitObj = computed(
  () => outfits.value.find((item) => item.id === previewOutfitId.value) ?? outfits.value[0] ?? null,
);

const previewDyeObj = computed(() => {
  const id = normalizedPreviewDyeId.value;
  return (
    dyes.value.find((d) => d.id === id) ?? {
      id: DEFAULT_DYE.id,
      name: "原色",
      price: 0,
      owned: true,
      hue: 0,
      sat: 0,
      light: 0,
      swatch: "#7a9e87",
    }
  );
});

const previewTitleObj = computed(
  () => titles.value.find((item) => item.id === previewTitleId.value) ?? null,
);

const unlockedTitlesCount = computed(() => titles.value.filter((t) => t.unlocked).length);

function dyeSwatch(dye: Pick<MarketDyeItem, "id" | "hue" | "sat" | "light" | "swatch">): string {
  if (dye.swatch) return dye.swatch;
  const preset = PRESET_DYES.find((p) => p.id === dye.id);
  if (preset) return preset.swatch;
  if (isNeutralDye(dye)) return "#7a9e87";
  const multiplier = dye.sat >= 0.15 && dye.sat <= 2.5 && dye.light >= 0.4 && dye.light <= 2.5;
  const h = ((dye.hue % 360) + 360) % 360;
  if (multiplier) {
    const s = Math.max(24, Math.min(82, Math.round(52 * dye.sat)));
    const l = Math.max(26, Math.min(72, Math.round(48 * dye.light)));
    return `hsl(${Math.round(h)}deg ${s}% ${l}%)`;
  }
  const s = Math.max(18, Math.min(82, 46 + (Math.abs(dye.sat) > 1.5 ? dye.sat : dye.sat * 100)));
  const l = Math.max(24, Math.min(76, 48 + (Math.abs(dye.light) > 1.5 ? dye.light : dye.light * 100)));
  return `hsl(${Math.round((145 + h) % 360)}deg ${Math.round(s)}% ${Math.round(l)}%)`;
}

const previewDyeSwatch = computed(() => dyeSwatch(previewDyeObj.value));

const needsPurchaseItem = computed<{ id: string; name: string; price: number } | null>(() => {
  if (previewOutfitObj.value && !previewOutfitObj.value.owned) {
    return {
      id: previewOutfitObj.value.id,
      name: previewOutfitObj.value.name,
      price: previewOutfitObj.value.price,
    };
  }
  if (previewDyeObj.value && !previewDyeObj.value.owned) {
    return {
      id: previewDyeObj.value.id,
      name: previewDyeObj.value.name,
      price: previewDyeObj.value.price,
    };
  }
  return null;
});

const hasUnsavedPreview = computed(() => {
  return (
    previewOutfitId.value !== appearance.value.outfit_id ||
    normalizedPreviewDyeId.value !== normalizedSavedDyeId.value ||
    (previewTitleId.value ?? null) !== (appearance.value.title_id ?? null)
  );
});

function outfitThumbStyle(item: MarketCatalogItem): Record<string, string> {
  const url = resolveOutfitSpriteUrl(item.sprite_key ?? item.id, item.sprite_url);
  return (
    resolveSpriteThumbStyle(url, { col: 1, row: 0, scale: 3 }) ?? {
      backgroundImage: `url('${url}')`,
    }
  );
}

async function renderPreview() {
  const canvas = previewCanvas.value;
  if (!canvas) return;
  const seq = ++renderSeq;
  previewImageError.value = false;
  const outfit = previewOutfitObj.value;
  const url = resolveOutfitSpriteUrl(
    outfit?.sprite_key ?? previewOutfitId.value ?? appearance.value.outfit_id,
    outfit?.sprite_url ?? appearance.value.outfit_sprite_url,
  );
  try {
    const img = await loadPixelImage(url);
    if (seq !== renderSeq || !previewCanvas.value) return;
    const col = walking.value ? WALK_SEQUENCE[walkFrameIndex.value % WALK_SEQUENCE.length] : 1;
    drawSpriteFrame(previewCanvas.value, img, {
      col,
      row: directionToRow(direction.value),
      frameWidth: outfit?.frame_width ?? 16,
      frameHeight: outfit?.frame_height ?? 20,
      scale: 5,
      spriteUrl: url,
      dyeId: previewDyeObj.value.id,
      dye: {
        hue: previewDyeObj.value.hue,
        sat: previewDyeObj.value.sat,
        light: previewDyeObj.value.light,
      },
    });
  } catch {
    if (seq !== renderSeq) return;
    const ctx = previewCanvas.value?.getContext("2d");
    if (ctx && previewCanvas.value) {
      ctx.clearRect(0, 0, previewCanvas.value.width, previewCanvas.value.height);
    }
    previewImageError.value = true;
  }
}

function syncWalkTimer() {
  if (walkTimer !== null) {
    window.clearInterval(walkTimer);
    walkTimer = null;
  }
  if (walking.value && !uiPrefs.reducedMotion) {
    walkTimer = window.setInterval(() => {
      walkFrameIndex.value = (walkFrameIndex.value + 1) % WALK_SEQUENCE.length;
    }, 220);
  } else {
    walkFrameIndex.value = 0;
  }
}

function hydrateState(data: Awaited<ReturnType<typeof fetchMarketState>>) {
  wallet.value = data.wallet;
  appearance.value = data.appearance;
  const ownedSet = new Set(data.owned_item_ids ?? []);

  const rawOutfits =
    data.outfits ??
    (data.catalog ?? []).filter((item) => item.category === "outfit");
  outfits.value = rawOutfits.map((item) => ({
    ...item,
    owned: Boolean(item.owned || ownedSet.has(item.id) || item.id === data.appearance.outfit_id),
  }));

  const rawDyes: MarketDyeItem[] =
    data.dyes ??
    (data.catalog ?? [])
      .filter((item) => item.category === "dye")
      .map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        price: item.price,
        owned: Boolean(item.owned || ownedSet.has(item.id)),
        hue: item.dye?.hue ?? 0,
        sat: item.dye?.sat ?? 0,
        light: item.dye?.light ?? 0,
        swatch: item.dye?.swatch ?? null,
      }));
  const hasDefaultDye = rawDyes.some((d) => isNeutralDye(d));
  dyes.value = hasDefaultDye
    ? rawDyes.map((d) => ({ ...d, owned: Boolean(d.owned || ownedSet.has(d.id) || d.price === 0) }))
    : [
        {
          id: DEFAULT_DYE.id,
          name: "原色",
          description: "装束原本的绘本配色",
          price: 0,
          owned: true,
          hue: 0,
          sat: 1.0,
          light: 1.0,
          swatch: "#7a9e87",
        },
        ...rawDyes.map((d) => ({ ...d, owned: Boolean(d.owned || ownedSet.has(d.id)) })),
      ];

  const rawTitles: MarketTitleItem[] =
    data.titles ??
    (data.catalog ?? [])
      .filter((item) => item.category === "title")
      .map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        unlocked: Boolean(item.unlocked ?? item.owned),
        equipped: item.id === data.appearance.title_id,
        unlock_condition: item.unlock_hint ?? null,
      }));
  titles.value = rawTitles;

  previewOutfitId.value = data.appearance.outfit_id || outfits.value[0]?.id || "chara_0";
  previewDyeId.value = data.appearance.dye_id ?? DEFAULT_DYE.id;
  previewTitleId.value = data.appearance.title_id ?? null;
}

async function loadState() {
  const cid = session.classroomId;
  if (!cid) {
    loading.value = false;
    loadError.value = "请先加入班级后再访问松荫衣装铺。";
    return;
  }
  const seq = ++loadSeq;
  loading.value = true;
  loadError.value = "";
  actionError.value = "";
  try {
    const data = await fetchMarketState(cid);
    if (seq !== loadSeq || session.classroomId !== cid) return;
    hydrateState(data);
  } catch (err) {
    if (seq !== loadSeq || session.classroomId !== cid) return;
    loadError.value = err instanceof Error ? err.message : "松荫衣装铺加载失败，请重试。";
  } finally {
    if (seq === loadSeq && session.classroomId === cid) {
      loading.value = false;
      await nextTick();
      void renderPreview();
    }
  }
}

function selectOutfit(item: MarketCatalogItem) {
  actionError.value = "";
  previewOutfitId.value = item.id;
}

function selectDye(dye: MarketDyeItem) {
  actionError.value = "";
  previewDyeId.value = dye.id;
}

function resetPreview() {
  actionError.value = "";
  previewOutfitId.value = appearance.value.outfit_id;
  previewDyeId.value = appearance.value.dye_id ?? DEFAULT_DYE.id;
  previewTitleId.value = appearance.value.title_id ?? null;
}

async function buyItem(itemId: string, itemName: string, price: number) {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  if (wallet.value.balance < price) {
    actionError.value = `松果不足，还需要 ${price - wallet.value.balance} 松果。`;
    return;
  }
  busy.value = true;
  actionError.value = "";
  try {
    const res = await purchaseMarketItem(cid, itemId);
    if (session.classroomId !== cid) return;
    wallet.value = res.wallet;
    outfits.value = outfits.value.map((o) =>
      o.id === itemId ? { ...o, owned: true } : o,
    );
    dyes.value = dyes.value.map((d) =>
      d.id === itemId ? { ...d, owned: true } : d,
    );
    if (res.appearance) {
      appearance.value = res.appearance;
    }
    emit("marketChanged", {
      wallet: res.wallet,
      ...(res.appearance ? { appearance: res.appearance } : {}),
    });
    notify(`已购入「${itemName}」，快试穿看看吧！`);
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "购买失败，请稍后重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

async function applyAppearancePatch(patch: {
  outfit_id?: string;
  dye_id?: string | null;
  title_id?: string | null;
}, successMsg: string) {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  busy.value = true;
  actionError.value = "";
  try {
    const res = await updateMarketAppearance({
      classroom_id: cid,
      ...patch,
    });
    if (session.classroomId !== cid) return;
    appearance.value = res.appearance;
    previewOutfitId.value = res.appearance.outfit_id;
    previewDyeId.value = res.appearance.dye_id ?? DEFAULT_DYE.id;
    previewTitleId.value = res.appearance.title_id ?? null;
    emit("marketChanged", { appearance: res.appearance });
    notify(successMsg);
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "外观保存失败，请重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

function savePreviewAppearance() {
  void applyAppearancePatch(
    {
      outfit_id: previewOutfitId.value,
      dye_id: normalizedPreviewDyeId.value,
      title_id: previewTitleId.value,
    },
    "已换上新装束！",
  );
}

function quickEquipOutfit(outfitId: string) {
  previewOutfitId.value = outfitId;
  void applyAppearancePatch({ outfit_id: outfitId }, "已换上新装束！");
}

function quickApplyDye(dyeId: string) {
  previewDyeId.value = dyeId;
  void applyAppearancePatch({ dye_id: dyeId }, "已更新装束染色！");
}

function equipTitle(titleId: string | null) {
  previewTitleId.value = titleId;
  void applyAppearancePatch(
    { title_id: titleId },
    titleId ? "已佩戴学习称号！" : "已卸下学习称号。",
  );
}

watch(
  [previewCanvas, previewOutfitId, previewDyeId, direction, walkFrameIndex, walking],
  ([canvas]) => {
    if (canvas) void renderPreview();
  },
  { flush: "post" },
);

watch(
  [walking, () => uiPrefs.reducedMotion],
  ([isWalking, reduced]) => {
    if (reduced && isWalking) walking.value = false;
    syncWalkTimer();
  },
  { immediate: true },
);

watch(() => session.classroomId, () => {
  loadSeq++;
  busy.value = false;
  actionError.value = "";
  void loadState();
});

onMounted(() => {
  void loadState();
});

onBeforeUnmount(() => {
  loadSeq++;
  if (walkTimer !== null) window.clearInterval(walkTimer);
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
  grid-template-columns: minmax(290px, 32%) minmax(0, 1fr);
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

.mirror-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--game-panel-padding);
}

.mirror-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 18px 14px 14px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: linear-gradient(180deg, #f3ecda 0%, #e7dec7 68%, #d7cca9 100%);
}

.mirror-stage.is-previewing {
  border-color: var(--game-gold);
}

.mirror-title-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  border: 1px solid #c9a255;
  border-radius: 999px;
  background: #284b43;
  color: #fff2d6;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.mirror-title-badge .game-icon {
  width: 13px;
  height: 13px;
  color: var(--game-gold);
}

.mirror-sprite-box {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 112px;
}

.pixel-canvas {
  display: block;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

.preview-unavailable-badge {
  position: absolute;
  padding: 2px 8px;
  border: 1px solid #c9a79d;
  border-radius: 6px;
  background: #fdf4f1;
  color: #8a3529;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.mirror-shadow {
  position: absolute;
  bottom: 4px;
  width: 54px;
  height: 12px;
  border-radius: 50%;
  background: #203b3233;
}

.mirror-status-line {
  display: flex;
  justify-content: center;
}

.status-tag {
  padding: 2px 10px;
  border-radius: 999px;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.status-tag.is-equipped {
  background: #dbe8d0;
  color: var(--game-forest);
}

.status-tag.is-changed {
  background: #f5e4bc;
  color: #7c5112;
}

.status-tag.is-unowned {
  background: #f4ded4;
  color: #8c3d29;
}

.mirror-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.mirror-dir-group {
  flex: 1;
}

.mirror-dir-group button {
  flex: 1;
  padding: 4px 8px;
}

.mirror-play-btn {
  flex-shrink: 0;
}

.mirror-summary {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  font-size: var(--game-label-size);
}

.mirror-summary > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mirror-summary dt {
  color: var(--game-muted);
  font-weight: 500;
}

.mirror-summary dd {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--game-forest);
  font-weight: 600;
}

.dye-dot-mini {
  width: 12px;
  height: 12px;
  border: 1px solid #513b2844;
  border-radius: 50%;
  flex-shrink: 0;
}

.mirror-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: auto;
}

.mirror-main-btn {
  width: 100%;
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

.market-hint-text {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.tailor-tabs {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  overflow-x: auto;
}

.tailor-tabs small {
  color: var(--game-muted);
  font-weight: 500;
}

.catalog-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--game-panel-padding);
}

.catalog-intro {
  margin: 0 0 12px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.outfit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 10px;
}

.tailor-item-card,
.dye-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  overflow: hidden;
}

.tailor-item-card.is-selected,
.dye-card.is-selected {
  border-color: var(--game-forest);
  background: #eef3e6;
}

.tailor-item-card.is-equipped,
.dye-card.is-equipped {
  border-color: #9ab390;
}

.tailor-card-select {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: 100%;
  padding: 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
  text-align: left;
  color: inherit;
}

.outfit-thumb-stage {
  display: grid;
  place-items: center;
  height: 74px;
  border-radius: 6px;
  background: #efe8d5;
}

.outfit-thumb-sprite {
  display: inline-block;
  width: 48px;
  height: 60px;
  background-size: 300% 400%;
  background-position: 50% 0;
  background-repeat: no-repeat;
  image-rendering: pixelated;
}

.tailor-item-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tailor-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

.tailor-item-head strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
}

.tailor-item-desc {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

.tailor-item-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding: 8px 10px;
  border-top: 1px solid #e7dcc5;
}

.tailor-mini-btn {
  width: 100%;
}

.tailor-equipped-note {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.tailor-equipped-note .game-icon {
  width: 15px;
  height: 15px;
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

.pill-badge.is-owned {
  background: #ebe4d4;
  color: #5d4a33;
}

.pill-badge.is-price {
  background: #f8e9c4;
  color: #825410;
}

.pill-badge.is-locked {
  background: #ebe3d5;
  color: var(--game-muted);
}

.dye-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.dye-card {
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    box-shadow 0.15s ease;
}

.dye-card.is-selected {
  border-color: var(--game-forest);
  background: #edf3e5;
  box-shadow: 0 0 0 1px var(--game-forest);
}

.dye-card-select {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 11px 8px 9px;
  border: 0;
  border-radius: 0;
  background: transparent;
  text-align: center;
  color: inherit;
}

.dye-swatch {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 2.5px solid #fffaf0;
  border-radius: 50%;
  box-shadow:
    inset 0 3px 6px rgba(255, 255, 255, 0.34),
    inset 0 -3px 5px rgba(15, 24, 20, 0.2),
    0 0 0 1px rgba(112, 95, 67, 0.45);
  flex-shrink: 0;
  transition:
    transform 0.14s ease,
    box-shadow 0.14s ease;
}

.dye-card:hover .dye-swatch {
  transform: scale(1.05);
}

.dye-card.is-selected .dye-swatch {
  box-shadow:
    inset 0 3px 6px rgba(255, 255, 255, 0.34),
    inset 0 -3px 5px rgba(15, 24, 20, 0.18),
    0 0 0 2px #284b43,
    0 0 0 4px rgba(230, 190, 118, 0.55);
}

.dye-swatch-check {
  width: 18px;
  height: 18px;
  color: #fffdf7;
  filter: drop-shadow(0 1px 2px rgba(12, 24, 18, 0.65));
}

.dye-card-info {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
}

.dye-card-name {
  color: var(--game-forest);
  font-size: var(--game-label-size);
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.dye-card-foot {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: auto;
  padding: 6px 8px;
  border-top: 1px solid #e7dcc5;
}

.dye-card-foot .dye-mini-btn {
  width: 100%;
  min-height: 28px;
  padding: 3px 8px;
  font-size: var(--game-caption-size);
}

.dye-equipped-note {
  justify-content: center;
  min-height: 28px;
}

@media (max-width: 1120px) {
  .dye-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .dye-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.title-list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: #f3ede0;
}

.title-row.is-unlocked {
  background: var(--game-paper-raised);
}

.title-row.is-equipped {
  border-color: #9bb58e;
  background: #e8eddf;
}

.title-icon-box {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--game-line);
  border-radius: 8px;
  background: var(--game-paper);
  color: var(--game-muted);
  flex-shrink: 0;
}

.title-row.is-unlocked .title-icon-box {
  background: #284b43;
  border-color: #284b43;
  color: var(--game-gold);
}

.title-icon-box .game-icon {
  width: 18px;
  height: 18px;
}

.title-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 200px;
  min-width: 0;
}

.title-unlock-hint {
  color: #825614;
  font-size: var(--game-caption-size);
}

.title-actions {
  flex-shrink: 0;
}

@media (max-width: 820px) {
  .market-book {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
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
