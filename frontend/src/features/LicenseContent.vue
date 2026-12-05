<template>
  <div class="license-content">
    <section class="license-block">
      <component :is="headingTag" class="license-heading">素材与许可</component>
      <p>游戏化Python教学智能体的代码与美术分别保留许可。代码许可见 LICENSE；商业游戏仅作为体验参考，未使用其官方素材。</p>
      <p>青松学镇地图、角色与道具沿用原仓库的 Super Retro World 素材。历史记录中的作者商用条款和书面许可证明尚需补全，不能据此宣称整套素材属于 CC 许可。背景音乐、字体和立绘分别遵循来源记录中的许可。</p>
      <p>完整署名与使用限制见 LICENSE-ART.md 和 assets/pixel/LICENSE.md。</p>
      <a
        class="license-link"
        href="https://github.com/LangYiSheng/python-play-tutor/blob/main/LICENSE-ART.md"
        target="_blank"
        rel="noopener noreferrer"
      >
        <span>查看完整美术授权记录</span>
        <GameIcon name="external" />
      </a>
    </section>
    <section class="license-block">
      <component :is="headingTag" class="license-heading">课程来源</component>
      <p>Python语言基础，Alethicode 课程包 43。课件与原文档、页面编号保持关联；配套 PDF 和视频通过私有存储提供，原始 PPT/PPTX 未提供。</p>
    </section>
  </div>
</template>
<script setup lang="ts">
import GameIcon from "../shared/GameIcon.vue";
withDefaults(defineProps<{ headingTag?: "h2" | "h4" }>(), { headingTag: "h4" });
</script>
<style scoped>
.license-content {
  display: flex;
  flex-direction: column;
  gap: 18px;
  color: #665643;
  line-height: 1.75;
}

.license-block + .license-block {
  padding-top: 18px;
  border-top: 1px solid #e2d4ba;
}

.license-heading {
  margin: 0 0 8px;
  color: var(--game-forest, #284b43);
  font-family: inherit;
  font-size: 0.9375rem;
  font-weight: 700;
  line-height: 1.45;
}

.license-content p {
  margin: 0.5rem 0;
  font-size: var(--game-label-size, 0.875rem);
}

.license-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 6px 12px;
  min-height: 36px;
  border: 1px solid #cbb793;
  border-radius: var(--game-control-radius, 8px);
  background: var(--game-paper-raised, #fffaf0);
  color: var(--game-forest, #284b43);
  font-size: var(--game-label-size, 0.875rem);
  font-weight: 600;
  text-decoration: none;
}

.license-link:hover {
  background: #f1f5ea;
  border-color: #9cb38e;
}

.license-link svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}
</style>
