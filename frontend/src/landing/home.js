/**
 * 青松学镇 · 官网交互与视口布局
 * 纯原生 ES Module，零外部运行时依赖，完整支持四模式超宽屏适配与减弱动效。
 */

import catImage from "./assets/animals/cat1.png";
import birdImage from "./assets/animals/bird4.png";

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;

const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const state = {
  motionPaused: reducedMotionQuery.matches,
  docHidden: document.hidden,
  heroScale: 1,
};

function isMotionActive() {
  return !state.motionPaused && !state.docHidden;
}

/* 全页气泡互斥控制器（Hero 彩蛋气泡与 S3 伙伴气泡同时只开一个） */
let activeBubbleCloser = null;
function claimExclusiveBubble(closerFn) {
  if (activeBubbleCloser && activeBubbleCloser !== closerFn) {
    activeBubbleCloser();
  }
  activeBubbleCloser = closerFn;
}

function releaseExclusiveBubble(closerFn) {
  if (activeBubbleCloser === closerFn) {
    activeBubbleCloser = null;
  }
}

/* ==========================================================================
   1. 全局动效暂停 / 恢复控制
   ========================================================================== */
function initMotionControls() {
  const btn = document.getElementById("motion-toggle");

  function syncMotionUI() {
    document.documentElement.classList.toggle("motion-paused", state.motionPaused);
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(state.motionPaused));
    btn.setAttribute("aria-label", state.motionPaused ? "恢复动效" : "暂停动效");
    const pauseIcon = btn.querySelector(".icon-when-playing");
    const playIcon = btn.querySelector(".icon-when-paused");
    if (pauseIcon) pauseIcon.toggleAttribute("hidden", state.motionPaused);
    if (playIcon) playIcon.toggleAttribute("hidden", !state.motionPaused);
  }

  syncMotionUI();

  btn?.addEventListener("click", () => {
    state.motionPaused = !state.motionPaused;
    syncMotionUI();
    window.dispatchEvent(new CustomEvent("qingsong:motion", { detail: state.motionPaused }));
  });

  reducedMotionQuery.addEventListener?.("change", (e) => {
    state.motionPaused = e.matches;
    syncMotionUI();
    window.dispatchEvent(new CustomEvent("qingsong:motion", { detail: state.motionPaused }));
  });

  document.addEventListener("visibilitychange", () => {
    state.docHidden = document.hidden;
    window.dispatchEvent(new CustomEvent("qingsong:motion", { detail: !isMotionActive() }));
  });
}

/* ==========================================================================
   2. 顶栏动效（双 IO 哨兵 24px 回差 + 星夜玻璃 + 分区导航高亮）
   ========================================================================== */
function initSiteHeader() {
  const header = document.getElementById("top");
  const sentinel = document.getElementById("hero-header-sentinel");
  const navStudent = document.querySelector('[data-nav-target="student"]');
  const navTeacher = document.querySelector('[data-nav-target="teacher"]');
  if (!header || !sentinel) return;

  let expanded = false;
  let expandAnimTimer = 0;

  function setExpanded(next, allowTimeline = true) {
    if (expanded === next) return;
    expanded = next;
    header.dataset.expanded = String(next);
    window.clearTimeout(expandAnimTimer);
    header.classList.remove("is-animating-expand");

    if (next && allowTimeline && isMotionActive()) {
      void header.offsetWidth;
      header.classList.add("is-animating-expand");
      expandAnimTimer = window.setTimeout(() => {
        header.classList.remove("is-animating-expand");
      }, 420);
    }
  }

  // 下滑到 Hero 底部与首屏顶栏(72px)相接处即展开，回滚再上移 24px 才收起（24px 回差，零闪烁）
  const ioExpand = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (!entry.isIntersecting && entry.boundingClientRect.top < 0) {
        setExpanded(true, true);
      }
    },
    { rootMargin: "-12px 0px 0px 0px", threshold: 0 }
  );

  // 上滚高出展开临界点 24px 后才收起
  const ioCollapse = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (entry.isIntersecting) {
        setExpanded(false, false);
      }
    },
    { rootMargin: "-36px 0px 0px 0px", threshold: 0 }
  );

  ioExpand.observe(sentinel);
  ioCollapse.observe(sentinel);

  // 导航下划线高亮（rootMargin: -45% 0px -50% 0px；S2-S4 归学生端，S5-S6 归教师端）
  const sectionRoles = new Map([
    ["hero", ""],
    ["town", "student"],
    ["friends", "student"],
    ["ai-helper", "student"],
    ["starry", "teacher"],
    ["teacher", "teacher"],
    ["join", ""],
  ]);

  function setNavHighlight(role) {
    navStudent?.classList.toggle("is-active", role === "student");
    navTeacher?.classList.toggle("is-active", role === "teacher");
  }

  const ioNav = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const role = sectionRoles.get(entry.target.id) ?? "";
          setNavHighlight(role);
        }
      }
    },
    { rootMargin: "-45% 0px -50% 0px", threshold: 0 }
  );

  for (const id of sectionRoles.keys()) {
    const el = document.getElementById(id);
    if (el) ioNav.observe(el);
  }

  // 锚点跳转：减去展开态顶栏高度，减弱动效时直接跳转
  function scrollToSection(targetId, e) {
    const target = document.getElementById(targetId);
    if (!target) return;
    e.preventDefault();
    const expH = window.innerWidth >= 2240 ? 68 : 60;
    const top = targetId === "hero"
      ? 0
      : Math.max(0, target.getBoundingClientRect().top + window.scrollY - expH + 2);
    window.scrollTo({
      top,
      behavior: state.motionPaused ? "auto" : "smooth",
    });
  }

  navStudent?.addEventListener("click", (e) => scrollToSection("town", e));
  navTeacher?.addEventListener("click", (e) => scrollToSection("teacher", e));
  document.querySelector(".brand-link")?.addEventListener("click", (e) => scrollToSection("hero", e));
  document.getElementById("hero-scroll-cue")?.addEventListener("click", (e) => scrollToSection("town", e));
}

/* ==========================================================================
   3. Hero 四模式视口几何引擎 + 标题自动排版（4.2 & 4.6）
   ========================================================================== */
function initHeroStageEngine() {
  const hero = document.getElementById("hero");
  const heroCopy = document.getElementById("hero-copy");
  if (!hero || !heroCopy) return;

  function computeHeroLayout() {
    const W = hero.clientWidth || window.innerWidth;
    const H = hero.clientHeight || window.innerHeight;
    if (!W || !H) return;

    const r = W / H;
    let mode = "A";
    let s = 1;
    let stageW = 1920;
    let stageH = 1080;
    let stageX = 0;
    let stageY = 0;

    if (r > 2.067) {
      // B 带鱼屏（21:9、32:9）：顶部裁 8%，底部裁 6%，两侧镜像瓦片无缝延展
      mode = "B";
      stageH = H / 0.86;
      stageW = stageH * (16 / 9);
      s = stageH / 1080;
      stageX = (W - stageW) / 2;
      stageY = -0.08 * stageH;
    } else if (r >= 1.458) {
      // A 标准宽屏：比 16:9 宽时多出高度 57% 从顶裁、43% 从底裁；更窄时左右各裁一半
      mode = "A";
      s = Math.max(W / 1920, H / 1080);
      stageW = 1920 * s;
      stageH = 1080 * s;
      stageX = (W - stageW) / 2;
      stageY = stageH > H ? -0.57 * (stageH - H) : 0;
    } else if (r >= 1.0) {
      // C 偏方屏（4:3 等）：左右各裁 9%，贴底，上方天幕延展片补满
      mode = "C";
      stageW = W / 0.82;
      stageH = stageW * (9 / 16);
      s = stageH / 1080;
      stageX = (W - stageW) / 2;
      stageY = H - stageH;
    } else {
      // D 竖屏手机：s = W/900，以 x=960 为中心展示 x 510-1410，贴底，上方天幕延展片
      mode = "D";
      s = W / 900;
      stageW = 1920 * s;
      stageH = 1080 * s;
      stageX = (W - stageW) / 2;
      stageY = H - stageH;
    }

    // 整数像素对齐，消除瓦片与原图框之间的亚像素接缝
    const iStageW = Math.round(stageW);
    const iStageH = Math.round(stageH);
    const iStageX = Math.round(stageX);
    const iStageY = Math.round(stageY);
    const effS = iStageH / 1080;
    const tileW = Math.max(1, Math.round(320 * effS));

    state.heroScale = effS;
    hero.dataset.heroMode = mode;
    hero.style.setProperty("--stage-w", `${iStageW}px`);
    hero.style.setProperty("--stage-h", `${iStageH}px`);
    hero.style.setProperty("--stage-x", `${iStageX}px`);
    hero.style.setProperty("--stage-y", `${iStageY}px`);
    hero.style.setProperty("--s", effS.toFixed(5));
    hero.style.setProperty("--tile-w", `${tileW}px`);

    // 4.6 标题自动排版：顶栏高度+16px 至 旗杆顶(y=36.1%)-24px 之间垂直居中，水平对准太阳圆心(x=962)
    const hdrH = W >= 2240 ? 80 : 72;
    const availTop = hdrH + 16;
    const roofY = iStageY + 0.361 * iStageH;
    const availBottom = roofY - 24;
    const availH = Math.max(72, availBottom - availTop);

    const titleS = W < 768 ? Math.max(effS, 0.52) : effS;
    const sunCenterX = iStageX + (962 / 1920) * iStageW;
    const sunOffsetX = Math.round(sunCenterX - W / 2);

    hero.style.setProperty("--title-s", titleS.toFixed(5));
    hero.style.setProperty("--title-top", `${Math.round(availTop)}px`);
    hero.style.setProperty("--title-avail-h", `${Math.round(availH)}px`);
    hero.style.setProperty("--sun-offset-x", `${sunOffsetX}px`);

    // 读取未缩放自然高度（offsetHeight 不受 transform: scale 影响），精确计算 --title-k
    const naturalH = Math.max(1, heroCopy.offsetHeight || 290 * titleS);
    let k = clamp(availH / naturalH, 0.72, 1);
    if (naturalH * k > availH) {
      k = availH / naturalH;
    }
    hero.style.setProperty("--title-k", k.toFixed(4));
  }

  computeHeroLayout();

  const ro = new ResizeObserver(() => {
    computeHeroLayout();
  });
  ro.observe(hero);

  if (document.fonts?.ready) {
    document.fonts.ready.then(computeHeroLayout).catch(() => {});
  }
}

/* ==========================================================================
   4. Hero 视差、全宽落樱 Canvas、底部提示与广场彩蛋精灵
   ========================================================================== */
function initHeroParallaxAndSakura() {
  const hero = document.getElementById("hero");
  const canvas = document.getElementById("sakura-canvas");
  const scrollCue = document.getElementById("hero-scroll-cue");
  const layers = [...document.querySelectorAll(".hero-layer")];
  if (!hero || !canvas) return;

  const ctx = canvas.getContext("2d");
  let heroVisible = true;
  let targetMX = 0;
  let targetMY = 0;
  let curMX = 0;
  let curMY = 0;
  let rafId = 0;

  hero.addEventListener(
    "pointermove",
    (e) => {
      if (!isMotionActive()) return;
      const rect = hero.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      targetMX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      targetMY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    },
    { passive: true }
  );

  hero.addEventListener("pointerleave", () => {
    targetMX = 0;
    targetMY = 0;
  });

  // 落樱粒子铺满整个 Hero 全宽
  const petalColors = ["#f7b9c7", "#ffdce4", "#ec97ad", "#fff2f5"];
  let petals = [];

  function makePetal(w, h, randomY = true) {
    return {
      x: Math.random() * w,
      y: randomY ? Math.random() * h : -10,
      size: Math.random() > 0.45 ? 3 : 2,
      vx: -0.3 - Math.random() * 0.42,
      vy: 0.44 + Math.random() * 0.56,
      sway: 0.35 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
      color: petalColors[Math.floor(Math.random() * petalColors.length)],
      alpha: 0.62 + Math.random() * 0.34,
    };
  }

  function resizeSakuraCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = hero.clientWidth || window.innerWidth;
    const h = hero.clientHeight || window.innerHeight;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = clamp(Math.round(w / 48), 16, 84);
    if (Math.abs(petals.length - count) > 4) {
      petals = Array.from({ length: count }, () => makePetal(w, h, true));
    }
  }

  resizeSakuraCanvas();
  const canvasRO = new ResizeObserver(resizeSakuraCanvas);
  canvasRO.observe(hero);

  function resetParallax() {
    for (const layer of layers) {
      layer.style.setProperty("--px", "0px");
      layer.style.setProperty("--py", "0px");
    }
  }

  function syncScrollCue() {
    if (!scrollCue) return;
    scrollCue.classList.toggle("is-hidden", window.scrollY > 40);
  }

  window.addEventListener("scroll", syncScrollCue, { passive: true });
  syncScrollCue();

  function tick(ts) {
    if (!heroVisible || !isMotionActive()) {
      rafId = 0;
      return;
    }

    curMX = lerp(curMX, targetMX, 0.085);
    curMY = lerp(curMY, targetMY, 0.085);

    const dpr = window.devicePixelRatio || 1;
    const snap = (val) => Math.round(val * dpr) / dpr;
    const s = state.heroScale || 1;
    const scrollY = clamp(window.scrollY, 0, hero.clientHeight);

    for (const layer of layers) {
      const depth = parseFloat(layer.dataset.depth || "0");
      const scrollRate = parseFloat(layer.dataset.scroll || "0");
      const px = snap(-curMX * 14 * s * depth);
      const py = snap(-curMY * 7 * s * depth + scrollY * scrollRate);
      layer.style.setProperty("--px", `${px}px`);
      layer.style.setProperty("--py", `${py}px`);
    }

    const w = hero.clientWidth;
    const h = hero.clientHeight;
    ctx.clearRect(0, 0, w, h);
    const t = ts * 0.0014;
    const pScale = clamp(s, 0.85, 1.75);

    for (const p of petals) {
      p.x += (p.vx + Math.sin(t + p.phase) * p.sway) * pScale;
      p.y += p.vy * pScale;
      if (p.y > h + 10) {
        p.y = -8;
        p.x = Math.random() * (w + 100);
      }
      if (p.x < -12) {
        p.x = w + 10;
      }
      const sz = Math.max(2, Math.round(p.size * pScale));
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), sz, sz);
    }
    ctx.globalAlpha = 1;

    rafId = requestAnimationFrame(tick);
  }

  function syncLoop() {
    if (heroVisible && isMotionActive()) {
      if (!rafId) rafId = requestAnimationFrame(tick);
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  const ioHero = new IntersectionObserver(
    (entries) => {
      heroVisible = entries[0]?.isIntersecting ?? true;
      syncLoop();
    },
    { threshold: 0.01 }
  );
  ioHero.observe(hero);

  window.addEventListener("qingsong:motion", () => {
    if (state.motionPaused) {
      resetParallax();
      ctx.clearRect(0, 0, hero.clientWidth, hero.clientHeight);
    }
    syncLoop();
  });

  syncLoop();
}

function initHeroPlazaActors() {
  const bubble = document.getElementById("plaza-bubble");
  const bubbleText = document.getElementById("plaza-bubble-text");
  const wellBtn = document.getElementById("hero-well");
  const heroBtn = document.getElementById("hero-player");
  const heroSprite = document.getElementById("hero-player-sprite");
  const catBtn = document.getElementById("hero-cat");
  const catSprite = document.getElementById("hero-cat-sprite");
  const birdBtn = document.getElementById("hero-bird");
  const birdSprite = document.getElementById("hero-bird-sprite");
  const bunnyBtn = document.getElementById("hero-bunny");

  let bubbleTimer = 0;

  // 空闲预热橘猫与蓝鸟动画图，避免首次切换闪烁
  window.setTimeout(() => {
    [catImage, birdImage].forEach((src) => {
      const img = new Image();
      img.src = src;
    });
  }, 240);

  function closePlazaBubble() {
    window.clearTimeout(bubbleTimer);
    if (bubble) bubble.hidden = true;
    releaseExclusiveBubble(closePlazaBubble);
  }

  function openPlazaBubble(text, leftPct, bottomPct) {
    if (!bubble || !bubbleText) return;
    claimExclusiveBubble(closePlazaBubble);
    bubbleText.textContent = text;
    bubble.style.left = `${clamp(leftPct, 20, 80)}%`;
    bubble.style.bottom = `${clamp(bottomPct, 24, 58)}%`;
    bubble.hidden = false;
    bubble.style.animation = "none";
    void bubble.offsetWidth;
    bubble.style.animation = "";

    window.clearTimeout(bubbleTimer);
    // 严格按蓝图：2.8 秒后自动收起
    bubbleTimer = window.setTimeout(() => {
      closePlazaBubble();
    }, 2800);
  }

  // 主角轻踏步 [0, 1, 2, 1]
  const walkCols = ["0%", "50%", "100%", "50%"];
  let heroFrame = 0;
  window.setInterval(() => {
    if (!heroSprite) return;
    if (!isMotionActive()) {
      heroSprite.style.backgroundPosition = "50% 0%";
      return;
    }
    heroFrame = (heroFrame + 1) % walkCols.length;
    heroSprite.style.backgroundPosition = `${walkCols[heroFrame]} 0%`;
  }, 190);

  // 主角彩蛋气泡
  heroBtn?.addEventListener("click", () => {
    openPlazaBubble("今天先去图书馆听课，再去实验室写代码。", 55.0, 29.5);
  });

  // 许愿井彩蛋气泡 + 水波
  wellBtn?.addEventListener("click", () => {
    if (isMotionActive()) {
      wellBtn.classList.remove("is-rippling");
      void wellBtn.offsetWidth;
      wellBtn.classList.add("is-rippling");
    }
    openPlazaBubble("许个愿：这章一次过。", 44.8, 39.5);
  });

  // 橘猫彩蛋气泡 + Lucide heart 飘出
  let catSleepTimer = 0;
  let catFrameTimer = 0;
  let catCol = 0;

  function sleepCat() {
    if (!catBtn || !catSprite) return;
    window.clearInterval(catFrameTimer);
    catBtn.classList.remove("is-awake");
    catSprite.classList.remove("sprite-cat-awake");
    catSprite.classList.add("sprite-cat-sleep");
    catSprite.style.backgroundPosition = "0% 0%";
  }

  function wakeCat(showBubble) {
    if (!catBtn || !catSprite) return;
    catBtn.classList.add("is-awake");
    catSprite.classList.remove("sprite-cat-sleep");
    catSprite.classList.add("sprite-cat-awake");
    window.clearInterval(catFrameTimer);
    catFrameTimer = window.setInterval(() => {
      if (!isMotionActive()) return;
      catCol = (catCol + 1) % walkCols.length;
      catSprite.style.backgroundPosition = `${walkCols[catCol]} 0%`;
    }, 240);

    if (showBubble) {
      openPlazaBubble("呼噜……", 62.1, 26.5);
    }

    window.clearTimeout(catSleepTimer);
    catSleepTimer = window.setTimeout(sleepCat, 2800);
  }

  catBtn?.addEventListener("mouseenter", () => wakeCat(false));
  catBtn?.addEventListener("click", () => wakeCat(true));

  // 小鸟：只做动作，不出字
  let birdFlying = false;
  window.setInterval(() => {
    if (!birdSprite || birdFlying || !isMotionActive()) return;
    if (Math.random() < 0.42) {
      birdSprite.classList.toggle("face-left");
    }
  }, 2600);

  birdBtn?.addEventListener("click", () => {
    if (!birdBtn || !birdSprite || birdFlying) return;
    if (!isMotionActive()) {
      birdSprite.classList.toggle("face-left");
      return;
    }
    birdFlying = true;
    birdSprite.classList.remove("sprite-bird-stand", "face-left");
    birdSprite.classList.add("sprite-bird-fly");

    let flap = 0;
    let flyRow = "66.6667%";
    const flapTimer = window.setInterval(() => {
      flap = (flap + 1) % 3;
      birdSprite.style.backgroundPosition = `${flap * 50}% ${flyRow}`;
    }, 105);

    birdBtn.style.transform = "translate(115%, -290%)";
    window.setTimeout(() => {
      flyRow = "33.3333%";
      birdBtn.style.transform = "translateX(-50%)";
    }, 940);

    window.setTimeout(() => {
      window.clearInterval(flapTimer);
      birdSprite.classList.remove("sprite-bird-fly");
      birdSprite.classList.add("sprite-bird-stand");
      birdSprite.style.backgroundPosition = "";
      birdBtn.style.transform = "";
      birdFlying = false;
    }, 1900);
  });

  // 小白兔：只做动作，不出字
  function hopBunny() {
    if (!bunnyBtn || !isMotionActive()) return;
    bunnyBtn.classList.remove("is-hopping");
    void bunnyBtn.offsetWidth;
    bunnyBtn.classList.add("is-hopping");
  }

  window.setInterval(() => {
    if (isMotionActive() && Math.random() < 0.5) hopBunny();
  }, 4400);

  bunnyBtn?.addEventListener("click", () => {
    hopBunny();
    window.setTimeout(hopBunny, 300);
  });
}

/* ==========================================================================
   5. S2 小镇：昼 / 昏 / 夜交叉淡入（入屏 40% 播放、离屏暂停）+ 五章胶片条
   ========================================================================== */
function initTownSection() {
  const showcase = document.getElementById("town-showcase");
  const slides = [...document.querySelectorAll("[data-town-slide]")];
  const filmCards = [...document.querySelectorAll(".filmstrip-card")];

  if (showcase && slides.length > 1) {
    let idx = 0;
    let inView = false;
    let timerId = 0;

    const showSlide = (nextIdx) => {
      idx = (nextIdx + slides.length) % slides.length;
      slides.forEach((s, i) => s.classList.toggle("is-active", i === idx));
    };

    const syncSlideshow = () => {
      window.clearInterval(timerId);
      timerId = 0;
      if (inView && isMotionActive()) {
        timerId = window.setInterval(() => {
          showSlide(idx + 1);
        }, 4000);
      }
    };

    const ioTown = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? false;
        syncSlideshow();
      },
      { threshold: 0.4 }
    );
    ioTown.observe(showcase);

    window.addEventListener("qingsong:motion", syncSlideshow);
  }

  // 胶片条：悬停由 CSS 处理，点击/触屏切换夜晚版
  filmCards.forEach((card) => {
    card.addEventListener("click", () => {
      const next = !card.classList.contains("is-night");
      card.classList.toggle("is-night", next);
      card.setAttribute("aria-pressed", String(next));
    });
  });
}

/* ==========================================================================
   6. S3 四位伙伴：悬停 0.5s 踏步 + 点击逐字纸质气泡（全页互斥）
   ========================================================================== */
function initFriendsSection() {
  const cards = [...document.querySelectorAll("[data-friend-card]")];
  if (!cards.length) return;

  const finePointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  const stepSeq = ["0%", "50%", "100%", "50%"];
  let openCard = null;
  let typeTimer = 0;

  function closeOpenCard() {
    window.clearInterval(typeTimer);
    if (!openCard) return;
    openCard.setAttribute("aria-expanded", "false");
    const bubble = openCard.querySelector(".friend-bubble");
    if (bubble) {
      bubble.hidden = true;
      bubble.textContent = "";
    }
    openCard = null;
    releaseExclusiveBubble(closeOpenCard);
  }

  cards.forEach((card) => {
    const sprite = card.querySelector("[data-card-sprite]");
    const bubble = card.querySelector(".friend-bubble");
    const line = card.dataset.line || "";
    let stepTimer = 0;

    // 悬停角色原地踏步 [0,1,2,1]，8fps（125ms/帧），播 0.5 秒
    card.addEventListener("mouseenter", () => {
      if (!finePointerQuery.matches || !isMotionActive() || !sprite) return;
      window.clearInterval(stepTimer);
      let stepIdx = 0;
      sprite.style.backgroundPosition = `${stepSeq[0]} 0%`;
      stepTimer = window.setInterval(() => {
        stepIdx += 1;
        if (stepIdx >= stepSeq.length) {
          window.clearInterval(stepTimer);
          sprite.style.backgroundPosition = "50% 0%";
          return;
        }
        sprite.style.backgroundPosition = `${stepSeq[stepIdx]} 0%`;
      }, 125);
    });

    card.addEventListener("mouseleave", () => {
      window.clearInterval(stepTimer);
      if (sprite) sprite.style.backgroundPosition = "50% 0%";
    });

    // 点击 / 回车：开启或关闭角色台词气泡
    card.addEventListener("click", () => {
      if (openCard === card) {
        closeOpenCard();
        return;
      }

      closeOpenCard();
      claimExclusiveBubble(closeOpenCard);
      openCard = card;
      card.setAttribute("aria-expanded", "true");
      if (!bubble) return;

      bubble.hidden = false;
      if (!isMotionActive()) {
        bubble.textContent = line;
        return;
      }

      bubble.textContent = "";
      let charIdx = 0;
      typeTimer = window.setInterval(() => {
        charIdx += 1;
        bubble.textContent = line.slice(0, charIdx);
        if (charIdx >= line.length) {
          window.clearInterval(typeTimer);
        }
      }, 28);
    });
  });

  window.addEventListener("qingsong:motion", () => {
    if (state.motionPaused && openCard) {
      window.clearInterval(typeTimer);
      const bubble = openCard.querySelector(".friend-bubble");
      if (bubble) bubble.textContent = openCard.dataset.line || "";
    }
  });
}

/* ==========================================================================
   7. S4 AI 助教：入屏 50% 播放一次（学生气泡 -> 600ms 三圆点 -> 教练逐字回答）
   ========================================================================== */
function initAiHelperSection() {
  const demoWin = document.getElementById("ai-demo-window");
  const studentMsg = document.getElementById("ai-msg-student");
  const typingMsg = document.getElementById("ai-msg-typing");
  const coachMsg = document.getElementById("ai-msg-coach");
  const coachText = document.getElementById("ai-coach-text");
  if (!demoWin || !studentMsg || !typingMsg || !coachMsg || !coachText) return;

  const fullAnswer = coachText.dataset.fullAnswer || "";
  let hasPlayed = false;
  let timers = [];
  let typeInterval = 0;

  function clearTimers() {
    timers.forEach((id) => window.clearTimeout(id));
    timers = [];
    window.clearInterval(typeInterval);
  }

  function showFinalInstant() {
    clearTimers();
    hasPlayed = true;
    studentMsg.classList.add("is-shown");
    typingMsg.hidden = true;
    typingMsg.classList.remove("is-shown");
    coachMsg.hidden = false;
    coachMsg.classList.add("is-shown");
    coachText.textContent = fullAnswer;
  }

  function playSequenceOnce() {
    if (hasPlayed) return;
    if (!isMotionActive()) {
      showFinalInstant();
      return;
    }

    hasPlayed = true;
    studentMsg.classList.add("is-shown");

    timers.push(
      window.setTimeout(() => {
        typingMsg.hidden = false;
        void typingMsg.offsetWidth;
        typingMsg.classList.add("is-shown");
      }, 220)
    );

    timers.push(
      window.setTimeout(() => {
        typingMsg.classList.remove("is-shown");
        typingMsg.hidden = true;
        coachMsg.hidden = false;
        void coachMsg.offsetWidth;
        coachMsg.classList.add("is-shown");

        coachText.textContent = "";
        let i = 0;
        typeInterval = window.setInterval(() => {
          i += 1;
          coachText.textContent = fullAnswer.slice(0, i);
          if (i >= fullAnswer.length) {
            window.clearInterval(typeInterval);
          }
        }, 24);
      }, 820)
    );
  }

  if (state.motionPaused) {
    showFinalInstant();
  }

  const ioAi = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting) {
        playSequenceOnce();
        ioAi.disconnect();
      }
    },
    { threshold: 0.5 }
  );
  ioAi.observe(demoWin);

  window.addEventListener("qingsong:motion", () => {
    if (state.motionPaused) {
      showFinalInstant();
    }
  });
}

/* ==========================================================================
   8. S5 星夜转场：星空 Canvas + 6 大节点星图 + 滚动三段推进
   ========================================================================== */
function initStarrySection() {
  const section = document.getElementById("starry");
  const starCanvas = document.getElementById("starfield-canvas");
  const edgesGroup = document.getElementById("constellation-edges");
  const nodesGroup = document.getElementById("constellation-nodes");
  const stage = document.getElementById("constellation-stage");
  const horizon = document.getElementById("starry-horizon");
  const dawnWash = document.getElementById("starry-dawn-wash");
  const goldDropFill = document.getElementById("starry-gold-drop-fill");
  const lineEls = [...document.querySelectorAll("[data-starry-line]")];
  if (!section || !starCanvas || !edgesGroup || !nodesGroup) return;

  const ns = "http://www.w3.org/2000/svg";

  // 中心 Python 基础 + 第一圈 变量 / 判断 / 循环 / 列表 / 函数（开放式上夹角，0 连线穿字）
  const nodes = [
    { id: "base", label: "Python 基础", x: 380, y: 214, dx: 0,   dy: -24, anchor: "middle", center: true,  at: 0.03 },
    { id: "var",  label: "变量",        x: 236, y: 108, dx: -16, dy: 5,   anchor: "end",    center: false, at: 0.08 },
    { id: "cond", label: "判断",        x: 524, y: 108, dx: 16,  dy: 5,   anchor: "start",  center: false, at: 0.13 },
    { id: "loop", label: "循环",        x: 568, y: 256, dx: 16,  dy: 5,   anchor: "start",  center: false, at: 0.18 },
    { id: "func", label: "函数",        x: 380, y: 356, dx: 0,   dy: 28,  anchor: "middle", center: false, at: 0.23 },
    { id: "list", label: "列表",        x: 192, y: 256, dx: -16, dy: 5,   anchor: "end",    center: false, at: 0.28 },
  ];

  const links = [
    ["base", "var",  0.35],
    ["base", "cond", 0.39],
    ["base", "loop", 0.43],
    ["base", "func", 0.47],
    ["base", "list", 0.51],
    ["var",  "cond", 0.54],
    ["cond", "loop", 0.57],
    ["loop", "func", 0.60],
    ["func", "list", 0.63],
    ["list", "var",  0.66],
  ];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edgeItems = [];
  const nodeItems = [];

  for (const [fromId, toId, startAt] of links) {
    const a = nodeMap.get(fromId);
    const b = nodeMap.get(toId);
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", String(a.x));
    line.setAttribute("y1", String(a.y));
    line.setAttribute("x2", String(b.x));
    line.setAttribute("y2", String(b.y));
    line.setAttribute("stroke-width", "1.75");
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    line.style.strokeDasharray = len.toFixed(1);
    line.style.strokeDashoffset = len.toFixed(1);
    edgesGroup.appendChild(line);
    edgeItems.push({ el: line, len, startAt });
  }

  for (const n of nodes) {
    const g = document.createElementNS(ns, "g");
    g.setAttribute("class", "star-node-group");

    const halo = document.createElementNS(ns, "circle");
    halo.setAttribute("class", "star-node-halo");
    halo.setAttribute("cx", String(n.x));
    halo.setAttribute("cy", String(n.y));
    halo.setAttribute("r", n.center ? "30" : "22");
    halo.setAttribute("fill", "url(#starNodeHalo)");

    const core = document.createElementNS(ns, "circle");
    core.setAttribute("cx", String(n.x));
    core.setAttribute("cy", String(n.y));
    core.setAttribute("r", n.center ? "7.5" : "5.5");
    core.setAttribute("fill", n.center ? "#FFF4D2" : "#D9A84E");

    const text = document.createElementNS(ns, "text");
    text.setAttribute("class", n.center ? "star-node-label is-center" : "star-node-label");
    text.setAttribute("x", String(n.x + n.dx));
    text.setAttribute("y", String(n.y + n.dy));
    text.setAttribute("text-anchor", n.anchor);
    text.textContent = n.label;

    g.append(halo, core, text);
    nodesGroup.appendChild(g);
    nodeItems.push({ el: g, at: n.at });
  }

  function applyProgress(rawP) {
    if (state.motionPaused) {
      nodeItems.forEach(({ el }) => {
        el.style.opacity = "1";
      });
      edgeItems.forEach(({ el }) => {
        el.style.strokeDashoffset = "0";
      });
      if (stage) stage.style.transform = "scale(1)";
      if (dawnWash) dawnWash.style.opacity = "0.28";
      if (goldDropFill) goldDropFill.style.transform = "scaleY(1)";
      if (horizon) horizon.style.opacity = "0.45";
      return;
    }

    const p = clamp(rawP, 0, 1);

    // 0-35%: 星星浮现，显示第 1 句
    nodeItems.forEach(({ el, at }) => {
      const alpha = clamp((p - at + 0.08) / 0.14, 0.12, 1);
      el.style.opacity = alpha.toFixed(3);
    });

    // 35-70%: 连线逐条画出，切第 2 句
    edgeItems.forEach(({ el, len, startAt }) => {
      const draw = clamp((p - startAt) / 0.12, 0, 1);
      el.style.strokeDashoffset = (len * (1 - draw)).toFixed(1);
    });

    // 三句切换：0-35% -> 0，35-70% -> 1，70-100% -> 2
    const activeLineIdx = p < 0.35 ? 0 : p < 0.70 ? 1 : 2;
    lineEls.forEach((el, idx) => {
      el.classList.toggle("is-current", idx === activeLineIdx);
    });

    // 70-100%: 星图略微缩小，金线向下画进 S6，底部晨白淡入
    const tail = clamp((p - 0.70) / 0.30, 0, 1);
    if (stage) {
      const sc = lerp(1, 0.92, tail);
      stage.style.transform = `scale(${sc.toFixed(3)})`;
    }
    if (goldDropFill) {
      goldDropFill.style.transform = `scaleY(${tail.toFixed(3)})`;
    }
    if (dawnWash) {
      dawnWash.style.opacity = tail.toFixed(3);
    }
    if (horizon) {
      horizon.style.opacity = lerp(0.56, 0.14, clamp(p / 0.78, 0, 1)).toFixed(3);
    }
  }

  const headerEl = document.getElementById("top");

  function updateOnScroll() {
    const rect = section.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const hdrH = window.innerWidth >= 2240 ? 68 : 60;
    if (headerEl) {
      const inNightZone = rect.top <= hdrH * 0.5 && rect.bottom >= hdrH + vh * 0.18;
      headerEl.dataset.surface = inNightZone ? "night" : "day";
    }
    const scrollable = Math.max(1, section.offsetHeight - vh);
    const p = clamp(-rect.top / scrollable, 0, 1);
    applyProgress(p);
  }

  window.addEventListener("scroll", updateOnScroll, { passive: true });
  window.addEventListener("resize", updateOnScroll);
  updateOnScroll();

  // 全宽星空微光 Canvas
  const ctx = starCanvas.getContext("2d");
  let stars = [];
  let starryVisible = false;
  let starRaf = 0;

  function resizeStarCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = starCanvas.clientWidth || window.innerWidth;
    const h = starCanvas.clientHeight || window.innerHeight;
    starCanvas.width = Math.max(1, Math.floor(w * dpr));
    starCanvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = clamp(Math.round((w * h) / 18000), 48, 220);
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h * 0.84,
      r: Math.random() > 0.76 ? 1.6 : 1.05,
      base: 0.25 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
      warm: Math.random() > 0.65,
    }));
    drawStarsStatic();
  }

  function drawStarsStatic(t = 0) {
    const w = starCanvas.clientWidth || window.innerWidth;
    const h = starCanvas.clientHeight || window.innerHeight;
    ctx.clearRect(0, 0, w, h);
    for (const st of stars) {
      const twinkle = isMotionActive() ? Math.sin(t + st.phase) * 0.22 : 0;
      ctx.globalAlpha = clamp(st.base + twinkle, 0.1, 0.95);
      ctx.fillStyle = st.warm ? "#FFE9B5" : "#DCE7FF";
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tickStars(ts) {
    if (!starryVisible || !isMotionActive()) {
      starRaf = 0;
      return;
    }
    drawStarsStatic(ts * 0.0018);
    starRaf = requestAnimationFrame(tickStars);
  }

  function syncStarsLoop() {
    if (starryVisible && isMotionActive()) {
      if (!starRaf) starRaf = requestAnimationFrame(tickStars);
    } else {
      if (starRaf) {
        cancelAnimationFrame(starRaf);
        starRaf = 0;
      }
      drawStarsStatic(0);
    }
  }

  resizeStarCanvas();
  const starRO = new ResizeObserver(resizeStarCanvas);
  starRO.observe(starCanvas);

  const ioStarry = new IntersectionObserver(
    (entries) => {
      starryVisible = entries[0]?.isIntersecting ?? false;
      syncStarsLoop();
    },
    { threshold: 0.02 }
  );
  ioStarry.observe(section);

  window.addEventListener("qingsong:motion", () => {
    updateOnScroll();
    syncStarsLoop();
  });
}

/* ==========================================================================
   9. S6 教师端：首次入屏 40% 依次点亮 + 「再看一遍」幽灵按钮
   ========================================================================== */
function initTeacherPipeline() {
  const pipeline = document.getElementById("teacher-pipeline");
  const forkPaths = [...document.querySelectorAll(".fork-path")];
  const mergePaths = [...document.querySelectorAll(".merge-path")];
  const miniEdges = [...document.querySelectorAll(".mini-kg-edge")];
  const outputCards = [...document.querySelectorAll(".output-card")];
  const townCard = document.getElementById("town-dest-card");
  const pins = [...document.querySelectorAll(".venue-pin")].sort(
    (a, b) => Number(a.dataset.pinIdx) - Number(b.dataset.pinIdx)
  );
  const replayBtn = document.getElementById("teacher-replay-btn");
  if (!pipeline) return;

  let timers = [];
  let hasPlayedOnce = false;

  function clearAllTimers() {
    timers.forEach((id) => window.clearTimeout(id));
    timers = [];
  }

  function prepPath(pathEl) {
    const len = typeof pathEl.getTotalLength === "function" ? Math.max(1, pathEl.getTotalLength()) : 260;
    pathEl.dataset.len = len.toFixed(1);
    pathEl.style.transition = "none";
    pathEl.style.strokeDasharray = len.toFixed(1);
    pathEl.style.strokeDashoffset = len.toFixed(1);
  }

  function revealPath(pathEl, durationMs) {
    const len = pathEl.dataset.len || "260";
    pathEl.style.strokeDasharray = len;
    if (durationMs <= 0) {
      pathEl.style.transition = "none";
      pathEl.style.strokeDashoffset = "0";
      return;
    }
    void pathEl.getBoundingClientRect();
    pathEl.style.transition = `stroke-dashoffset ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
    pathEl.style.strokeDashoffset = "0";
  }

  function setCompleteState() {
    clearAllTimers();
    pipeline.classList.add("is-step-ppt");
    pipeline.classList.remove("is-pulsing-ppt");
    [...forkPaths, ...mergePaths, ...miniEdges].forEach((p) => {
      prepPath(p);
      revealPath(p, 0);
    });
    outputCards.forEach((c) => c.classList.add("is-lit"));
    townCard?.classList.add("is-lit");
    pins.forEach((pin) => pin.classList.add("is-popped"));
    if (replayBtn) replayBtn.hidden = false;
  }

  function resetPipeline() {
    clearAllTimers();
    pipeline.classList.remove("is-step-ppt", "is-pulsing-ppt");
    [...forkPaths, ...mergePaths, ...miniEdges].forEach(prepPath);
    outputCards.forEach((c) => c.classList.remove("is-lit"));
    townCard?.classList.remove("is-lit");
    pins.forEach((pin) => pin.classList.remove("is-popped"));
  }

  function runPipelineSequence() {
    if (!isMotionActive()) {
      setCompleteState();
      return;
    }

    resetPipeline();
    if (replayBtn) replayBtn.hidden = true;

    // 1. PPT 叠卡上抬 8px，file-up 图标脉动一下
    timers.push(
      window.setTimeout(() => {
        pipeline.classList.add("is-step-ppt", "is-pulsing-ppt");
      }, 40)
    );

    // 2. 分叉金线画出（600ms）
    timers.push(
      window.setTimeout(() => {
        forkPaths.forEach((p) => revealPath(p, 600));
      }, 240)
    );

    // 3. 三张产出卡依次点亮（间隔 250ms）
    outputCards.forEach((card, idx) => {
      timers.push(
        window.setTimeout(() => {
          card.classList.add("is-lit");
          if (idx === 0) {
            miniEdges.forEach((edge, eIdx) => {
              timers.push(window.setTimeout(() => revealPath(edge, 320), eIdx * 55));
            });
          }
        }, 760 + idx * 250)
      );
    });

    // 4. 汇合金线画出
    timers.push(
      window.setTimeout(() => {
        mergePaths.forEach((p) => revealPath(p, 520));
      }, 1520)
    );

    // 5. 小镇卡点亮 + 四座场馆依次冒出小图钉
    timers.push(
      window.setTimeout(() => {
        townCard?.classList.add("is-lit");
        pins.forEach((pin, idx) => {
          timers.push(
            window.setTimeout(() => {
              pin.classList.add("is-popped");
            }, 120 + idx * 115)
          );
        });
      }, 1960)
    );

    // 6. 播放完毕，右下角浮现「再看一遍」幽灵按钮
    timers.push(
      window.setTimeout(() => {
        pipeline.classList.remove("is-pulsing-ppt");
        if (replayBtn) replayBtn.hidden = false;
      }, 2560)
    );
  }

  if (state.motionPaused) {
    setCompleteState();
  } else {
    resetPipeline();
  }

  const ioTeacher = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry || !entry.isIntersecting || hasPlayedOnce) return;
      const vh = entry.rootBounds?.height || window.innerHeight;
      const targetSpan = Math.min(entry.boundingClientRect.height, vh);
      if (entry.intersectionRect.height >= targetSpan * 0.4) {
        hasPlayedOnce = true;
        runPipelineSequence();
      }
    },
    { threshold: [0.15, 0.28, 0.4, 0.55] }
  );
  ioTeacher.observe(pipeline);

  replayBtn?.addEventListener("click", () => {
    hasPlayedOnce = true;
    runPipelineSequence();
  });

  window.addEventListener("qingsong:motion", () => {
    if (state.motionPaused) {
      setCompleteState();
    }
  });
}

/* ==========================================================================
   启动入口
   ========================================================================== */
function boot() {
  initMotionControls();
  initHeroStageEngine();
  initSiteHeader();
  initHeroParallaxAndSakura();
  initHeroPlazaActors();
  initTownSection();
  initFriendsSection();
  initAiHelperSection();
  initStarrySection();
  initTeacherPipeline();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
