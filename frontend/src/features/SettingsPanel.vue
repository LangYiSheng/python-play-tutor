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
            @click="selected = category.id"
            @keydown="moveTab($event, category.id)"
          >
            <GameIcon :name="category.icon" />
            <span>{{ category.label }}</span>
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
        <section v-else class="settings-about" aria-label="关于青松学镇">
          <div class="about-hero">
            <div class="about-emblem" aria-hidden="true">
              <svg viewBox="0 0 48 48" fill="none">
                <rect width="48" height="48" rx="12" fill="#284b43" />
                <path d="M24 9 L14 23 H20 L12 34 H36 L28 23 H34 Z" fill="#689a7e" />
                <path d="M24 12 L17 22 H21.5 L15.5 32 H32.5 L26.5 22 H31 Z" fill="#9bc09f" opacity="0.55" />
                <rect x="22" y="34" width="4" height="6" rx="1" fill="#e6be76" />
                <circle cx="35.5" cy="12.5" r="2.6" fill="#e6be76" />
              </svg>
            </div>
            <div class="about-brand-copy">
              <div class="about-brand-row">
                <strong>游戏化Python教学智能体</strong>
                <span class="about-town-badge">青松学镇</span>
              </div>
              <p>面向高校 Python 初学者的游戏化学习世界，整合课件阅读、互动练习、代码实战与角色答疑。</p>
            </div>
          </div>
          <LicenseContent />
        </section>
      </main>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import GameIcon from "../shared/GameIcon.vue";
import LicenseContent from "./LicenseContent.vue";
import AccountSettingsTab from "./settings/AccountSettingsTab.vue";
import AppearanceSettingsTab from "./settings/AppearanceSettingsTab.vue";
import LearningAudioSettingsTab from "./settings/LearningAudioSettingsTab.vue";
import ControlsSettingsTab from "./settings/ControlsSettingsTab.vue";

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
    lead: "调整练习自动翻题、讲解字幕与小镇环境音乐。",
  },
  {
    id: "controls",
    label: "操作方式",
    icon: "compass",
    lead: "切换移动步速并查看键鼠操作图示。",
  },
  {
    id: "about",
    label: "关于",
    icon: "leaf",
    lead: "查看青松学镇项目说明、素材许可与课程来源。",
  },
] as const;

type Category = (typeof categories)[number]["id"];

const selected = ref<Category>("account");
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

.about-emblem svg {
  display: block;
  width: 100%;
  height: 100%;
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
