<template>
  <section class="town-workspace library-workspace">
    <div class="chapter-book" :class="{ 'chapter-book--single': scope === 'chapter' }">
      <aside v-if="scope !== 'chapter'" class="chapter-index-panel library-sidebar">
        <GamePanelHeader icon="book" title="章节目录" />
        <div class="chapter-index-body">
          <nav class="town-directory" aria-label="资料章节">
            <button class="town-directory-item chapter-nav-card" :class="{ 'is-current': chapter === 'all' }" :aria-pressed="chapter === 'all'" @click="selectChapter('all')">
              <span class="chapter-nav-head">
                <GameIcon name="grid"/>
                <span class="chapter-nav-title">全部章节</span>
                <small class="chapter-nav-count">{{ totalAccessibleMaterialCount }} 份</small>
              </span>
            </button>
            <button v-for="item in chapters" :key="item.id" class="town-directory-item chapter-nav-card" :class="{ 'is-current': chapter === item.id }" :aria-pressed="chapter === item.id" @click="selectChapter(item.id)">
              <span class="chapter-nav-head">
                <ChapterNumber v-if="item.number != null" :number="item.number"/><GameIcon v-else name="book"/>
                <span class="chapter-nav-title">{{ item.title }}</span>
                <small class="chapter-nav-count">{{ item.materials.length }} 份</small>
              </span>
              <span v-if="item.progress" class="chapter-nav-meta">
                <span class="chapter-nav-progress-text" :class="{ 'is-complete': item.progress.completed }">
                  <span>{{ item.readingProgress }}</span>
                </span>
                <progress class="support-progress-bar" :value="item.progress.value" :max="item.progress.max" :aria-label="item.progress.label" />
              </span>
            </button>
          </nav>
        </div>
      </aside>
      <section class="chapter-main-panel">
        <GamePanelHeader icon="book" :title="activeChapterTitle">
          <template #actions>
            <span class="library-result-count chapter-panel-count" role="status" aria-live="polite">{{ filteredCount }} 份资料</span>
          </template>
        </GamePanelHeader>
        <main ref="content" class="chapter-main-body town-content library-content" :aria-busy="loading">
          <div
            class="town-toolbar library-toolbar"
            :data-tutorial-target="props.scope === 'all' ? 'library-overview-bar' : undefined"
          >
            <div class="library-search">
              <GameIcon name="search" class="library-search-icon" />
              <input v-model="query" type="search" aria-label="搜索资料" placeholder="搜索资料名称或章节" autocomplete="off" @input="resetScroll"/>
            </div>
          </div>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <p v-else-if="loading" class="town-empty" role="status">正在加载资料…</p>
          <template v-else>
            <section
              v-for="group in filteredChapters"
              :key="group.id"
              class="library-chapter-block"
            >
              <ChapterCardGroup
                :single="scope === 'chapter'"
                :number="group.number"
                :title="group.title"
                :heading-id="`library-chapter-${group.id}`"
                :summary="group.readingProgress"
                :progress="group.progress"
              >
                <template v-if="group.courseware.length">
                  <ChapterContentCard
                    v-for="material in group.courseware"
                    :key="material.id"
                    :data-tutorial-target="isFirstMaterialCard(group.id, material.id) ? 'library-first-material' : undefined"
                    :title="material.title"
                    icon="book"
                    :badge="coursewareBadge(group.tasks.get(material.id), material)"
                    :badge-tone="isCoursewareMainline(group.tasks.get(material.id), material) ? 'mainline' : 'side'"
                    :completed="isCoursewareMaxStars(group.tasks.get(material.id))"
                    :stars="group.tasks.has(material.id) ? taskStars(group.tasks.get(material.id)!) : undefined"
                    :max-stars="group.tasks.get(material.id)?.max_stars ?? 3"
                    :progress="cardProgress(material, group.tasks.get(material.id))"
                    :disabled="material.status !== 'ready'"
                    :action="materialActionLabel(material)"
                    @click="open(material, group.id)"
                  >
                    {{ kindLabels[material.kind] ?? '课程课件' }}<template v-if="group.tasks.has(material.id)"> · {{ taskProgress(group.tasks.get(material.id)!) }}</template>
                  </ChapterContentCard>
                </template>
                <p v-else class="library-no-courseware">本章暂无课件任务。</p>
              </ChapterCardGroup>

              <details
                v-if="group.references.length"
                class="library-reference-details"
                :open="Boolean(query.trim())"
              >
                <summary class="library-reference-summary">
                  <GameIcon name="folder" class="library-reference-icon" />
                  <span class="library-reference-title">参考资料</span>
                  <span class="library-reference-meta">视频 / 文本 · {{ group.references.length }} 份 · 不计星</span>
                  <GameIcon name="chevronDown" class="library-reference-chevron" />
                </summary>
                <div class="library-reference-grid">
                  <ChapterContentCard
                    v-for="material in group.references"
                    :key="material.id"
                    :data-tutorial-target="isFirstMaterialCard(group.id, material.id) ? 'library-first-material' : undefined"
                    :title="material.title"
                    :icon="material.kind === 'video' ? 'video' : 'book'"
                    badge="参考资料"
                    badge-tone="reference"
                    :disabled="material.status !== 'ready'"
                    :action="materialActionLabel(material, true)"
                    @click="open(material, group.id)"
                  >
                    {{ kindLabels[material.kind] ?? '参考资料' }}<template v-if="duration(material)"> · {{ duration(material) }}</template> · 不计星
                  </ChapterContentCard>
                </div>
              </details>
            </section>
            <div v-if="!filteredCount" class="town-empty library-empty"><GameIcon name="book"/><p>{{ query ? '没有找到匹配的资料' : scope === 'chapter' ? '本章暂无学习资料' : '当前班级还没有开放资料' }}</p><button v-if="query" class="town-secondary" @click="clearFilters">清除筛选</button></div>
          </template>
        </main>
      </section>
    </div>
    <TutorialSpotlight
      module-id="library_overview"
      target='[data-tutorial-target="library-overview-bar"]'
      placement="bottom"
      action-label="知道了"
      :active="Boolean(props.scope === 'all' && !loading && !error)"
    />
    <TutorialSpotlight
      module-id="library_pick"
      target='[data-tutorial-target="library-first-material"]'
      placement="bottom"
      action-label="知道了"
      :complete-on-target-click="true"
      :active="Boolean(!loading && !error && firstMaterialTarget)"
    />
  </section>
</template>
<script setup lang="ts">
import ChapterNumber from "../shared/ChapterNumber.vue";
import ChapterCardGroup, { type ChapterGroupProgress } from "./ChapterCardGroup.vue";
import ChapterContentCard, { type CardProgress } from "./ChapterContentCard.vue";
import GamePanelHeader from "../shared/GamePanelHeader.vue";
import {
  isMainlineTask,
  taskProgress,
  taskStars,
  type ChapterTask,
} from "../shared/chapterTasks";
import GameIcon from "../shared/GameIcon.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { api, isAbortError, withGetSignal } from "../shared/api";
import { assertNever } from "../shared/assertNever";
import { useSession } from "../shared/session";
import { useTutorialGuide } from "../shared/tutorialGuide";
import type { Material, MaterialKind } from "../shared/types";
import TutorialSpotlight from "./tutorial/TutorialSpotlight.vue";

type ChapterSelection = "all" | number;
interface SavedView { query?: string; chapter?: ChapterSelection; scroll?: number; }
const props = defineProps<{ scope?: "all" | "chapter"; chapterId?: number }>();
const session = useSession(), tutorialGuide = useTutorialGuide(), content = ref<HTMLElement>(), materials = ref<Material[]>([]), error = ref(""), loading = ref(true);
const query = ref(""), chapter = ref<ChapterSelection>("all");
const kindLabels: Record<MaterialKind, string> = { text: "参考文本", pdf: "PDF 课件", presentation: "演示课件", video: "参考视频" };
let ownerKey = "", generation = 0, disposed = false, scrollPosition = 0, loadController: AbortController | undefined;

function materialActionLabel(material: Material, isReference = false): string {
  switch (material.status) {
    case "ready":
      return isReference && material.kind === "video" ? "观看" : "阅读";
    case "failed":
      return "处理失败";
    case "missing":
      return "资料不可用";
    case "queued":
    case "processing":
      return "处理中";
    default:
      return assertNever(material.status);
  }
}

function isReferenceMaterial(material: Material, task?: ChapterTask): boolean {
  if (material.kind === "video" || material.kind === "text") return true;
  if (material.task_role === "reference") return true;
  return !task && material.kind !== "pdf" && material.kind !== "presentation";
}

function isCoursewareMainline(task: ChapterTask | undefined, material: Material): boolean {
  if (task) return isMainlineTask(task);
  return material.task_role !== "optional";
}

function coursewareBadge(task: ChapterTask | undefined, material: Material): string {
  return isCoursewareMainline(task, material) ? "主线课件" : "支线课件";
}

function isCoursewareMaxStars(task: ChapterTask | undefined): boolean {
  if (!task) return false;
  return taskStars(task) >= (task.max_stars ?? 3);
}

const chapters = computed(() => {
  const canShowChapter = (id: number) =>
    (props.scope !== "chapter" || id === props.chapterId) && session.isChapterUnlocked(id);
  const groups = new Map<number, Material[]>(
    (session.taskChapters ?? [])
      .filter((c) => canShowChapter(c.id))
      .map((c) => [c.id, []]),
  );
  for (const material of materials.value) {
    const ids = material.chapter_ids?.length ? material.chapter_ids : [material.chapter_id ?? 0];
    for (const id of ids) {
      if (!canShowChapter(id)) continue;
      const list = groups.get(id) ?? [];
      list.push(material);
      groups.set(id, list);
    }
  }
  return [...groups].map(([id, items]) => {
    const details = session.taskChapters.find(c => c.id === id) ?? session.world?.chapters.find(item => item.id === id);
    const entries = session.taskChapters.find(c => c.id === id)?.tasks.filter(t => t.kind === "reading") ?? [];
    const tasks = new Map(entries.map(task => [task.material_id, task]));
    const earned = entries.reduce((sum, task) => sum + taskStars(task), 0);
    const maxStars = entries.reduce((sum, task) => sum + (task.max_stars ?? 3), 0);
    const title = details?.title ?? "其他资料";
    const readingProgress = !entries.length
      ? "无计星课件"
      : `课件星数 ${earned} / ${maxStars} ★`;
    let progress: ChapterGroupProgress | undefined;
    if (entries.length > 0 && maxStars > 0) {
      progress = {
        value: earned,
        max: maxStars,
        label: `${title}课件星数`,
        completed: earned >= maxStars,
      };
    }
    const sorted = [...items].sort((a, b) => {
      const ai = entries.findIndex(t => t.material_id === a.id);
      const bi = entries.findIndex(t => t.material_id === b.id);
      return (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) - (bi === -1 ? Number.MAX_SAFE_INTEGER : bi);
    });
    const courseware = sorted.filter(m => !isReferenceMaterial(m, tasks.get(m.id)));
    const references = sorted.filter(m => isReferenceMaterial(m, tasks.get(m.id)));
    return {
      id,
      number: details?.order_index,
      title,
      order: details?.order_index ?? Number.MAX_SAFE_INTEGER,
      tasks,
      readingProgress,
      progress,
      materials: sorted,
      courseware,
      references,
    };
  }).sort((a, b) => a.order - b.order || a.id - b.id);
});
const totalAccessibleMaterialCount = computed(
  () => new Set(chapters.value.flatMap((group) => group.materials.map((material) => material.id))).size,
);
const activeChapterTitle = computed(() => props.scope === "chapter" ? "本章资料清单" : chapter.value === "all" ? "全部资料" : chapters.value.find(item => item.id === chapter.value)?.title ?? "课程资料");
function cardProgress(material: Material, task?: ChapterTask): CardProgress | undefined {
  if (!task || task.total <= 0) return undefined;
  return {
    value: taskStars(task) >= (task.max_stars ?? 3) ? task.total : Math.min(task.total, Math.max(0, task.current)),
    max: task.total,
    label: `${material.title}阅读进度`,
  };
}
const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, "");
const filteredChapters = computed(() =>
  chapters.value
    .filter(group => chapter.value === "all" || group.id === chapter.value)
    .map(group => {
      const match = (material: Material) =>
        normalize(`${material.title} ${group.title} ${kindLabels[material.kind] ?? ""}`).includes(normalize(query.value));
      const courseware = group.courseware.filter(match);
      const references = group.references.filter(match);
      return {
        ...group,
        courseware,
        references,
        materials: [...courseware, ...references],
      };
    })
    .filter(group => group.materials.length),
);
const filteredCount = computed(() => new Set(filteredChapters.value.flatMap(group => group.materials.map(material => material.id))).size);
const firstMaterialTarget = computed<{ chapterId: number; materialId: number } | null>(() => {
  for (const group of filteredChapters.value) {
    const candidate =
      group.courseware.find((m) => m.status === "ready") ?? group.courseware[0];
    if (candidate) {
      return { chapterId: group.id, materialId: candidate.id };
    }
  }
  if (query.value.trim()) {
    for (const group of filteredChapters.value) {
      const candidate =
        group.references.find((m) => m.status === "ready") ?? group.references[0];
      if (candidate) {
        return { chapterId: group.id, materialId: candidate.id };
      }
    }
  }
  return null;
});
function isFirstMaterialCard(chapterId: number, materialId: number): boolean {
  return (
    firstMaterialTarget.value?.chapterId === chapterId &&
    firstMaterialTarget.value?.materialId === materialId
  );
}
function duration(material: Material) {
  const seconds = material.duration_seconds;
  if (material.kind !== "video" || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}
function saveView() {
  if (!ownerKey) return;
  try {
    const scroll = loading.value ? scrollPosition : content.value?.scrollTop ?? scrollPosition;
    scrollPosition = scroll;
    sessionStorage.setItem(`library-view:${ownerKey}`, JSON.stringify({ query: query.value, chapter: chapter.value, scroll }));
    sessionStorage.setItem(`library-scroll:${ownerKey}`, String(scroll));
  } catch { /* Browsing also works when optional device storage is unavailable. */ }
}
function resetScroll() { scrollPosition = 0; if (content.value) content.value.scrollTop = 0; }
function selectChapter(id: ChapterSelection) { chapter.value = id; resetScroll(); }
function clearFilters() { query.value = ""; chapter.value = "all"; resetScroll(); }
function open(material: Material, chapterId: number) {
  if (tutorialGuide.activeModuleId === "library_pick") {
    tutorialGuide.completeModule("library_pick");
  }
  saveView();
  session.navigate({ kind: "material", material_id: material.id, chapter_id: chapterId });
}
watch([query, chapter], saveView, { flush: "post" });
watch(chapters, (list) => {
  if (!loading.value && chapter.value !== "all" && !list.some((item) => item.id === chapter.value)) {
    selectChapter("all");
  }
});
watch([() => session.user?.id, () => session.classroomId, () => props.scope, () => props.chapterId,
  () => session.unlockedChapterIds.join(",")], async ([userId, classroomId]) => {
  saveView();
  loadController?.abort();
  loadController = undefined;
  const current = ++generation;
  ownerKey = userId !== undefined && classroomId !== null ? `${userId}:${classroomId}${props.scope === "chapter" ? `:chapter:${props.chapterId}` : ""}` : "";
  materials.value = [];
  error.value = "";
  loading.value = true;
  let saved: SavedView = {};
  try {
    const parsed = JSON.parse(sessionStorage.getItem(`library-view:${ownerKey}`) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
  } catch { /* Ignore invalid optional preferences. */ }
  query.value = typeof saved.query === "string" ? saved.query : "";
  chapter.value = saved.chapter === "all" || typeof saved.chapter === "number" ? saved.chapter : "all";
  const restoredScroll = Number(saved.scroll ?? sessionStorage.getItem(`library-scroll:${ownerKey}`) ?? 0);
  scrollPosition = Number.isFinite(restoredScroll) ? Math.max(0, restoredScroll) : 0;
  if (!ownerKey) { loading.value = false; return; }
  const controller = new AbortController();
  loadController = controller;
  try {
    const result = await withGetSignal(controller.signal, () =>
      api.get<Material[]>(`/library?classroom_id=${classroomId}`),
    );
    if (disposed || current !== generation || controller.signal.aborted || session.user?.id !== userId || session.classroomId !== classroomId) return;
    materials.value = result;
    if (chapter.value !== "all" && !chapters.value.some(item => item.id === chapter.value)) chapter.value = "all";
  } catch (reason) {
    if (!disposed && current === generation && !controller.signal.aborted && !isAbortError(reason)) {
      error.value = reason instanceof Error ? reason.message : "资料加载失败";
    }
  } finally {
    if (!disposed && current === generation) {
      loading.value = false;
      await nextTick();
      if (!disposed && current === generation && content.value) content.value.scrollTop = scrollPosition;
    }
  }
}, { immediate: true });
onBeforeUnmount(() => { saveView(); disposed = true; generation++; loadController?.abort(); loadController = undefined; });
</script>
<style scoped>
.library-content { border: 0; border-radius: 0; }
.library-toolbar { align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
.library-search { position: relative; flex: 1; min-width: min(240px, 100%); max-width: 28rem; }
.chapter-book--single .library-search { max-width: 26rem; }
.library-search-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); width: 16px; height: 16px; color: var(--game-muted); pointer-events: none; }
.library-search > input { width: 100%; --game-field-padding-start: 34px; padding-left: 34px; background-color: var(--game-paper-raised); }
.library-chapter-block { margin-bottom: 24px; }
.library-chapter-block:last-child { margin-bottom: 0; }
.library-chapter-block > :deep(.library-chapter) { margin-bottom: 10px; }
.library-no-courseware { grid-column: 1 / -1; margin: 0; padding: 10px 12px; border: 1px dashed #d8c8ab; border-radius: var(--game-control-radius); background: #f7f1e3; color: var(--game-muted); font-size: var(--game-caption-size); }
.library-reference-details { border: 1px solid #dfd3ba; border-radius: var(--game-control-radius); background: #f6f0e2; }
.library-reference-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 9px 12px; cursor: pointer; list-style: none; user-select: none; color: var(--game-ink); font-size: var(--game-label-size); font-weight: 600; }
.library-reference-summary::-webkit-details-marker { display: none; }
.library-reference-icon { width: 16px; height: 16px; color: #8c7450; flex-shrink: 0; }
.library-reference-meta { color: var(--game-muted); font-size: var(--game-caption-size); font-weight: 400; }
.library-reference-chevron { margin-left: auto; width: 16px; height: 16px; color: var(--game-muted); transition: transform 0.16s ease; }
.library-reference-details[open] .library-reference-chevron { transform: rotate(180deg); }
.library-reference-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr)); gap: 12px; padding: 10px 12px 12px; border-top: 1px solid #e4d8c0; }
.library-empty { display: flex; flex-direction: column; align-items: center; padding: 36px 16px; border: 1px dashed #d8c8ab; border-radius: var(--game-control-radius); background: #f7f1e3; }
.library-empty > svg { width: 28px; height: 28px; margin-bottom: 0; color: #9e8b68; }
.library-empty p { margin: 12px 0 16px; line-height: 1.5; }
.library-empty p:last-child { margin-bottom: 0; }
@media (max-width: 700px) {
  .library-search, .chapter-book--single .library-search { max-width: none; flex-basis: 100%; }
  .library-reference-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) { .library-reference-chevron { transition: none; } }
</style>
