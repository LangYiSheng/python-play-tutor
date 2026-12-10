<template>
  <section class="market-workspace market-pets">
    <div v-if="loading" class="market-state-card" role="status">
      <GameIcon name="spinner" class="market-spin" />
      <span>正在推开伴宠小院的木门…</span>
    </div>
    <div v-else-if="loadError" class="market-state-card is-error" role="alert">
      <GameIcon name="alertCircle" />
      <p>{{ loadError }}</p>
      <button type="button" class="town-secondary" @click="loadState">
        <GameIcon name="refresh" /><span>重试</span>
      </button>
    </div>
    <div v-else class="market-book">
      <aside class="market-card pet-stage-card">
        <GamePanelHeader icon="leaf" title="伴宠互动台">
          <template #actions>
            <span class="pinecone-pill" :aria-label="`当前松果余额 ${wallet.balance}`">
              <GameIcon name="leaf" />
              <span>{{ wallet.balance }} 松果</span>
            </span>
          </template>
        </GamePanelHeader>

        <div class="pet-stage-body">
          <div class="courtyard-stage" data-tutorial-target="market-pets-stage">
            <span
              v-if="displayPetName"
              class="pet-name-bubble"
              aria-label="当前伴宠名字"
            >
              {{ displayPetName }}
            </span>
            <div class="pet-canvas-wrap">
              <canvas
                ref="petCanvas"
                class="pixel-canvas"
                width="64"
                height="80"
                :aria-label="selectedPet ? `伴宠预览：${selectedPet.name}` : '伴宠预览'"
              />
              <span v-if="petImageError" class="preview-unavailable-badge" role="status">
                预览图暂不可用
              </span>
              <span class="pet-shadow" aria-hidden="true" />
            </div>
            <div class="pet-stage-meta">
              <strong>{{ selectedPet?.name ?? "选择一只小动物" }}</strong>
              <p v-if="selectedPet">{{ selectedPet.description }}</p>
            </div>
          </div>

          <div v-if="selectedPet" class="pet-companion-actions">
            <template v-if="!selectedPet.owned">
              <button
                type="button"
                class="town-primary pet-action-btn"
                :disabled="busy || wallet.balance < selectedPet.price"
                @click="adoptPet(selectedPet)"
              >
                <GameIcon name="sparkles" />
                <span>
                  {{
                    busy
                      ? "正在办理领养…"
                      : `领养「${selectedPet.name}」· ${selectedPet.price} 松果`
                  }}
                </span>
              </button>
              <p v-if="wallet.balance < selectedPet.price" class="pet-shortfall-hint">
                松果不足，还差 {{ selectedPet.price - wallet.balance }} 松果。
              </p>
            </template>
            <template v-else-if="appearance.pet_id === selectedPet.id">
              <div class="pet-active-banner">
                <GameIcon name="check" />
                <span>正在小镇与你同行</span>
              </div>
              <button
                type="button"
                class="town-secondary pet-action-btn"
                :disabled="busy"
                @click="restPet"
              >
                <GameIcon name="pause" />
                <span>{{ busy ? "处理中…" : "让它回小院休息" }}</span>
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="town-primary pet-action-btn"
                :disabled="busy"
                @click="summonPet(selectedPet)"
              >
                <GameIcon name="play" />
                <span>{{ busy ? "召唤中…" : `邀请「${selectedPet.name}」同行` }}</span>
              </button>
            </template>
          </div>

          <form
            class="py-naming-terminal"
            @click="onTerminalContainerClick"
            @submit.prevent="submitPetName"
          >
            <div class="terminal-chrome">
              <span class="terminal-dots" aria-hidden="true">
                <span class="terminal-dot is-coral" />
                <span class="terminal-dot is-gold" />
                <span class="terminal-dot is-sage" />
              </span>
              <span class="terminal-title">&gt;_ pet_naming.py · Python REPL</span>
              <span
                class="terminal-status-tag"
                :class="{
                  'is-ready': canNamePet && validation.valid,
                  'is-locked': !canNamePet,
                }"
              >
                {{ !canNamePet ? "待领养" : validation.valid ? "可运行" : "待输入" }}
              </span>
            </div>

            <div class="terminal-screen">
              <div class="terminal-input-row">
                <span class="terminal-prompt" aria-hidden="true">&gt;&gt;&gt;</span>
                <input
                  id="pet-name-code-input"
                  ref="petNameInput"
                  v-model="petNameCode"
                  type="text"
                  class="terminal-input"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder='name = "团子"'
                  aria-label="输入 Python 赋值语句给伴宠起名"
                  :disabled="busy"
                />
              </div>

              <div
                class="terminal-output"
                :class="validation.valid ? 'is-ok' : 'is-warn'"
                role="status"
                aria-live="polite"
              >
                <span class="terminal-output-text">
                  <template v-if="validation.valid && validation.petName">
                    # 输出：伴宠将被命名为「{{ validation.petName }}」
                  </template>
                  <template v-else>
                    # 提示：{{ validation.message }}
                  </template>
                </span>
                <button
                  v-if="!validation.valid && validation.suggestion && petNameCode.trim()"
                  type="button"
                  class="terminal-fix-btn"
                  @click.stop="applySuggestedCode(validation.suggestion)"
                >
                  填入参考写法
                </button>
              </div>
            </div>

            <div class="terminal-footer">
              <small v-if="!canNamePet" class="terminal-lock-note">
                先领养一只伴宠，就能用 Python 赋值语句给它起名字啦。
              </small>
              <small v-else class="terminal-lock-note">
                使用单/双引号给 <code>name</code> 赋值，点击终端任意处即可输入
              </small>
              <button
                type="submit"
                class="town-primary terminal-run-btn"
                :disabled="busy || !canNamePet || !validation.valid"
              >
                <GameIcon name="play" />
                <span>{{ busy ? "运行中…" : "运行并起名" }}</span>
              </button>
            </div>
          </form>

          <p v-if="actionError" class="market-inline-error" role="alert">
            <GameIcon name="alertCircle" />
            <span>{{ actionError }}</span>
          </p>
        </div>
      </aside>

      <section class="market-card pet-roster-card">
        <GamePanelHeader
          icon="sparkles"
          title="小院伙伴"
          :detail="`已领养 ${ownedCount} / ${pets.length} 只`"
        />
        <div class="pet-roster-body">
          <p v-if="!pets.length" class="town-empty">伴宠小院暂时还没有小动物入住。</p>
          <div v-else class="pet-grid">
            <article
              v-for="pet in pets"
              :key="pet.id"
              class="pet-card"
              :class="{
                'is-selected': selectedPetId === pet.id,
                'is-active': appearance.pet_id === pet.id,
              }"
            >
              <button
                type="button"
                class="pet-card-btn"
                :aria-pressed="selectedPetId === pet.id"
                @click="selectPet(pet)"
              >
                <div class="pet-thumb-stage">
                  <span
                    class="pet-thumb-sprite"
                    :style="petThumbStyle(pet)"
                    aria-hidden="true"
                  />
                </div>
                <div class="pet-card-meta">
                  <div class="pet-card-head">
                    <strong>{{ pet.name }}</strong>
                    <span v-if="appearance.pet_id === pet.id" class="pill-badge is-equipped">同行中</span>
                    <span v-else-if="pet.owned" class="pill-badge is-owned">已领养</span>
                    <span v-else class="pill-badge is-price">{{ pet.price }} 松果</span>
                  </div>
                  <p class="pet-card-desc">{{ pet.description }}</p>
                </div>
              </button>
            </article>
          </div>
        </div>
      </section>
    </div>
    <TutorialSpotlight
      module-id="market_pets"
      target='[data-tutorial-target="market-pets-stage"]'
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
  MarketChangedPayload,
  MarketPetItem,
  MarketWallet,
} from "../../shared/marketTypes";
import {
  drawSpriteFrame,
  loadPixelImage,
  resolvePetSpriteUrl,
  resolveSpriteThumbStyle,
} from "./pixelPreview";
import {
  formatPetNameAssignment,
  validatePetNameAssignment,
} from "./petNameValidator";

const emit = defineEmits<{
  marketChanged: [payload: MarketChangedPayload];
}>();

const session = useSession();
const uiPrefs = useUiPreferences();

const loading = ref(true);
const loadError = ref("");
const actionError = ref("");
const busy = ref(false);

const wallet = ref<MarketWallet>({ balance: 0, total_earned: 0, total_spent: 0 });
const appearance = ref<MarketAppearance>({
  outfit_id: "chara_0",
  dye_id: null,
  pet_id: null,
  pet_name: null,
  title_id: null,
});
const pets = ref<MarketPetItem[]>([]);
const selectedPetId = ref<string>("");
const petNameCode = ref("");
const petNameInput = ref<HTMLInputElement | null>(null);

const petCanvas = ref<HTMLCanvasElement | null>(null);
const petImageError = ref(false);
const animTick = ref(0);
const WALK_COLS = [1, 0, 1, 2] as const;

let loadSeq = 0;
let renderSeq = 0;
let animTimer: number | null = null;

const selectedPet = computed(
  () => pets.value.find((p) => p.id === selectedPetId.value) ?? pets.value[0] ?? null,
);

const ownedCount = computed(() => pets.value.filter((p) => p.owned).length);

const validation = computed(() => validatePetNameAssignment(petNameCode.value));

const canNamePet = computed(() => {
  return Boolean(selectedPet.value?.owned || appearance.value.pet_id);
});

const displayPetName = computed(() => {
  if (validation.value.valid && validation.value.petName) {
    return validation.value.petName;
  }
  return appearance.value.pet_name ?? "";
});

function petThumbStyle(pet: MarketPetItem): Record<string, string> {
  const url = resolvePetSpriteUrl(pet.sprite_key ?? pet.id, pet.sprite_url);
  return (
    resolveSpriteThumbStyle(url, { col: 1, row: 0, scale: 3 }) ?? {
      backgroundImage: `url('${url}')`,
    }
  );
}

async function renderPetCanvas() {
  const canvas = petCanvas.value;
  const pet = selectedPet.value;
  if (!canvas || !pet) return;
  const seq = ++renderSeq;
  petImageError.value = false;
  const url = resolvePetSpriteUrl(pet.sprite_key ?? pet.id, pet.sprite_url);
  try {
    const img = await loadPixelImage(url);
    if (seq !== renderSeq || !petCanvas.value) return;
    const col = uiPrefs.reducedMotion
      ? 1
      : WALK_COLS[animTick.value % WALK_COLS.length];
    drawSpriteFrame(petCanvas.value, img, {
      col,
      row: 0,
      frameWidth: pet.frame_width ?? 16,
      frameHeight: pet.frame_height ?? 20,
      scale: 4,
    });
  } catch {
    if (seq !== renderSeq) return;
    const ctx = petCanvas.value?.getContext("2d");
    if (ctx && petCanvas.value) {
      ctx.clearRect(0, 0, petCanvas.value.width, petCanvas.value.height);
    }
    petImageError.value = true;
  }
}

function syncAnimTimer() {
  if (animTimer !== null) {
    window.clearInterval(animTimer);
    animTimer = null;
  }
  if (!uiPrefs.reducedMotion) {
    animTimer = window.setInterval(() => {
      animTick.value = (animTick.value + 1) % WALK_COLS.length;
    }, 280);
  } else {
    animTick.value = 0;
  }
}

async function loadState() {
  const cid = session.classroomId;
  if (!cid) {
    loading.value = false;
    loadError.value = "请先加入班级后再访问伴宠小院。";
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
    appearance.value = data.appearance;
    const ownedSet = new Set(data.owned_item_ids ?? []);
    const rawPets: MarketPetItem[] =
      data.pets ??
      (data.catalog ?? [])
        .filter((item) => item.category === "pet")
        .map((item) => ({
          id: item.id,
          name: item.name,
          description: item.description,
          price: item.price,
          owned: Boolean(item.owned || ownedSet.has(item.id)),
          sprite_key: item.sprite_key ?? item.id,
          sprite_url: item.sprite_url ?? null,
          frame_width: item.frame_width,
          frame_height: item.frame_height,
        }));
    pets.value = rawPets.map((pet) => ({
      ...pet,
      owned: Boolean(pet.owned || ownedSet.has(pet.id) || pet.id === data.appearance.pet_id),
    }));
    selectedPetId.value =
      data.appearance.pet_id ??
      pets.value.find((p) => p.owned)?.id ??
      pets.value[0]?.id ??
      "";
    petNameCode.value = data.appearance.pet_name
      ? formatPetNameAssignment(data.appearance.pet_name)
      : "";
  } catch (err) {
    if (seq !== loadSeq || session.classroomId !== cid) return;
    loadError.value = err instanceof Error ? err.message : "伴宠小院加载失败，请重试。";
  } finally {
    if (seq === loadSeq && session.classroomId === cid) {
      loading.value = false;
      await nextTick();
      void renderPetCanvas();
    }
  }
}

function selectPet(pet: MarketPetItem) {
  actionError.value = "";
  selectedPetId.value = pet.id;
}

function onTerminalContainerClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, input")) return;
  petNameInput.value?.focus();
}

function applySuggestedCode(suggestion: string) {
  petNameCode.value = suggestion;
  petNameInput.value?.focus();
}

async function adoptPet(pet: MarketPetItem) {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  if (wallet.value.balance < pet.price) {
    actionError.value = `松果不足，还差 ${pet.price - wallet.value.balance} 松果。`;
    return;
  }
  busy.value = true;
  actionError.value = "";
  try {
    const res = await purchaseMarketItem(cid, pet.id);
    if (session.classroomId !== cid) return;
    wallet.value = res.wallet;
    pets.value = pets.value.map((p) =>
      p.id === pet.id ? { ...p, owned: true } : p,
    );
    if (res.appearance) {
      appearance.value = res.appearance;
    }
    emit("marketChanged", {
      wallet: res.wallet,
      ...(res.appearance ? { appearance: res.appearance } : {}),
    });
    notify(`已领养伴宠「${pet.name}」！快邀它同行并给它起个名字吧。`);
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "领养失败，请稍后重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

async function summonPet(pet: MarketPetItem) {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  busy.value = true;
  actionError.value = "";
  try {
    const res = await updateMarketAppearance({
      classroom_id: cid,
      pet_id: pet.id,
    });
    if (session.classroomId !== cid) return;
    appearance.value = res.appearance;
    emit("marketChanged", { appearance: res.appearance });
    notify(`「${pet.name}」已经开心地跟在你身后啦！`);
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "切换同行伴宠失败，请重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

async function restPet() {
  const cid = session.classroomId;
  if (!cid || busy.value) return;
  busy.value = true;
  actionError.value = "";
  try {
    const res = await updateMarketAppearance({
      classroom_id: cid,
      pet_id: null,
    });
    if (session.classroomId !== cid) return;
    appearance.value = res.appearance;
    emit("marketChanged", { appearance: res.appearance });
    notify("已让伴宠回小院休息。");
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "操作失败，请重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

async function submitPetName() {
  const cid = session.classroomId;
  if (!cid || busy.value || !canNamePet.value || !validation.value.valid || !validation.value.petName) {
    return;
  }
  const targetPetId =
    selectedPet.value?.owned ? selectedPet.value.id : appearance.value.pet_id;
  busy.value = true;
  actionError.value = "";
  try {
    const res = await updateMarketAppearance({
      classroom_id: cid,
      ...(targetPetId ? { pet_id: targetPetId } : {}),
      pet_name_statement: petNameCode.value.trim(),
    });
    if (session.classroomId !== cid) return;
    appearance.value = res.appearance;
    if (res.appearance.pet_name) {
      petNameCode.value = formatPetNameAssignment(res.appearance.pet_name);
    }
    emit("marketChanged", { appearance: res.appearance });
    notify(`赋值成功！你的伴宠现在叫「${res.appearance.pet_name ?? validation.value.petName}」。`);
  } catch (err) {
    if (session.classroomId !== cid) return;
    actionError.value = err instanceof Error ? err.message : "起名保存失败，请检查语句后重试。";
  } finally {
    if (session.classroomId === cid) busy.value = false;
  }
}

watch(
  [petCanvas, selectedPetId, animTick],
  ([canvas]) => {
    if (canvas) void renderPetCanvas();
  },
  { flush: "post" },
);

watch(() => uiPrefs.reducedMotion, () => {
  syncAnimTimer();
  void renderPetCanvas();
}, { immediate: true });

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
  if (animTimer !== null) window.clearInterval(animTimer);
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
  grid-template-columns: minmax(320px, 38%) minmax(0, 1fr);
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

.pet-stage-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--game-panel-padding);
}

.courtyard-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 16px 14px;
  border: 1px solid #c6d0b4;
  border-radius: var(--game-control-radius);
  background: linear-gradient(180deg, #eff4e4 0%, #e0ead0 66%, #cddbb6 100%);
  text-align: center;
}

.pet-name-bubble {
  padding: 2px 10px;
  border: 1px solid #284b43;
  border-radius: 999px;
  background: #203b32;
  color: #fff3d6;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.pet-canvas-wrap {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 88px;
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

.pet-shadow {
  position: absolute;
  bottom: 4px;
  width: 44px;
  height: 10px;
  border-radius: 50%;
  background: #203b3233;
}

.pet-stage-meta strong {
  display: block;
  color: var(--game-forest);
  font-size: 1rem;
}

.pet-stage-meta p {
  margin: 4px 0 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

.pet-companion-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pet-action-btn {
  width: 100%;
}

.pet-active-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border: 1px solid #b5c7a7;
  border-radius: var(--game-control-radius);
  background: #e8eddf;
  color: var(--game-forest);
  font-size: var(--game-label-size);
  font-weight: 600;
}

.pet-active-banner .game-icon {
  width: 16px;
  height: 16px;
}

.pet-shortfall-hint {
  margin: 0;
  color: #8a3529;
  font-size: var(--game-caption-size);
}

.py-naming-terminal {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #284b43;
  border-radius: 10px;
  background: #122721;
  color: #f7f1e3;
  box-shadow:
    inset 0 1px 0 rgba(255, 244, 214, 0.06),
    0 4px 12px rgba(10, 24, 19, 0.14);
  cursor: text;
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.py-naming-terminal:focus-within {
  border-color: #e6be76;
  box-shadow:
    0 0 0 1px rgba(230, 190, 118, 0.28),
    0 6px 16px rgba(10, 24, 19, 0.2);
}

.terminal-chrome {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid rgba(230, 190, 118, 0.16);
  background: #18322a;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 0.75rem;
  user-select: none;
}

.terminal-dots {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.terminal-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.terminal-dot.is-coral {
  background: #d97a66;
}

.terminal-dot.is-gold {
  background: #e6be76;
}

.terminal-dot.is-sage {
  background: #6eb88d;
}

.terminal-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #e6be76;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.terminal-status-tag {
  padding: 1px 7px;
  border: 1px solid rgba(230, 190, 118, 0.26);
  border-radius: 999px;
  background: rgba(230, 190, 118, 0.1);
  color: #d6c5a0;
  font-size: 0.6875rem;
  font-weight: 600;
  flex-shrink: 0;
}

.terminal-status-tag.is-ready {
  border-color: rgba(140, 224, 181, 0.42);
  background: rgba(140, 224, 181, 0.14);
  color: #9be8c0;
}

.terminal-status-tag.is-locked {
  border-color: rgba(164, 186, 175, 0.25);
  background: rgba(164, 186, 175, 0.08);
  color: #9bb5a8;
}

.terminal-screen {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 13px 10px;
  background: #122721;
}

.terminal-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
}

.terminal-prompt {
  color: #e6be76;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: var(--game-label-size);
  font-weight: 700;
  line-height: 1.5;
  flex-shrink: 0;
  user-select: none;
}

.py-naming-terminal .terminal-input-row input#pet-name-code-input.terminal-input,
.py-naming-terminal .terminal-input-row input#pet-name-code-input.terminal-input:hover,
.py-naming-terminal .terminal-input-row input#pet-name-code-input.terminal-input:focus,
.py-naming-terminal .terminal-input-row input#pet-name-code-input.terminal-input:focus-visible {
  flex: 1;
  min-width: 0;
  min-height: 26px;
  height: auto;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 0;
  outline: none;
  box-shadow: none;
  background: transparent;
  background-color: transparent;
  color: #f7f1e3;
  caret-color: #e6be76;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: var(--game-label-size);
  line-height: 1.5;
  appearance: none;
  -webkit-appearance: none;
}

.py-naming-terminal .terminal-input-row input#pet-name-code-input.terminal-input::placeholder {
  color: #7ea394;
  opacity: 0.85;
}

.terminal-output {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 6px 10px;
  padding: 2px 0 0 2px;
  font-family: "JetBrains Mono", Consolas, monospace;
  font-size: 0.78125rem;
  line-height: 1.55;
}

.terminal-output.is-ok {
  color: #8ee0b5;
}

.terminal-output.is-warn {
  color: #f4b686;
}

.terminal-output-text {
  flex: 1 1 160px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.terminal-fix-btn {
  min-height: 24px;
  padding: 1px 8px;
  border: 1px solid rgba(230, 190, 118, 0.45);
  border-radius: 5px;
  background: rgba(230, 190, 118, 0.14);
  color: #fae5b8;
  font-family: inherit;
  font-size: 0.75rem;
  line-height: 1.3;
  cursor: pointer;
}

.terminal-fix-btn:hover,
.terminal-fix-btn:focus-visible {
  background: rgba(230, 190, 118, 0.26);
  border-color: #e6be76;
  color: #fff6de;
}

.terminal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px 10px;
  border-top: 1px dashed rgba(230, 190, 118, 0.18);
  background: #152d26;
  cursor: default;
}

.terminal-lock-note {
  flex: 1 1 150px;
  color: #9cb9ac;
  font-size: 0.75rem;
  line-height: 1.45;
}

.terminal-lock-note code {
  color: #e6be76;
  font-family: "JetBrains Mono", Consolas, monospace;
}

.py-naming-terminal .terminal-run-btn {
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid #e6be76;
  border-radius: 7px;
  background: linear-gradient(180deg, #326452 0%, #254d3f 100%);
  color: #fff6de;
  font-size: 0.8125rem;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(6, 18, 13, 0.28);
}

.py-naming-terminal .terminal-run-btn:hover:not(:disabled) {
  background: linear-gradient(180deg, #3c7761 0%, #2c5c4b 100%);
  color: #fffaf0;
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

.pet-roster-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--game-panel-padding);
}

.pet-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
  gap: 10px;
}

.pet-card {
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  overflow: hidden;
}

.pet-card.is-selected {
  border-color: var(--game-forest);
  background: #eef3e6;
}

.pet-card.is-active {
  border-color: #89ac7e;
}

.pet-card-btn {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: 100%;
  height: 100%;
  padding: 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
  text-align: left;
  color: inherit;
}

.pet-thumb-stage {
  display: grid;
  place-items: center;
  height: 68px;
  border-radius: 6px;
  background: #ebf1df;
}

.pet-thumb-sprite {
  display: inline-block;
  width: 48px;
  height: 60px;
  background-size: 300% 400%;
  background-position: 50% 0;
  background-repeat: no-repeat;
  image-rendering: pixelated;
}

.pet-card-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pet-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

.pet-card-head strong {
  color: var(--game-forest);
  font-size: var(--game-label-size);
}

.pet-card-desc {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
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
