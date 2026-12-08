<template>
  <div class="license-content">
    <section v-if="showReleases || releasesOnly" class="license-block" aria-label="版本与更新记录">
      <div class="license-block-head">
        <component :is="headingTag" class="license-heading">
          {{ releasesOnly ? "当前版本与更新记录" : "版本与更新记录" }}
        </component>
        <div class="version-banner">
          <span class="version-pill">
            v{{ APP_VERSION }}<template v-if="LATEST_RELEASE"> · <time class="version-date-inline" :datetime="LATEST_RELEASE.date">{{ LATEST_RELEASE.date }}</time></template>
          </span>
        </div>
      </div>

      <template v-if="releaseGroups.length">
        <component
          :is="group.collapsible ? 'details' : 'div'"
          v-for="group in releaseGroups"
          :key="group.key"
          :class="group.collapsible ? 'release-older' : 'release-recent'"
        >
          <summary v-if="group.collapsible" class="release-older-summary">
            <GameIcon name="chevronDown" class="details-chevron" />
            <span>查看更早记录（{{ group.items.length }} 条）</span>
          </summary>

          <ol class="release-timeline">
            <li
              v-for="entry in group.items"
              :key="entry.seq"
              class="release-entry"
              :class="{ 'is-unread': isUnread(entry) }"
            >
              <div class="release-entry-head">
                <span class="release-entry-version">v{{ entry.version }}</span>
                <time class="release-entry-date" :datetime="entry.date">{{ entry.date }}</time>
                <span v-if="isUnread(entry)" class="release-unread-badge">新</span>
              </div>
              <strong class="release-entry-title">{{ entry.title }}</strong>
              <p v-if="entry.summary" class="release-entry-summary">{{ entry.summary }}</p>
              <ul v-if="entry.items.length" class="release-entry-items">
                <li v-for="(item, idx) in entry.items" :key="idx">{{ item }}</li>
              </ul>
            </li>
          </ol>
        </component>
      </template>
    </section>

    <template v-if="!releasesOnly">
      <section class="license-block" aria-label="课程信息">
        <component :is="headingTag" class="license-heading">课程信息</component>
        <template v-if="courseInfoLine">
          <p class="course-current">{{ courseInfoLine }}</p>
          <p>本学期课件、练习与测验均由授课教师在班级中维护。</p>
        </template>
        <p v-else>课程内容、课件与题库均由授课教师在对应班级中导入和维护。</p>
      </section>

      <section class="license-block" aria-label="美术与音频署名">
        <component :is="headingTag" class="license-heading">美术与音频署名</component>
        <ul class="credit-list">
          <li v-for="credit in artCredits" :key="credit.label" class="credit-item">
            <span class="credit-label">{{ credit.label }}</span>
            <span class="credit-detail">{{ credit.detail }}</span>
          </li>
        </ul>
        <p class="credit-manifest-link">
          完整原始素材来源与许可证文本请见
          <a :href="fullAssetLicenseUrl" target="_blank" rel="noopener noreferrer">素材许可清单（LICENSE.md）</a>。
        </p>
      </section>

      <section class="license-block" aria-label="开源组件">
        <details class="license-details">
          <summary class="license-details-summary">
            <component :is="headingTag" class="license-heading is-summary-heading">开源组件</component>
            <span class="license-details-meta">
              <span>{{ openSourceComponents.length }} 项前端依赖</span>
              <GameIcon name="chevronDown" class="details-chevron" />
            </span>
          </summary>
          <ul class="component-list">
            <li v-for="pkg in openSourceComponents" :key="pkg.name" class="component-item">
              <span class="component-name">{{ pkg.name }}</span>
              <span class="component-license">{{ pkg.license }}</span>
            </li>
          </ul>
        </details>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameIcon from "../shared/GameIcon.vue";
import {
  APP_VERSION,
  LATEST_RELEASE,
  RELEASES,
  type ReleaseEntry,
} from "../shared/releases";

const props = withDefaults(
  defineProps<{
    headingTag?: "h2" | "h4";
    showReleases?: boolean;
    releasesOnly?: boolean;
    /** Last seen release sequence number; entries with seq > unreadSeq are highlighted. */
    unreadSeq?: number;
    /** Optional active course summary supplied by the host page. */
    courseInfo?: string;
  }>(),
  {
    headingTag: "h4",
    showReleases: true,
    releasesOnly: false,
    courseInfo: "",
  },
);

const fullAssetLicenseUrl = `${import.meta.env.BASE_URL}assets/pixel/LICENSE.md`;

const releaseGroups = computed(() => {
  const recent = RELEASES.slice(0, 3);
  const older = RELEASES.slice(3);
  const groups: Array<{
    key: string;
    collapsible: boolean;
    items: ReleaseEntry[];
  }> = [];
  if (recent.length) {
    groups.push({ key: "recent", collapsible: false, items: recent });
  }
  if (older.length) {
    groups.push({ key: "older", collapsible: true, items: older });
  }
  return groups;
});

function isUnread(entry: ReleaseEntry) {
  return typeof props.unreadSeq === "number" && entry.seq > props.unreadSeq;
}

const courseInfoLine = computed(() => props.courseInfo.trim());

const artCredits = [
  {
    label: "小镇场景与角色",
    detail: "Super Retro World by Gif（依作者商用授权使用）",
  },
  {
    label: "角色立绘与光效",
    detail: "角色对话立绘、灯光光晕、季节过场粒子与学镇徽标为本项目原创设计或程序生成",
  },
  {
    label: "背景音乐",
    detail:
      "小镇主题曲 Medieval: The Old Tower Inn by RandomMind（CC0 1.0）；随包曲目含 A Warm Fireplace by MouthlessGames（CC0 1.0 / CC-BY 3.0）与 Cozy Puzzle In-Game 1 by MintoDog（CC0 1.0），源自 OpenGameArt",
  },
  {
    label: "交互音效",
    detail: "小镇环境与互动音效由 Web Audio 在本地实时合成",
  },
  {
    label: "字体",
    detail:
      "JetBrains Mono（代码编辑与展示），Ark Pixel Font / Fusion Pixel Font by TakWolf，均遵循 SIL OFL 1.1",
  },
] as const;

const openSourceComponents = [
  { name: "Vue 3（含 Vue Router、Pinia）", license: "MIT" },
  { name: "Phaser 3", license: "MIT" },
  { name: "Monaco Editor", license: "MIT" },
  { name: "Pyodide", license: "MPL-2.0" },
  { name: "markdown-it", license: "MIT" },
  { name: "PDF.js", license: "Apache-2.0" },
  { name: "Lucide Icons", license: "ISC" },
] as const;
</script>

<style scoped>
.license-content {
  display: flex;
  flex-direction: column;
  gap: 18px;
  color: var(--game-ink, #513b28);
  line-height: 1.7;
}

.license-block + .license-block {
  padding-top: 18px;
  border-top: 1px solid #e2d4ba;
}

.license-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-bottom: 12px;
}

.license-heading {
  margin: 0 0 10px;
  color: var(--game-forest, #284b43);
  font-family: inherit;
  font-size: 0.9375rem;
  font-weight: 700;
  line-height: 1.45;
}

.license-block-head .license-heading {
  margin: 0;
}

.license-content p {
  margin: 0.35rem 0;
  color: #665643;
  font-size: var(--game-label-size, 0.875rem);
  line-height: 1.65;
}

.license-content p.course-current {
  color: var(--game-forest, #284b43);
  font-weight: 600;
}

.version-banner {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.version-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border: 1px solid #b5c6a5;
  border-radius: 999px;
  background: #e8efe1;
  color: var(--game-forest, #284b43);
  font-size: var(--game-caption-size, 0.8125rem);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.version-date-inline {
  font-weight: 600;
  color: var(--game-muted, #7c6b55);
  font-variant-numeric: tabular-nums;
}

.release-timeline {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.release-entry {
  position: relative;
  padding: 12px 14px 12px 28px;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-radius, 10px);
  background: var(--game-paper-raised, #fffaf0);
}

.release-entry::before {
  content: "";
  position: absolute;
  left: 12px;
  top: 19px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--game-forest, #284b43);
}

.release-entry.is-unread {
  border-color: #d7b162;
  background: #fff9eb;
}

.release-entry.is-unread::before {
  background: #c78b28;
}

.release-entry-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin-bottom: 4px;
}

.release-entry-version {
  color: var(--game-forest, #284b43);
  font-size: var(--game-caption-size, 0.8125rem);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.release-entry-date {
  color: var(--game-muted, #7c6b55);
  font-size: var(--game-caption-size, 0.8125rem);
  font-variant-numeric: tabular-nums;
}

.release-unread-badge {
  padding: 0 7px;
  border: 1px solid #d7b162;
  border-radius: 999px;
  background: #f8e9c4;
  color: #70490f;
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1.45;
}

.release-entry-title {
  display: block;
  color: var(--game-ink, #513b28);
  font-size: var(--game-body-size, 0.9375rem);
  font-weight: 700;
  line-height: 1.45;
}

.release-entry-summary {
  margin: 4px 0 0;
}

.release-entry-items {
  margin: 8px 0 0;
  padding-left: 18px;
  color: #665643;
  font-size: var(--game-label-size, 0.875rem);
  line-height: 1.65;
}

.release-entry-items li + li {
  margin-top: 3px;
}

.release-older {
  margin-top: 10px;
}

.release-older-summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 4px 10px;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-control-radius, 8px);
  background: var(--game-paper-raised, #fffaf0);
  color: var(--game-forest, #284b43);
  font-size: var(--game-label-size, 0.875rem);
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.release-older-summary::-webkit-details-marker {
  display: none;
}

.release-older[open] .release-older-summary {
  margin-bottom: 10px;
}

.details-chevron {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  transition: transform 0.16s ease;
}

details[open] > summary .details-chevron {
  transform: rotate(180deg);
}

.credit-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-radius, 10px);
  background: var(--game-paper-raised, #fffaf0);
}

.credit-item {
  display: grid;
  grid-template-columns: minmax(7.5rem, auto) minmax(0, 1fr);
  gap: 4px 14px;
  padding: 10px 14px;
  font-size: var(--game-label-size, 0.875rem);
  line-height: 1.6;
}

.credit-item + .credit-item {
  border-top: 1px solid #eadfcd;
}

.credit-label {
  color: var(--game-forest, #284b43);
  font-weight: 600;
}

.credit-detail {
  color: #665643;
  min-width: 0;
  overflow-wrap: anywhere;
}

.credit-manifest-link {
  margin: 8px 2px 0;
  font-size: var(--game-caption-size, 0.8125rem);
}

.credit-manifest-link a {
  color: var(--game-forest, #284b43);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.license-details-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-height: 36px;
  padding: 4px 6px;
  margin: -4px -6px;
  border: 1px solid transparent;
  border-radius: var(--game-control-radius, 8px);
  cursor: pointer;
  list-style: none;
}

.license-details-summary::-webkit-details-marker {
  display: none;
}

.license-details-summary:hover {
  background: #f1ede1;
}

.is-summary-heading {
  display: inline;
  margin: 0;
}

.license-details-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--game-muted, #7c6b55);
  font-size: var(--game-caption-size, 0.8125rem);
  font-weight: 500;
}

.component-list {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  border: 1px solid var(--game-line, #d7c7a9);
  border-radius: var(--game-radius, 10px);
  background: var(--game-paper-raised, #fffaf0);
}

.component-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 8px 14px;
  font-size: var(--game-label-size, 0.875rem);
}

.component-item + .component-item {
  border-top: 1px solid #eadfcd;
}

.component-name {
  color: var(--game-ink, #513b28);
  font-weight: 500;
}

.component-license {
  padding: 1px 8px;
  border: 1px solid #dfd2b9;
  border-radius: 999px;
  background: var(--game-paper, #fbf5e9);
  color: var(--game-forest, #284b43);
  font-size: var(--game-caption-size, 0.8125rem);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 600px) {
  .credit-item {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .details-chevron {
    transition: none;
  }
}
</style>
