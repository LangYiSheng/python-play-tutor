<template>
  <section class="market-workspace market-plaza">
    <button class="primary" @click="session.open({kind:'creation'})">学生创作工坊</button>
    <section class="market-card plaza-shell-card">
      <GamePanelHeader :tabs="true">
        <div class="plaza-tabs" role="tablist" aria-label="松荫集广场看板">
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'bounty'"
            @click="activeTab = 'bounty'"
          >
            <GameIcon name="target" />
            <span>薄弱点悬赏</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'ranking'"
            @click="activeTab = 'ranking'"
          >
            <GameIcon name="trophy" />
            <span>星星排行榜</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'photoWall'"
            @click="activeTab = 'photoWall'"
          >
            <GameIcon name="people" />
            <span>班级合影墙</span>
          </button>
        </div>
        <template #actions>
          <button
            type="button"
            class="plaza-refresh-btn"
            :disabled="currentTabLoading"
            aria-label="刷新当前看板"
            @click="reloadActiveTab"
          >
            <GameIcon name="refresh" />
            <span>刷新</span>
          </button>
        </template>
      </GamePanelHeader>

      <div class="plaza-body">
        <!-- Tab 1: Weak-Point Bounties -->
        <div v-if="activeTab === 'bounty'" role="tabpanel" aria-label="薄弱点悬赏" class="plaza-panel">
          <div v-if="bountyLoading" class="plaza-state" role="status">
            <GameIcon name="spinner" class="market-spin" />
            <span>正在整理已开放章节的待冲星悬赏…</span>
          </div>
          <div v-else-if="bountyError" class="plaza-state is-error" role="alert">
            <GameIcon name="alertCircle" />
            <p>{{ bountyError }}</p>
            <button type="button" class="town-secondary" @click="loadBounties">
              <GameIcon name="refresh" /><span>重试</span>
            </button>
          </div>
          <template v-else>
            <section class="arena-warmup-strip" aria-label="无限训练场热身提示">
              <div class="arena-warmup-copy">
                <strong class="arena-warmup-title">
                  <GameIcon name="infinity" />
                  <span>想先刷题找手感再回章节冲星？</span>
                </strong>
                <p>
                  {{
                    bounties?.arena_note ||
                      "可以随时前往无限训练场按知识点热身巩固；温馨提示：无限训练场仅用于热身练习，不产出松果与星星。"
                  }}
                </p>
              </div>
              <button
                type="button"
                class="town-secondary arena-warmup-btn"
                @click="emit('openArena')"
              >
                <GameIcon name="infinity" />
                <span>去训练场热身（不产松果）</span>
              </button>
            </section>

            <div
              v-if="!bountyItems.length"
              class="town-empty plaza-empty"
              data-tutorial-target="market-plaza-bounty"
            >
              <GameIcon name="sparkles" />
              <p>太棒了！你在已开放章节的所有任务均已达成满星，目前没有待补星悬赏。</p>
            </div>
            <ul v-else class="bounty-list">
              <li
                v-for="(item, index) in bountyItems"
                :key="item.task_id"
                class="bounty-card"
                :data-tutorial-target="index === 0 ? 'market-plaza-bounty' : undefined"
              >
                <span class="bounty-kind-icon" aria-hidden="true">
                  <GameIcon :name="taskKindIcon(item.kind)" />
                </span>
                <div class="bounty-main">
                  <div class="bounty-head">
                    <ChapterNumber :number="item.chapter_order_index" />
                    <span class="bounty-chapter-name">{{ item.chapter_title }}</span>
                    <span class="bounty-reward-pill">
                      <GameIcon name="leaf" />
                      <span>补满可升星获 +{{ bountyReward(item) }} 松果</span>
                    </span>
                  </div>
                  <div class="bounty-title-row">
                    <strong>{{ item.title }}</strong>
                    <StarRating :stars="item.stars" :max="item.max_stars" :show-label="true" />
                  </div>
                  <p v-if="item.hint" class="bounty-hint">{{ item.hint }}</p>
                </div>
                <div class="bounty-actions">
                  <button
                    type="button"
                    class="town-primary"
                    @click="emit('navigateChapter', item.chapter_id)"
                  >
                    <GameIcon name="compass" />
                    <span>前往该章</span>
                  </button>
                </div>
              </li>
            </ul>
          </template>
        </div>

        <!-- Tab 2: Star Ranking (STRICTLY NO PINECONE BALANCE!) -->
        <div v-else-if="activeTab === 'ranking'" role="tabpanel" aria-label="星星排行榜" class="plaza-panel">
          <div v-if="rankingLoading && !ranking" class="plaza-state" role="status">
            <GameIcon name="spinner" class="market-spin" />
            <span>正在统计本班已开放章节的星星榜…</span>
          </div>
          <div v-else-if="rankingError && !ranking" class="plaza-state is-error" role="alert">
            <GameIcon name="alertCircle" />
            <p>{{ rankingError }}</p>
            <button type="button" class="town-secondary" @click="loadRanking()">
              <GameIcon name="refresh" /><span>重试</span>
            </button>
          </div>
          <template v-else-if="ranking">
            <div
              v-if="isTeacherPreview"
              class="plaza-notice-banner"
              role="status"
            >
              <GameIcon name="hint" />
              <span>
                {{
                  ranking.preview_notice ||
                    "当前为教师体验账号，不参与本班正式学生星星排行；下方展示本班正式学生在已开放章节累计获得的星星总数。"
                }}
              </span>
            </div>

            <section v-if="myRankEntry" class="my-rank-highlight" aria-label="我的当前排名">
              <div class="my-rank-head">
                <div class="my-rank-label">
                  <GameIcon name="trophy" />
                  <span>我的排名</span>
                </div>
                <button
                  v-if="myRankingPage"
                  type="button"
                  class="town-secondary my-rank-locate-btn"
                  :disabled="rankingLoading || isAlreadyOnMyRankPage"
                  @click="locateMyRankPage"
                >
                  <GameIcon name="crosshair" />
                  <span>
                    {{
                      isAlreadyOnMyRankPage
                        ? `已在第 ${myRankingPage} 页`
                        : `定位到我所在页（第 ${myRankingPage} 页）`
                    }}
                  </span>
                </button>
              </div>
              <div class="rank-row-inner">
                <span class="rank-badge is-me">第 {{ myRankEntry.rank }} 名</span>
                <div class="avatar-frame">
                  <canvas
                    :ref="(el) => setAvatarCanvas(`rank-me-${myRankEntry!.user_id}`, el)"
                    class="pixel-avatar-canvas"
                    width="48"
                    height="60"
                    :aria-label="`${myRankEntry.student_name}的像素形象`"
                  />
                </div>
                <div class="rank-student-info">
                  <div class="rank-name-line">
                    <strong>{{ myRankEntry.student_name }}</strong>
                    <span class="me-pill">我</span>
                    <span v-if="entryTitle(myRankEntry)" class="title-pill">
                      <GameIcon name="award" />
                      <span>{{ entryTitle(myRankEntry) }}</span>
                    </span>
                  </div>
                  <small class="rank-sub-stats">已达成满星任务 {{ myRankEntry.max_star_tasks }} 项</small>
                </div>
                <div class="rank-stars-col">
                  <span class="rank-stars-total">
                    <GameIcon name="star" class="gold-star-icon" />
                    <strong>{{ myRankEntry.total_stars }}</strong>
                  </span>
                  <small>总星数</small>
                </div>
              </div>
            </section>

            <div
              class="plaza-toolbar"
              data-tutorial-target="market-plaza-ranking"
              aria-label="排行榜搜索与人数统计"
            >
              <form class="plaza-search-form" @submit.prevent="submitRankingSearch">
                <GameIcon name="search" class="plaza-search-icon" />
                <input
                  v-model="rankingSearchInput"
                  type="search"
                  class="plaza-search-input"
                  placeholder="搜索同学姓名…"
                  aria-label="搜索排行榜中的同学姓名"
                  @input="onRankingSearchInput"
                />
                <button
                  v-if="rankingSearchInput"
                  type="button"
                  class="plaza-search-clear"
                  aria-label="清空排行榜搜索"
                  @click="clearRankingSearch"
                >
                  <GameIcon name="close" />
                </button>
              </form>
              <div class="plaza-count-meta" aria-live="polite">
                <span>全班共 <strong>{{ rankingTotalStudents }}</strong> 人</span>
                <template v-if="rankingQuery">
                  <span class="meta-dot" aria-hidden="true">·</span>
                  <span>筛选结果 <strong>{{ rankingFilteredTotal }}</strong> 人</span>
                </template>
              </div>
            </div>

            <p v-if="rankingError" class="market-inline-error" role="alert">
              <GameIcon name="alertCircle" />
              <span>{{ rankingError }}</span>
            </p>

            <div v-if="rankingLoading" class="plaza-inline-loading" role="status">
              <GameIcon name="spinner" class="market-spin is-sm" />
              <span>正在更新榜单…</span>
            </div>

            <div v-if="!ranking.entries.length" class="town-empty plaza-empty">
              <GameIcon :name="rankingQuery ? 'search' : 'trophy'" />
              <p v-if="rankingQuery">
                没有找到姓名包含「{{ rankingQuery }}」的同学，试试调整关键词。
              </p>
              <p v-else>
                本班暂时还没有正式学生的星星记录，完成已开放章节任务即可上榜！
              </p>
            </div>
            <ol v-else class="ranking-list" :class="{ 'is-dimmed': rankingLoading }">
              <li
                v-for="entry in ranking.entries"
                :key="entry.user_id"
                class="ranking-row"
                :class="{
                  'is-me': isCurrentUser(entry),
                  'is-top1': isPodiumRank(entry.rank, 1),
                  'is-top2': isPodiumRank(entry.rank, 2),
                  'is-top3': isPodiumRank(entry.rank, 3),
                }"
              >
                <span
                  class="rank-badge"
                  :class="podiumBadgeClass(entry.rank)"
                  :aria-label="podiumRankLabel(entry.rank)"
                >
                  <GameIcon
                    v-if="isPodiumEntry(entry.rank)"
                    name="star"
                    class="rank-medal-star"
                  />
                  <span>{{ entry.rank }}</span>
                </span>
                <div class="avatar-frame">
                  <canvas
                    :ref="(el) => setAvatarCanvas(`rank-${entry.user_id}`, el)"
                    class="pixel-avatar-canvas"
                    width="48"
                    height="60"
                    :aria-label="`${entry.student_name}的像素形象`"
                  />
                </div>
                <div class="rank-student-info">
                  <div class="rank-name-line">
                    <strong>{{ entry.student_name }}</strong>
                    <span v-if="isCurrentUser(entry)" class="me-pill">我</span>
                    <span v-if="entryTitle(entry)" class="title-pill">
                      <GameIcon name="award" />
                      <span>{{ entryTitle(entry) }}</span>
                    </span>
                  </div>
                  <small class="rank-sub-stats">满星任务 {{ entry.max_star_tasks }} 项</small>
                </div>
                <div class="rank-stars-col">
                  <span class="rank-stars-total">
                    <GameIcon name="star" class="gold-star-icon" />
                    <strong>{{ entry.total_stars }}</strong>
                  </span>
                  <small>总星数</small>
                </div>
              </li>
            </ol>

            <nav
              v-if="rankingTotalPages > 1"
              class="plaza-pagination"
              aria-label="星星排行榜分页"
            >
              <button
                type="button"
                class="town-secondary page-nav-btn"
                :disabled="rankingLoading || rankingCurrentPage <= 1"
                @click="goToRankingPage(rankingCurrentPage - 1)"
              >
                <GameIcon name="chevronLeft" />
                <span>上一页</span>
              </button>
              <div class="page-number-group">
                <template v-for="(item, idx) in rankingPageButtons" :key="`rp-${idx}-${item}`">
                  <span v-if="item === 'ellipsis'" class="page-ellipsis" aria-hidden="true">…</span>
                  <button
                    v-else
                    type="button"
                    class="page-num-btn"
                    :class="{ 'is-active': item === rankingCurrentPage }"
                    :aria-current="item === rankingCurrentPage ? 'page' : undefined"
                    :disabled="rankingLoading"
                    @click="goToRankingPage(item)"
                  >
                    {{ item }}
                  </button>
                </template>
              </div>
              <button
                type="button"
                class="town-secondary page-nav-btn"
                :disabled="rankingLoading || rankingCurrentPage >= rankingTotalPages"
                @click="goToRankingPage(rankingCurrentPage + 1)"
              >
                <span>下一页</span>
                <GameIcon name="chevron" />
              </button>
              <span class="page-summary">
                第 {{ rankingCurrentPage }} / {{ rankingTotalPages }} 页
              </span>
            </nav>
          </template>
        </div>

        <!-- Tab 3: Class Photo Wall (STRICTLY ZERO SCORE, ZERO RANK, ZERO BALANCE!) -->
        <div v-else role="tabpanel" aria-label="班级合影墙" class="plaza-panel">
          <div v-if="wallLoading && !photoWall" class="plaza-state" role="status">
            <GameIcon name="spinner" class="market-spin" />
            <span>正在冲洗班级合影墙照片…</span>
          </div>
          <div v-else-if="wallError && !photoWall" class="plaza-state is-error" role="alert">
            <GameIcon name="alertCircle" />
            <p>{{ wallError }}</p>
            <button type="button" class="town-secondary" @click="loadPhotoWall()">
              <GameIcon name="refresh" /><span>重试</span>
            </button>
          </div>
          <template v-else-if="photoWall">
            <section class="wall-control-bar" data-tutorial-target="market-plaza-photo">
                <div class="wall-control-copy">
                  <div class="wall-control-title-row">
                    <strong>在班级合影墙展示我的形象</strong>
                    <span class="wall-total-pill">
                      <GameIcon name="people" />
                      <span>全班已上墙 {{ wallTotalVisible }} 人</span>
                    </span>
                  </div>
                  <small v-if="canTogglePhotoWall">
                    {{
                      myWallVisible
                        ? "当前状态：已上墙，同班同学可以看到你的装束、染色、伴宠与称号"
                        : "当前状态：已隐藏，开启后即可与同班同学分享你的小镇穿搭"
                    }}
                  </small>
                  <small v-else>当前账号暂不参与班级合影墙上墙展示。</small>
                </div>
                <label class="game-switch" :aria-label="myWallVisible ? '在合影墙中隐藏我的形象' : '在合影墙中展示我的形象'">
                  <input
                    type="checkbox"
                    role="switch"
                    :checked="myWallVisible"
                    :disabled="wallBusy || !canTogglePhotoWall"
                    @change="toggleMyPhotoWall(($event.target as HTMLInputElement).checked)"
                  />
                  <span class="game-switch-track" aria-hidden="true" />
                </label>
              </section>

              <div class="plaza-toolbar wall-toolbar" aria-label="合影墙搜索与筛选">
                <form class="plaza-search-form" @submit.prevent="submitWallSearch">
                  <GameIcon name="search" class="plaza-search-icon" />
                  <input
                    v-model="wallSearchInput"
                    type="search"
                    class="plaza-search-input"
                    placeholder="搜索同学姓名…"
                    aria-label="搜索合影墙中的同学姓名"
                    @input="onWallSearchInput"
                  />
                  <button
                    v-if="wallSearchInput"
                    type="button"
                    class="plaza-search-clear"
                    aria-label="清空合影墙搜索"
                    @click="clearWallSearch"
                  >
                    <GameIcon name="close" />
                  </button>
                </form>

                <div class="wall-filter-pills" role="group" aria-label="按特征筛选合影墙">
                  <button
                    v-for="opt in wallFilterOptions"
                    :key="opt.value"
                    type="button"
                    class="wall-filter-pill"
                    :class="{ 'is-active': wallFilter === opt.value }"
                    :aria-pressed="wallFilter === opt.value"
                    :disabled="wallLoading"
                    @click="selectWallFilter(opt.value)"
                  >
                    {{ opt.label }}
                  </button>
                </div>

                <button
                  type="button"
                  class="town-secondary wall-shuffle-btn"
                  :disabled="wallLoading"
                  @click="shufflePhotoWall"
                >
                  <GameIcon name="sparkles" />
                  <span>换一批看看</span>
                </button>
              </div>

              <p v-if="wallActionError || wallError" class="market-inline-error" role="alert">
                <GameIcon name="alertCircle" />
                <span>{{ wallActionError || wallError }}</span>
              </p>

              <div v-if="wallLoading" class="plaza-inline-loading" role="status">
                <GameIcon name="spinner" class="market-spin is-sm" />
                <span>正在冲洗新的合影照片…</span>
              </div>

              <div v-if="!photoWall.cards.length" class="town-empty plaza-empty">
                <GameIcon :name="hasActiveWallFilter ? 'search' : 'people'" />
                <p v-if="hasActiveWallFilter">
                  当前筛选条件下暂无同学照片，试试清空搜索或切换筛选条件。
                </p>
                <p v-else>
                  合影墙暂时还是空的，打开上方开关成为第一位上墙的小镇伙伴吧！
                </p>
              </div>
              <div v-else class="photo-wall-grid" :class="{ 'is-dimmed': wallLoading }">
                <article
                  v-for="card in photoWall.cards"
                  :key="card.user_id"
                  class="photo-card"
                  :class="{ 'is-me': isCurrentUser(card) }"
                >
                  <div class="photo-stage">
                    <span v-if="cardPetName(card)" class="photo-pet-bubble">
                      {{ cardPetName(card) }}
                    </span>
                    <div class="photo-actors">
                      <canvas
                        :ref="(el) => setAvatarCanvas(`wall-${card.user_id}`, el)"
                        class="pixel-avatar-canvas"
                        width="48"
                        height="60"
                        :aria-label="`${card.student_name}的像素形象`"
                      />
                      <span
                        v-if="hasPet(card)"
                        class="photo-pet-sprite"
                        :style="cardPetThumbStyle(card)"
                        :aria-label="`伴宠：${cardPetName(card) || '小动物'}`"
                      />
                    </div>
                  </div>
                  <div class="photo-caption">
                    <div class="photo-name-row">
                      <strong>{{ card.student_name }}</strong>
                      <span v-if="isCurrentUser(card)" class="me-pill">我</span>
                    </div>
                    <span v-if="entryTitle(card)" class="title-pill photo-title-pill">
                      <GameIcon name="award" />
                      <span>{{ entryTitle(card) }}</span>
                    </span>
                    <small v-if="hasPet(card)" class="photo-pet-meta">
                      同行伴宠：{{ cardPetName(card) || "未起名的小动物" }}
                    </small>
                    <small v-else class="photo-pet-meta">独自漫步青松学镇</small>
                  </div>
                </article>
              </div>

              <nav
                v-if="wallTotalPages > 1"
                class="plaza-pagination"
                aria-label="班级合影墙分页"
              >
                <button
                  type="button"
                  class="town-secondary page-nav-btn"
                  :disabled="wallLoading || wallCurrentPage <= 1"
                  @click="goToWallPage(wallCurrentPage - 1)"
                >
                  <GameIcon name="chevronLeft" />
                  <span>上一页</span>
                </button>
                <div class="page-number-group">
                  <template v-for="(item, idx) in wallPageButtons" :key="`wp-${idx}-${item}`">
                    <span v-if="item === 'ellipsis'" class="page-ellipsis" aria-hidden="true">…</span>
                    <button
                      v-else
                      type="button"
                      class="page-num-btn"
                      :class="{ 'is-active': item === wallCurrentPage }"
                      :aria-current="item === wallCurrentPage ? 'page' : undefined"
                      :disabled="wallLoading"
                      @click="goToWallPage(item)"
                    >
                      {{ item }}
                    </button>
                  </template>
                </div>
                <button
                  type="button"
                  class="town-secondary page-nav-btn"
                  :disabled="wallLoading || wallCurrentPage >= wallTotalPages"
                  @click="goToWallPage(wallCurrentPage + 1)"
                >
                  <span>下一页</span>
                  <GameIcon name="chevron" />
                </button>
                <span class="page-summary">
                  第 {{ wallCurrentPage }} / {{ wallTotalPages }} 页
                </span>
              </nav>
          </template>
        </div>
      </div>
    </section>
    <TutorialSpotlight
      module-id="market_plaza_bounty"
      target='[data-tutorial-target="market-plaza-bounty"]'
      placement="bottom"
      action-label="知道了"
      :active="activeTab === 'bounty' && !bountyLoading && !bountyError && Boolean(bounties)"
    />
    <TutorialSpotlight
      module-id="market_plaza_ranking"
      target='[data-tutorial-target="market-plaza-ranking"]'
      placement="bottom"
      action-label="知道了"
      :active="activeTab === 'ranking' && !rankingLoading && !rankingError && Boolean(ranking)"
    />
    <TutorialSpotlight
      module-id="market_plaza_photo"
      target='[data-tutorial-target="market-plaza-photo"]'
      placement="bottom"
      action-label="知道了"
      :active="activeTab === 'photoWall' && !wallLoading && !wallError && Boolean(photoWall)"
    />
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import ChapterNumber from "../../shared/ChapterNumber.vue";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import StarRating from "../../shared/StarRating.vue";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import { notify } from "../../shared/api";
import { useSession } from "../../shared/session";
import {
  fetchMarketBounties,
  fetchPhotoWall,
  fetchStarRanking,
  updateMarketAppearance,
} from "../../shared/marketApi";
import type {
  MarketAppearance,
  MarketBountiesResponse,
  MarketBountyItem,
  MarketChangedPayload,
  MarketDyeColor,
  PhotoWallCard,
  PhotoWallFilter,
  PhotoWallResponse,
  StarRankingEntry,
  StarRankingResponse,
} from "../../shared/marketTypes";
import {
  PRESET_DYES,
  drawSpriteFrame,
  loadPixelImage,
  resolveOutfitSpriteUrl,
  resolvePetSpriteUrl,
  resolveSpriteThumbStyle,
} from "./pixelPreview";

const props = withDefaults(
  defineProps<{
    initialTab?: "bounty" | "ranking" | "photoWall";
  }>(),
  {
    initialTab: "bounty",
  },
);

const emit = defineEmits<{
  navigateChapter: [chapterId: number];
  openArena: [];
  marketChanged: [payload: MarketChangedPayload];
}>();

const session = useSession();

const activeTab = ref<"bounty" | "ranking" | "photoWall">(props.initialTab);

const bounties = ref<MarketBountiesResponse | null>(null);
const bountyLoading = ref(false);
const bountyError = ref("");

const RANKING_PAGE_SIZE = 20;
const WALL_PAGE_SIZE = 16;
const SEARCH_DEBOUNCE_MS = 280;

const wallFilterOptions: ReadonlyArray<{ value: PhotoWallFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "with_pet", label: "带伴宠" },
  { value: "with_title", label: "有称号" },
];

const ranking = ref<StarRankingResponse | null>(null);
const rankingLoading = ref(false);
const rankingError = ref("");
const rankingPage = ref(1);
const rankingSearchInput = ref("");
const rankingQuery = ref("");

const photoWall = ref<PhotoWallResponse | null>(null);
const wallLoading = ref(false);
const wallError = ref("");
const wallBusy = ref(false);
const wallActionError = ref("");
const wallPage = ref(1);
const wallSearchInput = ref("");
const wallQuery = ref("");
const wallFilter = ref<PhotoWallFilter>("all");
const wallSeed = ref<string | undefined>(undefined);

let bountySeq = 0;
let rankingSeq = 0;
let wallSeq = 0;
let rankingDebounceTimer: number | null = null;
let wallDebounceTimer: number | null = null;

const avatarCanvases = new Map<string, HTMLCanvasElement>();

function setAvatarCanvas(
  key: string,
  el: Element | ComponentPublicInstance | null,
) {
  if (el instanceof HTMLCanvasElement) {
    avatarCanvases.set(key, el);
  } else {
    avatarCanvases.delete(key);
  }
}

const currentTabLoading = computed(() => {
  if (activeTab.value === "bounty") return bountyLoading.value;
  if (activeTab.value === "ranking") return rankingLoading.value;
  return wallLoading.value;
});

const bountyItems = computed(() =>
  (bounties.value?.items ?? []).filter((item) => item.stars < (item.max_stars || 3)),
);

const isTeacherPreview = computed(() =>
  Boolean(ranking.value?.is_teacher_preview || session.user?.town_preview),
);

const myRankEntry = computed<StarRankingEntry | null>(() => {
  if (!ranking.value) return null;
  return (
    ranking.value.my_rank ??
    ranking.value.my_entry ??
    ranking.value.entries.find((e) => isCurrentUser(e)) ??
    null
  );
});

const rankingPageSize = computed(
  () => ranking.value?.page_size ?? RANKING_PAGE_SIZE,
);

const rankingCurrentPage = computed(
  () => ranking.value?.page ?? rankingPage.value,
);

const rankingFilteredTotal = computed(
  () => ranking.value?.total ?? ranking.value?.entries.length ?? 0,
);

const rankingTotalStudents = computed(
  () => ranking.value?.total_students ?? ranking.value?.total ?? ranking.value?.entries.length ?? 0,
);

const rankingTotalPages = computed(() => {
  if (ranking.value?.total_pages !== undefined) {
    return Math.max(1, ranking.value.total_pages);
  }
  return Math.max(1, Math.ceil(rankingFilteredTotal.value / rankingPageSize.value));
});

const myRankingPage = computed<number | null>(() => {
  if (!myRankEntry.value) return null;
  if (typeof ranking.value?.my_page === "number" && ranking.value.my_page >= 1) {
    return ranking.value.my_page;
  }
  return Math.max(1, Math.ceil(myRankEntry.value.rank / rankingPageSize.value));
});

const isAlreadyOnMyRankPage = computed(
  () =>
    Boolean(myRankingPage.value) &&
    !rankingQuery.value &&
    rankingCurrentPage.value === myRankingPage.value,
);

const rankingPageButtons = computed(() =>
  buildPageButtons(rankingCurrentPage.value, rankingTotalPages.value),
);

const myWallVisible = computed(() => Boolean(photoWall.value?.my_enabled));

const canTogglePhotoWall = computed(() => {
  if (!photoWall.value) return false;
  if (photoWall.value.can_toggle === false) return false;
  if (session.user?.town_preview) return false;
  return true;
});

const wallPageSize = computed(() => photoWall.value?.page_size ?? WALL_PAGE_SIZE);

const wallCurrentPage = computed(() => photoWall.value?.page ?? wallPage.value);

const wallFilteredTotal = computed(
  () => photoWall.value?.total ?? photoWall.value?.cards.length ?? 0,
);

const wallTotalVisible = computed(
  () => photoWall.value?.total_visible ?? photoWall.value?.total ?? photoWall.value?.cards.length ?? 0,
);

const wallTotalPages = computed(() => {
  if (photoWall.value?.total_pages !== undefined) {
    return Math.max(1, photoWall.value.total_pages);
  }
  return Math.max(1, Math.ceil(wallFilteredTotal.value / wallPageSize.value));
});

const wallPageButtons = computed(() =>
  buildPageButtons(wallCurrentPage.value, wallTotalPages.value),
);

const hasActiveWallFilter = computed(
  () => Boolean(wallQuery.value) || wallFilter.value !== "all",
);

function buildPageButtons(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

function isPodiumEntry(rank: number): boolean {
  return rankingCurrentPage.value === 1 && rank >= 1 && rank <= 3;
}

function isPodiumRank(rank: number, target: 1 | 2 | 3): boolean {
  return rankingCurrentPage.value === 1 && rank === target;
}

function podiumBadgeClass(rank: number): string {
  if (!isPodiumEntry(rank)) return "rank-other";
  return `rank-${rank}`;
}

function podiumRankLabel(rank: number): string {
  if (isPodiumRank(rank, 1)) return "第 1 名（金星徽）";
  if (isPodiumRank(rank, 2)) return "第 2 名（银星徽）";
  if (isPodiumRank(rank, 3)) return "第 3 名（铜星徽）";
  return `第 ${rank} 名`;
}

function isCurrentUser(entry: { user_id: number; is_me?: boolean }): boolean {
  return Boolean(entry.is_me || (session.user && entry.user_id === session.user.id));
}

function bountyReward(item: MarketBountyItem): number {
  return item.potential_pinecones ?? item.potential_coins ?? 0;
}

function taskKindIcon(kind: MarketBountyItem["kind"]) {
  if (kind === "reading") return "book";
  if (kind === "programming") return "code";
  if (kind === "assessment") return "shield";
  return "practice";
}

function entryTitle(entry: { title_label?: string | null; appearance: MarketAppearance }): string {
  return entry.title_label ?? entry.appearance.title_label ?? "";
}

function hasPet(card: PhotoWallCard): boolean {
  return Boolean(card.appearance.pet_id || card.pet_sprite_url || card.appearance.pet_sprite_url);
}

function cardPetName(card: PhotoWallCard): string {
  return card.pet_name ?? card.appearance.pet_name ?? "";
}

function cardPetThumbStyle(card: PhotoWallCard): Record<string, string> {
  const url = resolvePetSpriteUrl(
    card.appearance.pet_sprite_key ?? card.appearance.pet_id,
    card.pet_sprite_url ?? card.appearance.pet_sprite_url,
  );
  return (
    resolveSpriteThumbStyle(url, { col: 1, row: 0, scale: 3 }) ?? {
      backgroundImage: `url('${url}')`,
    }
  );
}

function resolveEntryDye(entry: {
  dye?: Pick<MarketDyeColor, "hue" | "sat" | "light"> | null;
  appearance: MarketAppearance;
}): Pick<MarketDyeColor, "hue" | "sat" | "light"> | null {
  if (entry.dye) return entry.dye;
  if (entry.appearance.dye) return entry.appearance.dye;
  const preset = PRESET_DYES.find((p) => p.id === entry.appearance.dye_id);
  return preset ? { hue: preset.hue, sat: preset.sat, light: preset.light } : null;
}

async function drawAvatarForEntry(
  canvasKey: string,
  entry: {
    outfit_sprite_url?: string | null;
    dye?: Pick<MarketDyeColor, "hue" | "sat" | "light"> | null;
    appearance: MarketAppearance;
  },
) {
  const canvas = avatarCanvases.get(canvasKey);
  if (!canvas) return;
  const url = resolveOutfitSpriteUrl(
    entry.appearance.outfit_sprite_key ?? entry.appearance.outfit_id,
    entry.outfit_sprite_url ?? entry.appearance.outfit_sprite_url,
  );
  try {
    const img = await loadPixelImage(url);
    const liveCanvas = avatarCanvases.get(canvasKey);
    if (!liveCanvas) return;
    drawSpriteFrame(liveCanvas, img, {
      col: 1,
      row: 0,
      scale: 3,
      spriteUrl: url,
      dyeId: entry.appearance.dye_id,
      dye: resolveEntryDye(entry),
    });
  } catch {
    /* Graceful fallback in jsdom or offline mode. */
  }
}

async function renderRankingAvatars() {
  await nextTick();
  if (!ranking.value) return;
  const tasks: Promise<void>[] = [];
  if (myRankEntry.value) {
    tasks.push(
      drawAvatarForEntry(`rank-me-${myRankEntry.value.user_id}`, myRankEntry.value),
    );
  }
  for (const entry of ranking.value.entries) {
    tasks.push(drawAvatarForEntry(`rank-${entry.user_id}`, entry));
  }
  await Promise.all(tasks);
}

async function renderWallAvatars() {
  await nextTick();
  if (!photoWall.value) return;
  await Promise.all(
    photoWall.value.cards.map((card) =>
      drawAvatarForEntry(`wall-${card.user_id}`, card),
    ),
  );
}

async function loadBounties() {
  const cid = session.classroomId;
  if (!cid) {
    bountyError.value = "请先加入班级后再查看薄弱点悬赏。";
    return;
  }
  const seq = ++bountySeq;
  bountyLoading.value = true;
  bountyError.value = "";
  try {
    const data = await fetchMarketBounties(cid);
    if (seq !== bountySeq || session.classroomId !== cid) return;
    bounties.value = data;
  } catch (err) {
    if (seq !== bountySeq || session.classroomId !== cid) return;
    bountyError.value = err instanceof Error ? err.message : "薄弱点悬赏加载失败，请重试。";
  } finally {
    if (seq === bountySeq && session.classroomId === cid) bountyLoading.value = false;
  }
}

async function loadRanking(targetPage?: number) {
  const cid = session.classroomId;
  if (!cid) {
    rankingError.value = "请先加入班级后再查看星星排行榜。";
    return;
  }
  if (targetPage !== undefined) {
    rankingPage.value = Math.max(1, targetPage);
  }
  const seq = ++rankingSeq;
  rankingLoading.value = true;
  rankingError.value = "";
  try {
    const data = await fetchStarRanking(cid, {
      page: rankingPage.value,
      page_size: RANKING_PAGE_SIZE,
      ...(rankingQuery.value ? { q: rankingQuery.value } : {}),
    });
    if (seq !== rankingSeq || session.classroomId !== cid) return;
    ranking.value = data;
    if (typeof data.page === "number" && data.page >= 1) {
      rankingPage.value = data.page;
    }
  } catch (err) {
    if (seq !== rankingSeq || session.classroomId !== cid) return;
    rankingError.value = err instanceof Error ? err.message : "星星排行榜加载失败，请重试。";
  } finally {
    if (seq === rankingSeq && session.classroomId === cid) {
      rankingLoading.value = false;
      void renderRankingAvatars();
    }
  }
}

function clearRankingDebounce() {
  if (rankingDebounceTimer !== null) {
    window.clearTimeout(rankingDebounceTimer);
    rankingDebounceTimer = null;
  }
}

function onRankingSearchInput() {
  clearRankingDebounce();
  rankingDebounceTimer = window.setTimeout(() => {
    rankingDebounceTimer = null;
    const next = rankingSearchInput.value.trim();
    if (next === rankingQuery.value) return;
    rankingQuery.value = next;
    void loadRanking(1);
  }, SEARCH_DEBOUNCE_MS);
}

function submitRankingSearch() {
  clearRankingDebounce();
  rankingQuery.value = rankingSearchInput.value.trim();
  void loadRanking(1);
}

function clearRankingSearch() {
  clearRankingDebounce();
  rankingSearchInput.value = "";
  if (!rankingQuery.value) return;
  rankingQuery.value = "";
  void loadRanking(1);
}

function goToRankingPage(page: number) {
  const clamped = Math.max(1, Math.min(rankingTotalPages.value, page));
  if (clamped === rankingCurrentPage.value && !rankingError.value) return;
  void loadRanking(clamped);
}

function locateMyRankPage() {
  if (!myRankingPage.value) return;
  clearRankingDebounce();
  rankingSearchInput.value = "";
  rankingQuery.value = "";
  void loadRanking(myRankingPage.value);
}

async function loadPhotoWall(targetPage?: number) {
  const cid = session.classroomId;
  if (!cid) {
    wallError.value = "请先加入班级后再查看班级合影墙。";
    return;
  }
  if (targetPage !== undefined) {
    wallPage.value = Math.max(1, targetPage);
  }
  const seq = ++wallSeq;
  wallLoading.value = true;
  wallError.value = "";
  wallActionError.value = "";
  try {
    const data = await fetchPhotoWall(cid, {
      page: wallPage.value,
      page_size: WALL_PAGE_SIZE,
      ...(wallQuery.value ? { q: wallQuery.value } : {}),
      ...(wallFilter.value !== "all" ? { filter: wallFilter.value } : {}),
      ...(wallSeed.value ? { seed: wallSeed.value } : {}),
    });
    if (seq !== wallSeq || session.classroomId !== cid) return;
    photoWall.value = data;
    if (typeof data.page === "number" && data.page >= 1) {
      wallPage.value = data.page;
    }
  } catch (err) {
    if (seq !== wallSeq || session.classroomId !== cid) return;
    wallError.value = err instanceof Error ? err.message : "班级合影墙加载失败，请重试。";
  } finally {
    if (seq === wallSeq && session.classroomId === cid) {
      wallLoading.value = false;
      void renderWallAvatars();
    }
  }
}

function clearWallDebounce() {
  if (wallDebounceTimer !== null) {
    window.clearTimeout(wallDebounceTimer);
    wallDebounceTimer = null;
  }
}

function onWallSearchInput() {
  clearWallDebounce();
  wallDebounceTimer = window.setTimeout(() => {
    wallDebounceTimer = null;
    const next = wallSearchInput.value.trim();
    if (next === wallQuery.value) return;
    wallQuery.value = next;
    void loadPhotoWall(1);
  }, SEARCH_DEBOUNCE_MS);
}

function submitWallSearch() {
  clearWallDebounce();
  wallQuery.value = wallSearchInput.value.trim();
  void loadPhotoWall(1);
}

function clearWallSearch() {
  clearWallDebounce();
  wallSearchInput.value = "";
  if (!wallQuery.value) return;
  wallQuery.value = "";
  void loadPhotoWall(1);
}

function selectWallFilter(nextFilter: PhotoWallFilter) {
  if (wallFilter.value === nextFilter) return;
  wallFilter.value = nextFilter;
  void loadPhotoWall(1);
}

function shufflePhotoWall() {
  let nextSeed = String(Math.floor(Math.random() * 900_000_000) + 100_000_000);
  if (nextSeed === wallSeed.value) {
    nextSeed = String(Number(nextSeed) + 1);
  }
  wallSeed.value = nextSeed;
  void loadPhotoWall(1);
}

function goToWallPage(page: number) {
  const clamped = Math.max(1, Math.min(wallTotalPages.value, page));
  if (clamped === wallCurrentPage.value && !wallError.value) return;
  void loadPhotoWall(clamped);
}

async function toggleMyPhotoWall(enabled: boolean) {
  const cid = session.classroomId;
  if (!cid || wallBusy.value || !canTogglePhotoWall.value) return;
  wallBusy.value = true;
  wallActionError.value = "";
  try {
    const res = await updateMarketAppearance({
      classroom_id: cid,
      photo_wall_visible: enabled,
    });
    if (session.classroomId !== cid) return;
    if (photoWall.value) {
      photoWall.value = { ...photoWall.value, my_enabled: enabled };
    }
    emit("marketChanged", { appearance: res.appearance });
    notify(enabled ? "已将你的小镇形象展示到班级合影墙！" : "已从班级合影墙隐藏你的形象。");
    await loadPhotoWall();
  } catch (err) {
    if (session.classroomId !== cid) return;
    wallActionError.value = err instanceof Error ? err.message : "上墙设置保存失败，请重试。";
  } finally {
    if (session.classroomId === cid) wallBusy.value = false;
  }
}

function reloadActiveTab() {
  if (activeTab.value === "bounty") void loadBounties();
  else if (activeTab.value === "ranking") void loadRanking();
  else void loadPhotoWall();
}

watch(
  () => props.initialTab,
  (tab) => {
    if (tab) activeTab.value = tab;
  },
);

watch(activeTab, (tab) => {
  if (tab === "bounty" && !bounties.value && !bountyLoading.value) {
    void loadBounties();
  } else if (tab === "ranking") {
    if (!ranking.value && !rankingLoading.value) void loadRanking();
    else void renderRankingAvatars();
  } else if (tab === "photoWall") {
    if (!photoWall.value && !wallLoading.value) void loadPhotoWall();
    else void renderWallAvatars();
  }
});

watch(
  () => session.classroomId,
  () => {
    clearRankingDebounce();
    clearWallDebounce();
    bountySeq++;
    rankingSeq++;
    wallSeq++;
    bounties.value = null;
    bountyLoading.value = false;
    bountyError.value = "";
    ranking.value = null;
    rankingLoading.value = false;
    rankingError.value = "";
    photoWall.value = null;
    wallLoading.value = false;
    wallError.value = "";
    wallBusy.value = false;
    wallActionError.value = "";
    rankingPage.value = 1;
    rankingSearchInput.value = "";
    rankingQuery.value = "";
    wallPage.value = 1;
    wallSearchInput.value = "";
    wallQuery.value = "";
    wallFilter.value = "all";
    wallSeed.value = undefined;
    reloadActiveTab();
  },
);

onMounted(() => {
  reloadActiveTab();
});

onBeforeUnmount(() => {
  clearRankingDebounce();
  clearWallDebounce();
  bountySeq++;
  rankingSeq++;
  wallSeq++;
  avatarCanvases.clear();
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

.market-card {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper);
}

.plaza-tabs {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  overflow-x: auto;
}

.plaza-refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 2px 9px;
  border: 1px solid var(--game-line);
  background: var(--game-paper-raised);
  color: var(--game-forest);
  font-size: var(--game-caption-size);
}

.plaza-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--game-panel-padding);
}

.plaza-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.plaza-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 36px 16px;
  color: var(--game-muted);
  text-align: center;
}

.plaza-state.is-error {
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

.arena-warmup-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid #cfd8c4;
  border-radius: var(--game-control-radius);
  background: #edf2e5;
}

.arena-warmup-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 260px;
  min-width: 0;
}

.arena-warmup-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--game-forest);
  font-size: var(--game-label-size);
}

.arena-warmup-title .game-icon {
  width: 16px;
  height: 16px;
}

.arena-warmup-copy p {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.5;
}

.arena-warmup-btn {
  flex-shrink: 0;
}

.bounty-list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.bounty-card {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid #d9c398;
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.bounty-kind-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--game-line);
  border-radius: 8px;
  background: var(--game-paper);
  color: var(--game-forest);
  flex-shrink: 0;
}

.bounty-kind-icon .game-icon {
  width: 18px;
  height: 18px;
}

.bounty-main {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1 1 240px;
  min-width: 0;
}

.bounty-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.bounty-chapter-name {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.bounty-reward-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border: 1px solid #d9bc82;
  border-radius: 999px;
  background: #fbf0d3;
  color: #7c5112;
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.bounty-reward-pill .game-icon {
  width: 13px;
  height: 13px;
  color: #a96d1a;
}

.bounty-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.bounty-title-row strong {
  color: var(--game-forest);
  font-size: var(--game-body-size);
}

.bounty-hint {
  margin: 0;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  line-height: 1.45;
}

.bounty-actions {
  flex-shrink: 0;
}

.plaza-notice-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #d5c199;
  border-radius: var(--game-control-radius);
  background: #f8efd8;
  color: #6b4f1f;
  font-size: var(--game-label-size);
  line-height: 1.5;
}

.plaza-notice-banner .game-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  margin-top: 3px;
}

.my-rank-highlight {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1.5px solid var(--game-forest);
  border-radius: var(--game-control-radius);
  background: #e8eddf;
}

.my-rank-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.my-rank-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 700;
}

.my-rank-label .game-icon {
  width: 15px;
  height: 15px;
  color: #b47818;
}

.my-rank-head .my-rank-locate-btn {
  min-height: 28px;
  padding: 3px 10px;
  font-size: var(--game-caption-size);
}

.plaza-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 8px 10px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.plaza-search-form {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1 1 200px;
  max-width: 300px;
  min-width: 160px;
}

.plaza-search-icon {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--game-muted);
  pointer-events: none;
}

.plaza-search-input {
  width: 100%;
  --game-field-padding-start: 32px;
  --game-field-padding-end: 30px;
  min-height: 32px;
}

.plaza-search-clear {
  position: absolute;
  right: 4px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  min-height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--game-muted);
}

.plaza-search-clear:hover {
  background: #e6dfd0;
  color: var(--game-forest);
}

.plaza-search-clear .game-icon {
  width: 14px;
  height: 14px;
}

.plaza-count-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.plaza-count-meta strong {
  color: var(--game-forest);
}

.meta-dot {
  opacity: 0.6;
}

.plaza-inline-loading {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.market-spin.is-sm {
  width: 15px;
  height: 15px;
}

.ranking-list.is-dimmed,
.photo-wall-grid.is-dimmed {
  opacity: 0.62;
  transition: opacity 0.14s ease;
}

.rank-medal-star {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.rank-badge.rank-1 .rank-medal-star {
  color: #b47818;
  fill: #e8b548;
}

.rank-badge.rank-2 .rank-medal-star {
  color: #5f6f7d;
  fill: #aebbc7;
}

.rank-badge.rank-3 .rank-medal-star {
  color: #9c5625;
  fill: #d4966a;
}

.plaza-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px dashed var(--game-line);
}

.plaza-pagination .page-nav-btn {
  min-height: 30px;
  padding: 3px 10px;
  font-size: var(--game-caption-size);
}

.page-number-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.page-num-btn {
  min-width: 30px;
  min-height: 30px;
  padding: 2px 7px;
  border: 1px solid var(--game-line);
  border-radius: 6px;
  background: var(--game-paper-raised);
  color: var(--game-ink);
  font-size: var(--game-caption-size);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.page-num-btn.is-active {
  border-color: var(--game-forest);
  background: var(--game-forest);
  color: #fff4d6;
}

.page-ellipsis {
  padding: 0 4px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  user-select: none;
}

.page-summary {
  margin-left: 4px;
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-variant-numeric: tabular-nums;
}

.wall-control-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.wall-total-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border: 1px solid #c9d4be;
  border-radius: 999px;
  background: #eaf1e2;
  color: var(--game-forest);
  font-size: var(--game-caption-size);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.wall-total-pill .game-icon {
  width: 13px;
  height: 13px;
}

.wall-toolbar {
  justify-content: flex-start;
}

.wall-filter-pills {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.wall-filter-pill {
  min-height: 30px;
  padding: 3px 11px;
  border: 1px solid var(--game-line);
  border-radius: 999px;
  background: var(--game-paper);
  color: var(--game-muted);
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.wall-filter-pill:hover:not(:disabled) {
  border-color: #b7aa8b;
  color: var(--game-forest);
}

.wall-filter-pill.is-active {
  border-color: var(--game-forest);
  background: var(--game-forest);
  color: #fff4d6;
}

.wall-toolbar .wall-shuffle-btn {
  margin-left: auto;
  min-height: 30px;
  padding: 3px 11px;
  font-size: var(--game-caption-size);
}

.rank-row-inner,
.ranking-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.ranking-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ranking-row {
  padding: 10px 14px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.ranking-row.is-me {
  border-color: #9ab390;
  background: #edf3e5;
}

.rank-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 36px;
  height: 32px;
  padding: 0 8px;
  border-radius: 8px;
  background: #ece4d2;
  color: var(--game-ink);
  font-size: var(--game-label-size);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.rank-badge.is-me {
  background: var(--game-forest);
  color: #fff3d6;
}

.rank-badge.rank-1 {
  background: #f5df9f;
  color: #7a4c08;
}

.rank-badge.rank-2 {
  background: #e4e7ea;
  color: #46535e;
}

.rank-badge.rank-3 {
  background: #eed3bc;
  color: #7b441f;
}

.rank-badge .game-icon {
  width: 15px;
  height: 15px;
}

.avatar-frame {
  display: grid;
  place-items: center;
  width: 54px;
  height: 62px;
  border: 1px solid var(--game-line);
  border-radius: 8px;
  background: #efe7d4;
  flex-shrink: 0;
}

.pixel-avatar-canvas {
  display: block;
  width: 48px;
  height: 60px;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

.rank-student-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 180px;
  min-width: 0;
}

.rank-name-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.rank-name-line strong {
  color: var(--game-forest);
}

.me-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--game-forest);
  color: #fff3d6;
  font-size: 0.75rem;
  font-weight: 600;
}

.title-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border: 1px solid #d7be8c;
  border-radius: 999px;
  background: #fbf2d9;
  color: #7c5112;
  font-size: var(--game-caption-size);
  font-weight: 600;
}

.title-pill .game-icon {
  width: 13px;
  height: 13px;
  color: #b47818;
}

.rank-sub-stats {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.rank-stars-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  margin-left: auto;
  flex-shrink: 0;
}

.rank-stars-total {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--game-forest);
  font-size: 1.05rem;
  font-variant-numeric: tabular-nums;
}

.gold-star-icon {
  width: 17px;
  height: 17px;
  color: #c98a1c;
  fill: #e8b548;
}

.rank-stars-col small {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.plaza-disabled-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 36px 20px;
  border: 1px dashed var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
  text-align: center;
}

.disabled-lock-icon {
  width: 28px;
  height: 28px;
  color: var(--game-muted);
}

.plaza-disabled-box h3 {
  margin: 0;
  color: var(--game-forest);
}

.plaza-disabled-box p {
  margin: 0;
  max-width: 44ch;
  color: var(--game-muted);
  font-size: var(--game-label-size);
  line-height: 1.6;
}

.wall-control-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--game-line);
  border-radius: var(--game-control-radius);
  background: var(--game-paper-raised);
}

.wall-control-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1 1 220px;
}

.wall-control-copy strong {
  color: var(--game-forest);
}

.wall-control-copy small {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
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

.photo-wall-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 12px;
}

.photo-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--game-line);
  border-radius: var(--game-radius);
  background: var(--game-paper-raised);
  overflow: hidden;
}

.photo-card.is-me {
  border-color: var(--game-forest);
}

.photo-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-height: 108px;
  padding: 12px 10px 10px;
  background: linear-gradient(180deg, #eff4e6 0%, #e1ebd0 68%, #d2dfba 100%);
}

.photo-pet-bubble {
  padding: 1px 8px;
  border-radius: 999px;
  background: #203b32;
  color: #fff3d6;
  font-size: 0.75rem;
  font-weight: 600;
}

.photo-actors {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 6px;
}

.photo-pet-sprite {
  display: inline-block;
  width: 48px;
  height: 60px;
  background-size: 300% 400%;
  background-position: 50% 0;
  background-repeat: no-repeat;
  image-rendering: pixelated;
}

.photo-caption {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 10px;
  text-align: center;
}

.photo-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.photo-name-row strong {
  color: var(--game-forest);
}

.photo-pet-meta {
  color: var(--game-muted);
  font-size: var(--game-caption-size);
}

.plaza-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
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
