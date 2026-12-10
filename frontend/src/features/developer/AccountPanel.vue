<template>
  <div class="developer-panel">
    <dl class="developer-account">
      <div><dt>当前学生</dt><dd>{{ session.user?.name }}</dd></div>
      <div><dt>身份</dt><dd>{{ session.user?.town_preview ? '教师体验学生' : '学生' }}</dd></div>
      <div><dt>学号</dt><dd>{{ session.user?.student_id }}</dd></div>
      <div><dt>当前班级</dt><dd>{{ classroom?.name ?? '尚未选择班级' }}</dd></div>
    </dl>
    <section class="developer-reset" aria-labelledby="developer-reset-title">
      <h4 id="developer-reset-title" class="game-card-title"><GameIcon name="refresh" />重置学生关卡进度</h4>
      <p class="developer-help">全部重置会清空本班的关卡和松荫集进度，并重新开启本账号在所有班级共用的新手引导。按章节重置只清除勾选章节的进度。</p>

      <div class="developer-scope-toggle" role="radiogroup" aria-label="重置范围">
        <label class="developer-radio">
          <input v-model="scope" type="radio" value="all" :disabled="action.busy" />
          <span>全部重置（清空本班全部关卡进度、松荫集进度并重置新手引导）</span>
        </label>
        <label class="developer-radio">
          <input v-model="scope" type="radio" value="chapters" :disabled="action.busy || !chapters.length" />
          <span>按章节重置（仅清除勾选章节的进度）</span>
        </label>
      </div>

      <div v-if="scope === 'chapters' && chapters.length" class="developer-chapter-checklist">
        <div class="developer-checklist-actions">
          <button type="button" class="town-secondary" :disabled="action.busy || confirming" @click="selectAllChapters">全选</button>
          <button type="button" class="town-secondary" :disabled="action.busy || confirming" @click="selectedChapterIds = []">清空</button>
          <span class="developer-help">已选 {{ selectedChapterIds.length }} / {{ chapters.length }} 章</span>
        </div>
        <div class="developer-checklist-items">
          <label v-for="(chapter, idx) in chapters" :key="chapter.id" class="developer-check-item">
            <input
              v-model="selectedChapterIds"
              type="checkbox"
              :value="chapter.id"
              :disabled="action.busy || confirming"
            />
            <span>第 {{ chapter.order_index ?? idx + 1 }} 章 · {{ chapter.title }}</span>
          </label>
        </div>
      </div>

      <p v-if="!classroom" class="developer-help">请先选择已加入的班级。</p>
      <section v-if="confirming" class="developer-confirm" aria-labelledby="developer-reset-confirm-title">
        <h4 id="developer-reset-confirm-title">确认重置“{{ session.user?.name }}”的进度？</h4>
        <p v-if="scope === 'all'">将清除「{{ classroom?.name }}」的全部关卡进度、成绩和松荫集进度。本学生账号的引导记录也会清空，进入任一班级时都会重新提示。键位与版本已读记录保留。此操作无法撤销。</p>
        <p v-else>作用班级：{{ classroom?.name }}。将仅清除已选 {{ selectedChapterIds.length }} 个章节的学习与测验记录，此操作无法撤销。</p>
        <div class="developer-actions">
          <button type="button" class="town-primary" :disabled="action.busy" @click="restart">
            {{ action.busy ? '正在重置…' : '确认重置进度' }}
          </button>
          <button type="button" class="town-secondary" :disabled="action.busy" @click="cancel">取消</button>
        </div>
      </section>
      <button
        v-else
        type="button"
        class="town-secondary"
        :disabled="action.busy || !classroom || (scope === 'chapters' && !selectedChapterIds.length)"
        @click="requestConfirmation"
      >
        <GameIcon name="refresh" />{{ scope === 'all' ? '重置全部关卡进度' : `重置已选 ${selectedChapterIds.length} 个章节` }}
      </button>
      <ToolFeedback :error="action.error" :message="action.message" />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import ToolFeedback from "./ToolFeedback.vue";
import { useDeveloperTools, useToolAction } from "./useDeveloperTools";

const { session, classroom, overview, activeTab, load } = useDeveloperTools();
const action = reactive(useToolAction());
const confirming = ref(false);
const scope = ref<"all" | "chapters">("all");
const selectedChapterIds = ref<number[]>([]);
const chapters = computed(() => overview.value?.chapters ?? []);

watch(activeTab, () => { confirming.value = false; });
watch(selectedChapterIds, () => { confirming.value = false; }, { deep: true });
watch(scope, () => { confirming.value = false; action.clear(); });

function selectAllChapters() {
  selectedChapterIds.value = chapters.value.map((ch) => ch.id);
}

function cancel() {
  confirming.value = false;
  action.clear();
}

function requestConfirmation() {
  action.clear();
  confirming.value = true;
}

function restart() {
  if (!confirming.value || (scope.value === "chapters" && !selectedChapterIds.value.length)) return;
  return action.run("reset", async ({ client, current }) => {
    const completed = scope.value === "chapters"
      ? await session.applyWorldMutation(client.resetChaptersMutation(selectedChapterIds.value))
      : await session.restartCurrentClassroom();
    if (!current()) return;
    if (!completed) throw new Error("学生进度重置未完成，请重试。");
    confirming.value = false;
    await load();
    if (current()) {
      action.message = scope.value === "chapters"
        ? `已重置所选 ${selectedChapterIds.value.length} 个章节的进度。`
        : "当前学生在本班的全部学习进度已重置。";
    }
  });
}
</script>
