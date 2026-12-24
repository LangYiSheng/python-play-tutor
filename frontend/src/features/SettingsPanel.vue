<template>
  <section class="town-workspace settings-workspace">
    <div class="town-book">
      <aside class="town-sidebar">
        <nav
          class="town-directory settings-directory"
          role="tablist"
          aria-label="设置分类"
          aria-orientation="vertical"
        >
          <button
            v-for="category in categories"
            :id="`settings-tab-${category.id}`"
            :key="category.id"
            type="button"
            class="town-directory-item"
            :class="{ 'is-current': selected === category.id }"
            role="tab"
            :aria-selected="selected === category.id"
            aria-controls="settings-category-panel"
            :tabindex="selected === category.id ? 0 : -1"
            :title="
              category.id === 'updates' && hasUnreadRelease
                ? '版本与更新（有新的版本记录）'
                : undefined
            "
            @click="selected = category.id"
            @keydown="moveTab($event, category.id)"
          >
            <GameIcon :name="category.icon" />
            <span class="settings-tab-label">{{ category.label }}</span>
            <em
              v-if="category.id === 'updates' && hasUnreadRelease"
              class="settings-tab-new-pill"
              aria-hidden="true"
            >
              新
            </em>
            <GameIcon name="chevron" />
          </button>
        </nav>
      </aside>

      <main
        id="settings-category-panel"
        class="town-content settings-content"
        role="tabpanel"
        :aria-labelledby="`settings-tab-${selected}`"
      >
        <header class="settings-category-heading">
          <h3 class="game-card-title">
            <GameIcon :name="currentCategory.icon" />
            <span>{{ currentCategory.label }}</span>
          </h3>
          <p class="settings-category-lead">{{ currentCategory.lead }}</p>
        </header>

        <AccountSettingsTab v-if="selected === 'account'" />
        <AppearanceSettingsTab v-else-if="selected === 'interface'" />
        <LearningAudioSettingsTab v-else-if="selected === 'learning'" />
        <ControlsSettingsTab v-else-if="selected === 'controls'" />
        <section v-else-if="selected === 'updates'" class="settings-updates" aria-label="版本与更新">
          <LicenseContent releases-only :unread-seq="highlightedUnreadSeq" />
        </section>
        <section v-else class="settings-about" aria-label="关于青松学镇">
          <div class="about-hero">
            <div class="about-emblem" aria-hidden="true">
              <img :src="brandIconUrl" alt="" width="48" height="48" />
            </div>
            <div class="about-brand-copy">
              <div class="about-brand-row">
                <strong>游戏化Python教学智能体</strong>
                <span class="about-town-badge">青松学镇</span>
              </div>
              <p>面向高校 Python 初学者的游戏化学习世界，整合课件阅读、互动练习、代码实战与角色答疑。</p>
            </div>
          </div>
          <LicenseContent :show-releases="false" :course-info="courseInfoLine" />
        </section>
      </main>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import GameIcon from "../shared/GameIcon.vue";
import { getUnreadReleaseState, LATEST_RELEASE_SEQ } from "../shared/releases";
import { useSession } from "../shared/session";
import { useStudentPreferences } from "../shared/studentPreferences";
import type { SettingsTab } from "../shared/types";
import LicenseContent from "./LicenseContent.vue";
import AccountSettingsTab from "./settings/AccountSettingsTab.vue";
import AppearanceSettingsTab from "./settings/AppearanceSettingsTab.vue";
import LearningAudioSettingsTab from "./settings/LearningAudioSettingsTab.vue";
import ControlsSettingsTab from "./settings/ControlsSettingsTab.vue";

const brandIconUrl = `${import.meta.env.BASE_URL}favicon.svg`;

const categories = [
  {
    id: "account",
    label: "账户",
    icon: "people",
    lead: "管理个人登录信息、密码安全与账号状态。",
  },
  {
    id: "interface",
    label: "画面与氛围",
    icon: "sparkles",
    lead: "自定义小镇时辰、天气氛围、字号比例与动效。",
  },
  {
    id: "learning",
    label: "学习与声音",
    icon: "book",
    lead: "调整练习自动翻题、课件讲义、讲解字幕与小镇环境音乐。",
  },
  {
    id: "controls",
    label: "操作方式",
    icon: "compass",
    lead: "自定义按键、切换步速与管理新手引导。",
  },
  {
    id: "updates",
    label: "版本与更新",
    icon: "clock",
    lead: "查看当前版本号与小镇更新记录。",
  },
  {
    id: "about",
    label: "关于",
    icon: "leaf",
    lead: "查看青松学镇课程信息、美术与音频署名及开源组件。",
  },
] as const;

type Category = SettingsTab;

const session = useSession();
const studentPrefs = useStudentPreferences();

const courseInfoLine = computed(() => {
  if (session.classroomId == null) return "";
  const classroom = session.classes.find((item) => item.id === session.classroomId) ?? null;
  const courseName = classroom?.course_name?.trim();
  if (!classroom || !courseName) return "";
  const teacherSuffix = classroom.teacher_name?.trim()
    ? ` · ${classroom.teacher_name.trim()}`
    : "";
  return `当前课程：${courseName}（${classroom.name}${teacherSuffix}）`;
});

function initialTab(): Category {
  const ws = session.workspace;
  if (ws?.kind === "settings" && ws.tab) return ws.tab;
  return "account";
}

const selected = ref<Category>(initialTab());
const highlightedUnreadSeq = ref<number | undefined>(undefined);

const unreadState = computed(() =>
  getUnreadReleaseState(studentPrefs.lastSeenReleaseSeq),
);
const hasUnreadRelease = computed(() => {
  if (studentPrefs.userId !== null && !studentPrefs.loaded) return false;
  return unreadState.value.hasUnreadBadge;
});

function acknowledgeUpdatesTab() {
  highlightedUnreadSeq.value = studentPrefs.lastSeenReleaseSeq;
  if (getUnreadReleaseState(studentPrefs.lastSeenReleaseSeq).unreadCount > 0) {
    void studentPrefs.markReleaseSeen(LATEST_RELEASE_SEQ);
  }
}

watch(
  () => (session.workspace?.kind === "settings" ? session.workspace.tab : undefined),
  (tab) => {
    if (tab && tab !== selected.value) {
      selected.value = tab;
    }
  },
);

watch(
  selected,
  (tab) => {
    if (tab === "updates") {
      acknowledgeUpdatesTab();
    }
  },
  { immediate: true },
);

const currentCategory = computed(
  () => categories.find((category) => category.id === selected.value)!,
);

async function moveTab(event: KeyboardEvent, id: Category) {
  const index = categories.findIndex((category) => category.id === id);
  const offset =
    event.key === "ArrowDown" || event.key === "ArrowRight"
      ? 1
      : event.key === "ArrowUp" || event.key === "ArrowLeft"
        ? -1
        : 0;
  if (!offset && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const category =
    categories[
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? categories.length - 1
          : (index + offset + categories.length) % categories.length
    ];
  if (!category) return;
  selected.value = category.id;
  await nextTick();
  document.getElementById(`settings-tab-${selected.value}`)?.focus();
}
</script>

<style scoped>
.settings-workspace {
  overflow: hidden;
}

.settings-directory .town-directory-item > svg:last-child {
  width: 16px;
  height: 16px;
  margin-left: auto;
  opacity: 0.65;
}

.settings-tab-label {
  flex: 1;
  min-width: 0;
}

.settings-tab-new-pill {
  font-style: normal;
  flex: 0 0 auto;
  width: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 6px;
  border: 1px solid #d7b162;
  border-radius: 999px;
  background: #f8e9c4;
  color: #70490f;
  font-size: 0.72rem;
  font-weight: 700;
  line-height: 1.4;
}

.settings-updates {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.settings-content {
  padding: 20px;
  color: var(--game-ink);
}

.settings-category-heading {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0 0 18px;
  padding-bottom: 12px;
  border-bottom: 1px solid #dfd2b9;
}

.settings-category-heading h3 {
  color: var(--game-forest);
  font-size: 1.02rem;
  margin: 0;
}

.settings-category-lead {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.5;
}

.settings-about {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.about-hero {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px 20px;
  border: 1px solid #c7d4b9;
  border-radius: var(--game-radius);
  background: linear-gradient(135deg, #e7efe0 0%, #f3f5ea 58%, #fbf5e9 100%);
}

.about-emblem {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  line-height: 0;
}

.about-emblem img {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}

.about-brand-copy {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.about-brand-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.about-brand-row strong {
  color: var(--game-forest);
  font-family: var(--font-heading);
  font-size: 1.1rem;
  line-height: 1.35;
}

.about-town-badge {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--game-forest);
  color: #fff6e2;
  font-size: var(--game-caption-size);
  font-weight: 600;
  white-space: nowrap;
}

.about-brand-copy p {
  margin: 0;
  color: #5c5342;
  font-size: var(--game-label-size);
  line-height: 1.55;
}

@media (max-width: 700px) {
  .settings-content {
    padding: 14px;
  }
  .settings-category-heading {
    margin-bottom: 14px;
  }
  .about-hero {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
