<template>
  <main class="credits-page">
    <div class="credits-nav">
      <RouterLink :to="backLink.to" class="credits-back">
        <GameIcon name="arrowLeft" />
        <span>{{ backLink.label }}</span>
      </RouterLink>
    </div>

    <header class="credits-hero">
      <div class="credits-emblem" aria-hidden="true">
        <img :src="brandIconUrl" alt="" width="48" height="48" />
      </div>
      <div class="credits-hero-copy">
        <div class="credits-title-row">
          <h1>关于 游戏化Python教学智能体</h1>
          <span class="credits-town-badge">青松学镇</span>
        </div>
        <p class="credits-lead">
          面向高校 Python 初学者的游戏化学习世界，整合课件阅读、互动练习、代码实战与角色答疑。
        </p>
      </div>
    </header>

    <section class="credits-card" aria-label="版本、课程与署名说明">
      <LicenseContent heading-tag="h2" :course-info="courseInfoLine" />
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance } from "vue";
import { RouterLink } from "vue-router";
import GameIcon from "../shared/GameIcon.vue";
import { api } from "../shared/api";
import { useSession } from "../shared/session";
import LicenseContent from "./LicenseContent.vue";

const brandIconUrl = `${import.meta.env.BASE_URL}favicon.svg`;
const hasPinia = Boolean(getCurrentInstance()?.appContext.config.globalProperties.$pinia);
const session = hasPinia ? useSession() : null;

const courseInfoLine = computed(() => {
  if (!session || session.classroomId == null) return "";
  const classroom = session.classes.find((item) => item.id === session.classroomId) ?? null;
  const courseName = classroom?.course_name?.trim();
  if (!classroom || !courseName) return "";
  const teacherSuffix = classroom.teacher_name?.trim()
    ? ` · ${classroom.teacher_name.trim()}`
    : "";
  return `当前课程：${courseName}（${classroom.name}${teacherSuffix}）`;
});

const backLink = computed(() =>
  session?.user || api.token()
    ? { to: "/world", label: "返回小镇" }
    : { to: "/login", label: "返回登录" },
);
</script>

<style scoped>
.credits-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 850px;
  margin: 4vh auto;
  padding: 24px;
  line-height: 1.7;
  color: #513b28;
}

.credits-nav {
  display: flex;
  align-items: center;
}

.credits-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid #cbb793;
  border-radius: 8px;
  background: #fffaf0;
  color: #284b43;
  font-size: 0.875rem;
  font-weight: 600;
  text-decoration: none;
}

.credits-back:hover {
  background: #f1f5ea;
  border-color: #9cb38e;
}

.credits-back svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.credits-hero {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 18px 20px;
  border: 1px solid #c7d4b9;
  border-radius: 10px;
  background: linear-gradient(135deg, #e7efe0 0%, #f3f5ea 58%, #fbf5e9 100%);
}

.credits-emblem {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  line-height: 0;
}

.credits-emblem img {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}

.credits-hero-copy {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.credits-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.credits-hero h1 {
  margin: 0;
  color: #284b43;
  font-size: 1.35rem;
  line-height: 1.35;
}

.credits-town-badge {
  padding: 2px 9px;
  border-radius: 999px;
  background: #284b43;
  color: #fff6e2;
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
}

.credits-lead {
  margin: 0;
  color: #5c5342;
  font-size: 0.875rem;
  line-height: 1.6;
}

.credits-card {
  padding: 20px 22px;
  border: 1px solid #d7c7a9;
  border-radius: 10px;
  background: #fbf5e9;
}

@media (max-width: 640px) {
  .credits-page {
    margin: 0 auto;
    padding: 16px;
  }
  .credits-hero {
    flex-direction: column;
    align-items: flex-start;
  }
  .credits-card {
    padding: 16px;
  }
}
</style>
