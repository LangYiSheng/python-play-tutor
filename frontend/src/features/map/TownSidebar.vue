<template>
  <aside class="map-sidebar" aria-label="地图地点与人物">
    <div v-if="isMarketView && inMarket" class="market-return-card" aria-label="松荫集往返">
      <div class="market-return-head">
        <span class="market-return-eyebrow">
          <GameIcon name="sparkles" />
          <span>当前位于 · 松荫集</span>
        </span>
        <span class="market-return-tag">生活区</span>
      </div>
      <button
        type="button"
        class="town-secondary market-return-btn"
        :disabled="marketBusy"
        @click="$emit('leave-market')"
      >
        <GameIcon name="arrowLeft" />
        <span>{{ marketBusy ? "返回中…" : `返回${returnChapterLabel || "原章节"}` }}</span>
      </button>
    </div>

    <div
      v-else-if="mainGoal && mainGoalPlace && isOutdoor && !isMarketView"
      class="goal-card"
      aria-label="本章主线目标"
    >
      <span class="goal-card-label">
        <GameIcon name="flag" />
        <span>本章主线目标</span>
      </span>
      <p class="goal-card-text">{{ mainGoal.title }}</p>
      <div class="goal-card-actions">
        <button
          type="button"
          class="primary"
          :disabled="Boolean(mainGoalPlace.navigationBlock) || loading"
          @click="$emit('go-place', mainGoalPlace)"
        >
          <GameIcon name="navigation" />
          <span>{{ otherChapter ? "传送并前往" : "前往" }}</span>
        </button>
        <button
          type="button"
          class="town-secondary"
          @click="$emit('locate-place', mainGoalPlace.key)"
        >
          <span>在地图上定位</span>
        </button>
      </div>
    </div>

    <div class="map-filters game-segmented" role="group" aria-label="地图标记筛选">
      <button
        v-for="item in filters"
        :key="item.id"
        type="button"
        :aria-label="item.label"
        :title="item.text"
        :aria-pressed="filter === item.id"
        @click="$emit('update:filter', item.id)"
      >
        <GameIcon :name="item.icon" />
        <span aria-hidden="true">{{ item.text }}</span>
      </button>
    </div>

    <div class="map-target-list" aria-label="地图目标列表">
      <template v-if="isOutdoor">
        <template v-if="coreVenues.length">
          <div class="list-group-hdr">{{ isMarketView ? "集市建筑" : "核心场馆" }}</div>
          <button
            v-for="place in coreVenues"
            :key="place.key"
            type="button"
            class="place-row"
            :class="{ 'is-selected': selectedKey === place.key, 'is-main': place.isMainQuest }"
            :data-target="place.id"
            :aria-label="`选择${place.label}`"
            :aria-pressed="selectedKey === place.key"
            @click="$emit('select-place', place.key)"
          >
            <div class="place-row-main">
              <div class="place-row-name">
                <GameIcon :name="place.icon" />
                <span>{{ place.label }}</span>
                <span v-if="place.isMainQuest" class="main-mini-tag">主线</span>
              </div>
              <div class="place-row-sub">{{ place.subtitle }}</div>
            </div>
            <span v-if="place.badgeText || place.badgeIcon" class="place-row-badge">
              <span v-if="place.badgeText">{{ place.badgeText }}</span>
              <GameIcon v-if="place.badgeIcon" :name="place.badgeIcon" />
            </span>
          </button>
        </template>

        <template v-if="landmarkPlaces.length">
          <div class="list-group-hdr">广场地标</div>
          <button
            v-for="place in landmarkPlaces"
            :key="place.key"
            type="button"
            class="place-row"
            :class="{ 'is-selected': selectedKey === place.key }"
            :data-target="place.id"
            :aria-label="`选择${place.label}`"
            :aria-pressed="selectedKey === place.key"
            @click="$emit('select-place', place.key)"
          >
            <div class="place-row-main">
              <div class="place-row-name">
                <GameIcon :name="place.icon" />
                <span>{{ place.label }}</span>
              </div>
              <div class="place-row-sub">{{ place.subtitle }}</div>
            </div>
          </button>
        </template>

        <template v-if="shrinePlace">
          <div class="list-group-hdr">{{ isMarketView ? "往返晶柱" : "传送晶柱" }}</div>
          <button
            type="button"
            class="place-row"
            :class="{ 'is-selected': selectedKey === shrinePlace.key }"
            :data-target="shrinePlace.id"
            :aria-label="`选择${shrinePlace.label}`"
            :aria-pressed="selectedKey === shrinePlace.key"
            @click="$emit('select-place', shrinePlace.key)"
          >
            <div class="place-row-main">
              <div class="place-row-name">
                <GameIcon name="sparkles" />
                <span>{{ shrinePlace.label }}</span>
              </div>
              <div class="place-row-sub">{{ shrinePlace.subtitle }}</div>
            </div>
          </button>
        </template>

        <template v-if="gatePlaces.length">
          <div class="list-group-hdr">驿道城门</div>
          <button
            v-for="place in gatePlaces"
            :key="place.key"
            type="button"
            class="place-row"
            :class="{ 'is-selected': selectedKey === place.key }"
            :data-target="place.id"
            :data-exit-state="
              place.id === 'chapter_exit'
                ? place.gateState?.mode === 'open'
                  ? 'unlocked'
                  : 'locked'
                : undefined
            "
            :aria-label="`选择${place.label}`"
            :aria-pressed="selectedKey === place.key"
            @click="$emit('select-place', place.key)"
          >
            <div class="place-row-main">
              <div class="place-row-name">
                <GameIcon :name="place.icon" />
                <span>{{ place.label }}</span>
              </div>
              <div class="place-row-sub">{{ place.subtitle }}</div>
            </div>
          </button>
        </template>
      </template>

      <template v-else>
        <template v-if="landmarkPlaces.length">
          <div class="list-group-hdr">室内互动</div>
          <button
            v-for="place in landmarkPlaces"
            :key="place.key"
            type="button"
            class="place-row"
            :class="{ 'is-selected': selectedKey === place.key }"
            :data-target="place.id"
            :aria-label="`选择${place.label}`"
            :aria-pressed="selectedKey === place.key"
            @click="$emit('select-place', place.key)"
          >
            <div class="place-row-main">
              <div class="place-row-name">
                <GameIcon :name="place.icon" />
                <span>{{ place.label }}</span>
              </div>
              <div class="place-row-sub">{{ place.subtitle }}</div>
            </div>
          </button>
        </template>

        <template v-if="exitPlaces.length">
          <div class="list-group-hdr">出口</div>
          <button
            v-for="place in exitPlaces"
            :key="place.key"
            type="button"
            class="place-row"
            :class="{ 'is-selected': selectedKey === place.key }"
            :data-target="place.id"
            :aria-label="`选择${place.label}`"
            :aria-pressed="selectedKey === place.key"
            @click="$emit('select-place', place.key)"
          >
            <div class="place-row-main">
              <div class="place-row-name">
                <GameIcon :name="place.icon" />
                <span>{{ place.label }}</span>
              </div>
              <div class="place-row-sub">{{ place.subtitle }}</div>
            </div>
          </button>
        </template>
      </template>

      <template v-if="personPlaces.length">
        <div class="list-group-hdr">人物</div>
        <button
          v-for="place in personPlaces"
          :key="place.key"
          type="button"
          class="place-row is-person"
          :class="{ 'is-selected': selectedKey === place.key }"
          :data-target="place.id"
          :aria-label="`选择${place.label}`"
          :aria-pressed="selectedKey === place.key"
          @click="$emit('select-place', place.key)"
        >
          <div class="place-row-main">
            <div class="place-row-name">
              <GameIcon name="people" />
              <span>{{ place.label }}</span>
            </div>
            <div class="place-row-sub">{{ place.subtitle }}</div>
          </div>
        </button>
      </template>

      <p v-if="!visiblePlaces.length" class="map-empty">
        {{
          filter === "people"
            ? "这张地图上没有人物"
            : filter === "buildings"
              ? "这张地图上没有场馆"
              : "这张地图上没有可选地点"
        }}
      </p>
    </div>

    <section class="map-target-detail" aria-label="所选地图目标">
      <template v-if="selected">
        <h3 class="game-card-title">
          <GameIcon :name="selected.icon" />
          <span>{{ selected.label }}</span>
        </h3>
        <p class="detail-purpose">{{ selected.purpose }}</p>

        <dl v-if="selected.details && selected.details.length" class="detail-tasks">
          <div v-for="d in selected.details" :key="d.name" class="task-row">
            <dt>{{ d.name }}</dt>
            <dd>
              <template v-if="d.text != null">{{ d.text }}</template>
              <template v-else-if="d.total != null && d.done != null">
                <span>{{ d.done }}/{{ d.total }}</span>
                <span class="task-bar" aria-hidden="true">
                  <span
                    class="task-bar-fill"
                    :class="{ 'is-full': d.done >= d.total }"
                    :style="{
                      width: `${d.total > 0 ? Math.min(100, Math.round((d.done / d.total) * 100)) : 0}%`,
                    }"
                  />
                </span>
              </template>
            </dd>
          </div>
        </dl>

        <p v-if="selected.navigationBlock" class="map-access-message">
          {{ selected.navigationBlock }}
        </p>

        <div class="detail-actions">
          <template v-if="isMarketView">
            <template v-if="inMarket">
              <button
                type="button"
                class="primary"
                aria-label="前往所选目标"
                :disabled="Boolean(selected.navigationBlock) || loading"
                @click="$emit('go-place', selected)"
              >
                <GameIcon name="navigation" />
                <span>前往</span>
              </button>
              <button
                v-if="selected.kind === 'shrine' && canOpenRegion"
                type="button"
                class="town-secondary"
                @click="$emit('open-region')"
              >
                <GameIcon name="compass" />
                <span>打开青松郡</span>
              </button>
              <button
                v-else
                type="button"
                class="town-secondary"
                @click="$emit('locate-place', selected.key)"
              >
                <span>在地图上定位</span>
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="primary"
                aria-label="进入松荫集并前往"
                :disabled="!marketUnlocked || marketBusy || loading"
                @click="$emit('enter-market-and-go', selected)"
              >
                <GameIcon name="navigation" />
                <span>{{ marketBusy ? "前往中…" : "进入松荫集并前往" }}</span>
              </button>
              <button
                type="button"
                class="town-secondary"
                @click="$emit('locate-place', selected.key)"
              >
                <span>在地图上定位</span>
              </button>
            </template>
          </template>

          <template v-else-if="selected.kind === 'shrine'">
            <button
              v-if="canOpenRegion"
              type="button"
              class="primary"
              @click="$emit('open-region')"
            >
              <GameIcon name="compass" />
              <span>打开章节传送</span>
            </button>
            <button
              v-else
              type="button"
              class="primary"
              aria-label="前往所选目标"
              :disabled="Boolean(selected.navigationBlock) || loading"
              @click="$emit('go-place', selected)"
            >
              <GameIcon name="compass" />
              <span>{{ otherChapter ? "传送并前往" : "前往" }}</span>
            </button>
            <button
              type="button"
              class="town-secondary"
              @click="$emit('locate-place', selected.key)"
            >
              <span>在地图上定位</span>
            </button>
          </template>

          <template v-else-if="selected.kind === 'gate'">
            <button
              type="button"
              class="primary"
              :disabled="selected.gateState?.mode !== 'open' || !selected.gateState?.neighbor"
              @click="
                selected.gateState?.neighbor &&
                selected.gateKind &&
                $emit('preview-neighbor', selected.gateState.neighbor.id, selected.gateKind)
              "
            >
              <GameIcon name="map" />
              <span>
                {{
                  selected.gateState?.neighbor
                    ? `预览第 ${selected.gateState.neighbor.order} 章小镇`
                    : "预览相邻小镇"
                }}
              </span>
            </button>
            <button
              type="button"
              class="town-secondary"
              aria-label="前往所选目标"
              :disabled="Boolean(selected.navigationBlock) || loading"
              @click="$emit('go-place', selected)"
            >
              <span>走到{{ selected.gateEdgeLabel || "城门" }}</span>
            </button>
          </template>

          <template v-else>
            <button
              type="button"
              class="primary"
              aria-label="前往所选目标"
              :disabled="Boolean(selected.navigationBlock) || loading"
              @click="$emit('go-place', selected)"
            >
              <GameIcon name="navigation" />
              <span>{{ otherChapter ? "传送并前往" : "前往" }}</span>
            </button>
            <button
              type="button"
              class="town-secondary"
              @click="$emit('locate-place', selected.key)"
            >
              <span>在地图上定位</span>
            </button>
          </template>
        </div>
      </template>

      <p v-else class="map-detail-hint">
        {{
          isMarketView
            ? inMarket
              ? "点选地图标记或上方列表查看路线，点击「前往」即可自动寻路。"
              : "点选地图标记或上方列表可预览松荫集设施，也可直接前往松荫集。"
            : otherChapter && !viewingChapterUnlocked
              ? viewingChapterLockReason
              : otherChapter
                ? "点选地图标记或上方列表可传送并寻路前往，也可直接传送至此章晶柱。"
                : "点选地图上的标记或上方列表，查看地点说明并自动寻路前往。"
        }}
      </p>

      <div v-if="isMarketView && !inMarket" class="cross-chapter-bar">
        <button
          type="button"
          class="primary map-teleport-action"
          :disabled="!marketUnlocked || marketBusy"
          @click="$emit('enter-market')"
        >
          <GameIcon :name="marketUnlocked ? 'sparkles' : 'lock'" />
          <span>{{ marketBusy ? "前往中…" : marketUnlocked ? "前往松荫集" : "通关第 1 章后开放" }}</span>
        </button>
      </div>

      <div v-else-if="!isMarketView && otherChapter && viewingChapterId != null" class="cross-chapter-bar">
        <button
          type="button"
          class="primary map-teleport-action"
          :disabled="!viewingChapterUnlocked"
          :title="viewingChapterLockReason || undefined"
          @click="$emit('teleport-viewing', viewingChapterId)"
        >
          <GameIcon :name="viewingChapterUnlocked ? 'sparkles' : 'lock'" />
          <span>{{ viewingChapterUnlocked ? "传送至此章晶柱" : "完成前置章节后解锁" }}</span>
        </button>
      </div>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import type { MapFilterKind } from "../mapTargets";
import type { GateKind, TownMainGoal, TownPlaceItem } from "./types";

const props = defineProps<{
  places: readonly TownPlaceItem[];
  filter: MapFilterKind;
  selectedKey: string;
  mainGoal: TownMainGoal | null;
  isOutdoor: boolean;
  otherChapter: boolean;
  viewingChapterId: number | null;
  viewingChapterUnlocked: boolean;
  viewingChapterLockReason: string;
  canOpenRegion: boolean;
  loading: boolean;
  isMarketView?: boolean;
  inMarket?: boolean;
  marketUnlocked?: boolean;
  marketBusy?: boolean;
  returnChapterLabel?: string;
}>();

defineEmits<{
  "update:filter": [value: MapFilterKind];
  "select-place": [key: string];
  "locate-place": [key: string];
  "go-place": [place: TownPlaceItem];
  "open-region": [];
  "preview-neighbor": [chapterId: number, exitedGate: GateKind];
  "teleport-viewing": [chapterId: number];
  "enter-market": [];
  "enter-market-and-go": [place: TownPlaceItem];
  "leave-market": [];
}>();

const filters = [
  { id: "all", label: "筛选全部", text: "全部", icon: "compass" },
  { id: "buildings", label: "筛选场馆", text: "场馆", icon: "building" },
  { id: "people", label: "筛选人物", text: "人物", icon: "people" },
] as const;

const visiblePlaces = computed(() =>
  props.places.filter((place) => {
    if (props.filter === "all") return true;
    if (props.filter === "people") return place.kind === "person";
    return place.kind !== "person";
  }),
);

const coreVenues = computed(() => visiblePlaces.value.filter((p) => p.kind === "building"));
const landmarkPlaces = computed(() => visiblePlaces.value.filter((p) => p.kind === "landmark"));
const shrinePlace = computed(() => visiblePlaces.value.find((p) => p.kind === "shrine") ?? null);
const gatePlaces = computed(() => visiblePlaces.value.filter((p) => p.kind === "gate"));
const exitPlaces = computed(() => visiblePlaces.value.filter((p) => p.kind === "exit"));
const personPlaces = computed(() => visiblePlaces.value.filter((p) => p.kind === "person"));

const mainGoalPlace = computed(() =>
  props.mainGoal
    ? props.places.find((p) => p.kind === "building" && p.id === props.mainGoal!.buildingId) ?? null
    : null,
);

const selected = computed(
  () => visiblePlaces.value.find((p) => p.key === props.selectedKey) ?? null,
);
</script>
