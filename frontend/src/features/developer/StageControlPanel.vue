<template>
  <div class="developer-panel">
    <section class="developer-section developer-status-bar" aria-label="当前关卡状态">
      <div class="developer-status-item">
        <span>当前所在</span>
        <strong>{{ currentChapterLabel }}</strong>
      </div>
      <div class="developer-status-item">
        <span>场景位置</span>
        <strong class="developer-mono">{{ locationLabel }}</strong>
      </div>
      <div class="developer-status-item">
        <span>角色身份</span>
        <strong>{{ session.user?.name }} · {{ session.user?.town_preview ? "体验学生" : "开发账号" }}</strong>
      </div>
    </section>

    <section v-if="session.user?.town_preview" class="developer-section">
      <div class="developer-switch-row">
        <label for="developer-demo-pass" class="developer-switch-copy"><strong>演示通行</strong><span>可跳过开放章节和活动解锁限制，学习进度按实际作答保存。</span></label>
        <span class="game-switch">
          <input id="developer-demo-pass" type="checkbox" role="switch" :checked="session.demoPass" :disabled="action.busy" @change="toggleDemoPass">
          <span class="game-switch-track" aria-hidden="true"></span>
        </span>
      </div>
      <ToolFeedback v-if="action.name === 'demo-pass'" :error="action.error" />
    </section>

    <section class="developer-section" aria-labelledby="developer-stage-list-title">
      <div class="developer-list-heading">
        <h4 id="developer-stage-list-title" class="game-card-title">
          <GameIcon name="compass" />章节关卡直达
        </h4>
        <span class="developer-help">可跨解锁限制进入任意开放章节</span>
      </div>

      <p v-if="!chapters.length" class="town-empty">当前班级暂无课程章节。</p>
      <ul v-else class="developer-stage-list">
        <li
          v-for="(chapter, idx) in chapters"
          :key="chapter.id"
          class="developer-stage-row"
          :class="{ 'is-current': chapter.id === currentChapterId }"
        >
          <div class="developer-stage-meta">
            <div class="developer-stage-title">
              <ChapterNumber :number="chapter.order_index ?? idx + 1" />
              <strong :title="chapter.title">{{ chapter.title }}</strong>
            </div>
            <div class="developer-stage-tags">
              <span v-if="chapter.id === currentChapterId" class="developer-tag is-current">当前所在</span>
              <span v-else-if="!chapter.available" class="developer-tag is-muted">
                {{ chapter.status === "paused" ? "已暂停" : chapter.status === "published" ? "等待开放" : "未开放" }}
              </span>
              <span v-else-if="chapter.completed" class="developer-tag is-done">已通关</span>
              <span v-else-if="chapter.unlocked === false" class="developer-tag is-locked">常规锁定</span>
              <span v-else class="developer-tag">已解锁</span>
              <span v-if="chapter.available && (chapter.threshold_stars ?? 0) > 0" class="developer-stage-progress">
                ★ {{ chapter.earned_stars ?? 0 }} / {{ chapter.threshold_stars }}
              </span>
              <span v-else-if="chapter.available && (chapter.required_total ?? 0) > 0" class="developer-stage-progress">
                必做 {{ chapter.required_done ?? 0 }} / {{ chapter.required_total }}
              </span>
            </div>
          </div>

          <div class="developer-actions">
            <button
              type="button"
              class="town-primary"
              :disabled="action.busy || !chapter.available"
              @click="jumpToChapter(chapter.id)"
            >
              <GameIcon name="compass" />
              {{ chapter.id === currentChapterId ? "回到入口" : "直达此章" }}
            </button>
            <button
              type="button"
              class="town-secondary"
              :disabled="action.busy"
              @click="requestChapterReset(chapter.id, chapter.title)"
            >
              <GameIcon name="refresh" />重置本章
            </button>
          </div>
        </li>
      </ul>

      <section v-if="resetTarget" class="developer-confirm" aria-label="确认重置单章进度">
        <h4 class="game-card-title">
          <GameIcon name="refresh" />确认重置「{{ resetTarget.title }}」的进度？
        </h4>
        <p>仅清除当前学生在本班该章节的资料阅读、练习（含已做题目记录）与测验记录，其他章节进度保持不变。</p>
        <div class="developer-actions">
          <button type="button" class="town-primary" :disabled="action.busy" @click="confirmChapterReset">
            {{ action.busy ? "正在重置…" : "确认重置本章" }}
          </button>
          <button type="button" class="town-secondary" :disabled="action.busy" @click="resetTarget = null">
            取消
          </button>
        </div>
      </section>
      <ToolFeedback
        v-if="action.name === 'jump' || action.name === 'reset-chapter'"
        :error="action.error"
        :message="action.message"
      />
    </section>

    <section class="developer-section" aria-labelledby="developer-warp-title">
      <div class="developer-list-heading">
        <h4 id="developer-warp-title" class="game-card-title">
          <GameIcon name="building" />小镇快捷瞬移
        </h4>
        <span class="developer-help">在当前章节内一键传送至目标地点</span>
      </div>
      <div class="developer-warp-grid">
        <button
          v-for="item in landmarks"
          :key="item.key"
          type="button"
          class="developer-warp-card"
          :disabled="action.busy"
          @click="warp(item.key)"
        >
          <strong>{{ item.label }}</strong>
          <span>{{ item.description }}</span>
        </button>
      </div>
      <ToolFeedback v-if="action.name === 'warp'" :error="action.error" :message="action.message" />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import ChapterNumber from "../../shared/ChapterNumber.vue";
import GameIcon from "../../shared/GameIcon.vue";
import ToolFeedback from "./ToolFeedback.vue";
import { useDeveloperTools, useToolAction } from "./useDeveloperTools";
import type { ExperienceLandmark, LandmarkKey } from "./types";

const DEFAULT_LANDMARKS: ExperienceLandmark[] = [
  { key: "south_gate", label: "南门出生点", description: "城镇广场南侧入镇口" },
  { key: "crystal_pillar", label: "传送晶柱", description: "广场中央章节传送晶柱" },
  { key: "east_gate", label: "东门出口", description: "听涛小屋东侧通往下一章出口" },
  { key: "library", label: "小镇图书馆", description: "图书管理员 · 阅读资料" },
  { key: "workshop", label: "练习屋", description: "教授 · 客观题与互动练习" },
  { key: "arena", label: "编程实验室", description: "编程教练 · 编程题实战" },
  { key: "mayor_hall", label: "镇长考场", description: "镇长 · 章节考试" },
];

const MAP_LABELS: Record<string, string> = {
  town_hub: "青松学镇",
  library: "小镇图书馆",
  workshop: "练习屋",
  arena: "编程实验室",
  mayor_hall: "镇长考场",
};

const { overview, session, activeTab, load } = useDeveloperTools();
const action = reactive(useToolAction());
const resetTarget = ref<{ id: number; title: string } | null>(null);

const chapters = computed(() => overview.value?.chapters ?? []);
const landmarks = computed(() => overview.value?.landmarks?.length ? overview.value.landmarks : DEFAULT_LANDMARKS);
const currentChapterId = computed(
  () => overview.value?.current_chapter_id ?? session.currentChapterId ?? null,
);
const currentChapterLabel = computed(() => {
  const ch = chapters.value.find((item) => item.id === currentChapterId.value);
  if (!ch) return "暂未定位章节";
  const idx = ch.order_index ?? chapters.value.indexOf(ch) + 1;
  return `第 ${idx} 章 · ${ch.title}`;
});
const locationLabel = computed(() => {
  const player = session.world?.player ?? overview.value?.player;
  if (!player) return "—";
  const label = MAP_LABELS[player.map_key] ?? player.map_key;
  return `${label} (${player.tile_x}, ${player.tile_y})`;
});

watch(activeTab, () => {
  resetTarget.value = null;
});

function toggleDemoPass(event: Event) {
  const input = event.target as HTMLInputElement;
  const enabled = input.checked;
  input.checked = session.demoPass;
  return action.run("demo-pass", async ({ client, current }) => {
    if (await session.applyWorldMutation(client.demoPassMutation(enabled)) && current()) await load();
  });
}

function jumpToChapter(chapterId: number) {
  resetTarget.value = null;
  return action.run("jump", async ({ client, current }) => {
    const completed = await session.applyWorldMutation(
      client.jumpChapterMutation(chapterId, "south_gate"),
    );
    if (current() && !completed) throw new Error("章节直达未完成，请重试。");
    if (current()) session.open(null);
  });
}

function warp(landmark: LandmarkKey) {
  resetTarget.value = null;
  return action.run("warp", async ({ client, current }) => {
    const completed = await session.applyWorldMutation(client.warpMutation(landmark));
    if (current() && !completed) throw new Error("快捷瞬移未完成，请重试。");
    if (current()) session.open(null);
  });
}

function requestChapterReset(id: number, title: string) {
  action.clear();
  resetTarget.value = { id, title };
}

function confirmChapterReset() {
  const target = resetTarget.value;
  if (!target) return;
  return action.run("reset-chapter", async ({ client, current }) => {
    const completed = await session.applyWorldMutation(
      client.resetChaptersMutation([target.id]),
    );
    if (!current()) return;
    if (!completed) throw new Error("单章进度重置未完成，请重试。");
    resetTarget.value = null;
    await load();
    if (current()) action.message = `已重置「${target.title}」的进度。`;
  });
}
</script>
