import type { NextStarRecommendation, TaskKind } from "./chapterTasks";

export type CopyTimePhase = "dawn" | "day" | "dusk" | "night";

export interface CopyContext {
  stage?: {
    hasNext: boolean;
    nextChapterTitle?: string;
    chapterCompleted: boolean;
    remainingRequiredKinds: TaskKind[];
    remainingSummary?: string;
    earnedStars?: number;
    thresholdStars?: number;
    bossUnlocked?: boolean;
    bossTotal?: number;
    bossCompleted?: boolean;
    bossReopenedCount?: number;
    nextStar?: NextStarRecommendation | null;
  };
  phase?: CopyTimePhase;
  raining?: boolean;
  studentName?: string;
  rng?: () => number;
}

export function stageGreeting(
  kind: TaskKind,
  tasks: {
    locked: boolean;
    completed: boolean;
    lock_reason: string | null;
    handed_in?: boolean;
    reopened?: boolean;
    pending_amendment_count?: number;
    stars?: number | null;
    max_stars?: number | null;
  }[],
  ctx: CopyContext,
) {
  const stage = ctx.stage;
  if (kind === "assessment") {
    const reopenedTasks = tasks.filter((t) => t.reopened);
    if (reopenedTasks.length > 0) {
      const pendingCount = reopenedTasks.reduce(
        (sum, t) => sum + (t.pending_amendment_count || 1),
        0,
      );
      return `老师更新了本卷 ${pendingCount} 道题。放心，已答题目已锁卷保留，后续章节星级与解锁均完整无损，进来补答变更题即可。`;
    }
    if (!tasks.length) return "这章没有安排章节考试，攒够星数就能开启后续旅程。";
    if (tasks.every((task) => task.locked)) {
      const missing =
        stage?.thresholdStars != null && stage?.earnedStars != null
          ? Math.max(0, stage.thresholdStars - stage.earnedStars)
          : null;
      const hint = stage?.nextStar?.text ? `建议：${stage.nextStar.text}。` : "";
      return (
        tasks[0]?.lock_reason ||
        (missing != null && missing > 0
          ? `本章还差 ${missing} 颗星才能揭封章节考试。${hint}去各场馆攒够星数再来吧！`
          : "本章星数达到门槛后，再来找我揭封试卷吧。")
      );
    }
    if (tasks.every((task) => task.completed)) {
      return "本章章节考试已经稳稳归档啦！你可以随时回看逐题反馈，或去练习屋无限训练场复盘薄弱点。";
    }
    if (tasks.every((task) => task.completed || task.handed_in)) {
      return "试卷已经锁卷收齐，正在等判题结果出炉。";
    }
    return pickRoleReadyGreeting(kind, ctx);
  }

  if (!tasks.length) {
    if (kind === "objective") {
      return "这章没有布置客观题任务，不过练习屋的「无限训练场」一直开放，想按章节与难度自由刷题随时进！";
    }
    return pickRoleEmptyGreeting(kind, ctx);
  }

  const allMaxStars = tasks.every(
    (task) => (task.stars ?? 0) >= (task.max_stars ?? 3),
  );
  if (allMaxStars) {
    return pickRoleAllDoneGreeting(kind, ctx);
  }
  return pickRoleReadyGreeting(kind, ctx);
}

export function stageDirections(title: string, ctx: CopyContext) {
  const stage = ctx.stage;
  if (!stage) return "";
  if ((stage.bossReopenedCount ?? 0) > 0) {
    return `《${title}》有更新的测验题待补答，请前往镇长考场补答；后续章节星级与解锁进度均完整保留。`;
  }
  if (stage.chapterCompleted) {
    return stage.hasNext
      ? `恭喜，《${title}》已经顺利通关！从听涛小屋门前往东走，东门已经开了，${stage.nextChapterTitle ? `过去就是《${stage.nextChapterTitle}》` : "过去就是下一章"}。想去别的已解锁章节，也可以到广场找传送晶柱。`
      : `恭喜，《${title}》已经顺利通关！走到这里，当前开放的最后一章也收官了。`;
  }
  const earned = stage.earnedStars ?? 0;
  const threshold = stage.thresholdStars ?? 0;
  const bossTotal = stage.bossTotal ?? 0;
  const bossUnlocked = stage.bossUnlocked ?? earned >= threshold;
  const starNote =
    threshold > 0
      ? `当前本章星数 ${earned}/${threshold}★。`
      : "";
  if (bossUnlocked && bossTotal > 0 && !stage.bossCompleted) {
    return `${starNote}星数已达门槛，镇长在考场等你参加本章考试！`;
  }
  if (!bossUnlocked && threshold > earned) {
    const diff = threshold - earned;
    const tip = stage.nextStar?.text ? `下一颗星推荐：${stage.nextStar.text}。` : "";
    return `${starNote}还差 ${diff} 颗星解锁${bossTotal > 0 ? "章节考试" : "下一章"}。${tip}`;
  }
  const labels: Record<TaskKind, string> = {
    reading: "主线课件",
    objective: "客观题练习",
    programming: "编程题练习",
    assessment: "章节考试",
  };
  const summary =
    stage.remainingSummary ||
    stage.remainingRequiredKinds.map((kind) => labels[kind]).join("、");
  if (summary) {
    return `${starNote}本章还需完成：${summary}。`;
  }
  return starNote;
}

const EXISTING_ADDRESS_SUFFIXES = [
  "同学",
  "老师",
  "教授",
  "教练",
  "镇长",
  "馆长",
  "管理员",
  "体验学生",
  "学生",
] as const;

/**
 * Format a raw account display name for in-world spoken greetings.
 * Appends "同学" (with a half-width space after ASCII letters/digits) unless
 * the name is blank or already ends with a role/honorific suffix.
 */
export function formatStudentAddress(rawName?: string): string {
  const trimmed = rawName?.trim() ?? "";
  if (!trimmed) return "";
  if (EXISTING_ADDRESS_SUFFIXES.some((suffix) => trimmed.endsWith(suffix))) {
    return trimmed;
  }
  return /[A-Za-z0-9]$/.test(trimmed) ? `${trimmed} 同学` : `${trimmed}同学`;
}

const lastPickedIndex = new Map<string, number>();

/** Pick a random entry without immediately repeating the previous pick for the same pool. */
export function pickNonRepeating<T>(
  poolKey: string,
  items: readonly T[],
  rng: () => number = Math.random,
): T {
  if (items.length <= 1) return items[0]!;
  const previous = lastPickedIndex.get(poolKey);
  const candidates: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (i !== previous) candidates.push(i);
  }
  const raw = rng();
  const normalized = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const chosen = candidates[Math.floor(normalized * candidates.length)] ?? candidates[0]!;
  lastPickedIndex.set(poolKey, chosen);
  return items[chosen]!;
}

export function resetCopyHistory() {
  lastPickedIndex.clear();
}

export function resolveTimePhase(
  date: Date = new Date(),
  override: "auto" | CopyTimePhase = "auto",
): CopyTimePhase {
  if (override !== "auto") return override;
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour >= 5.25 && hour < 7.75) return "dawn";
  if (hour >= 7.75 && hour < 17) return "day";
  if (hour >= 17 && hour < 19.75) return "dusk";
  return "night";
}

function formatName(ctx: CopyContext): string {
  return formatStudentAddress(ctx.studentName);
}

type LineFactory = (name: string) => string;

interface RoleAtmosphereLines {
  dawn?: readonly LineFactory[];
  day?: readonly LineFactory[];
  dusk?: readonly LineFactory[];
  night?: readonly LineFactory[];
  rain?: readonly LineFactory[];
}

interface RoleDialogueBank {
  chatLabel: string;
  chatMoreLabel: string;
  ready: readonly LineFactory[];
  readyAtmosphere: RoleAtmosphereLines;
  allDone: readonly LineFactory[];
  empty: readonly LineFactory[];
  locked: readonly ((chapterTitle: string, reason: string, name: string) => string)[];
  farewellChapterComplete: readonly ((chapterTitle: string, name: string) => string)[];
  farewellUnlockNext: readonly ((names: string, name: string) => string)[];
  farewellTaskDone: readonly ((taskTitle: string, name: string) => string)[];
  farewellPaused: readonly LineFactory[];
  farewellAllDone: readonly LineFactory[];
  smallTalk: readonly LineFactory[];
}

const ROLE_BANKS: Record<TaskKind, RoleDialogueBank> = {
  // 图书管理员
  reading: {
    chatLabel: "和她多聊两句",
    chatMoreLabel: "再听她聊会儿",
    ready: [
      (n) => `来啦${n ? `，${n}` : ""}？主线和支线课件都理好了，读完答小测就能稳拿三星。`,
      (n) => `欢迎回来${n ? `，${n}` : ""}。新课件已按页码理平，随堂小测答错可随时回看重答。`,
      () => "嘘——阅览台刚清静下来，挑份课件攒星吧，参考视频收在折叠栏随时可看。",
      (n) => `${n ? `${n}，` : ""}你上次夹的书签我没动。想继续冲课件三星，还是翻份支线再攒几颗星？`,
      () => "本章课件任务全部自由开放，无需等前置。遇到绕人的例子我陪你顺。",
      () => "来得正好，这章课件配图很清晰，点开一份按自己节奏翻看攒星吧。",
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `早安${n ? `，${n}` : ""}！晨风刚吹进阅览室，趁脑子最清亮，先翻几页课件攒星吧。`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}午后光线斜照在书桌上刚好不晃眼，挑份课件静心冲三星吧。`,
      ],
      dusk: [
        () => "晚霞都铺到书脊上了，趁天还没黑，把这一节的课件和小测顺一遍拿星吧。",
      ],
      night: [
        (n) => `这么晚还来读书呀${n ? `，${n}` : ""}？窗边的暖灯替你留着，看完早些休息。`,
      ],
      rain: [
        () => "外头雨声滴滴答答的，馆里正暖和。抖抖雨丝，选份课件安安静静读吧。",
      ],
    },
    allDone: [
      (n) => `${n || "你"}已经把本章课件全都拿满三星啦！旧讲义和参考视频随时可翻。`,
      () => "这一章的课件星星全都点亮咯。旧书重翻常有新体会，随时点开查漏。",
      (n) => `欢迎回来${n ? `，${n}` : ""}，满星课件和参考资料还按原页码收着，随时可温习。`,
      () => "本章课件全都满星收官咯！想查哪个代码例子或看参考视频直接点开就好。",
    ],
    empty: [
      (n) => `来串门呀${n ? `，${n}` : ""}？本章暂时还没上架课件任务，先在窗边歇歇脚吧。`,
      () => "刚清点完书单，目前还没有新课件上架。难得清闲，先去镇里逛逛吧。",
      () => "今天的阅览登记本还是空白呢，等新课件一送到，我就摆在最显眼处等你。",
      () => "暂时没有待读的新课件。去书香巷找墨墨玩会儿吧，有新内容再来找我。",
    ],
    locked: [
      (ch, reason, n) => `哎呀，${n ? `${n}，` : ""}《${ch}》暂未解锁，需先满足「${reason}」。`,
      (ch, reason) => `《${ch}》的课件已入库，不过还需先完成「${reason}」，我在窗边等你。`,
    ],
    farewellChapterComplete: [
      (ch, n) => `太棒了${n ? `，${n}` : ""}，《${ch}》已经圆满通关！去镇里吹吹风犒劳自己吧。`,
      (ch) => `恭喜呀，《${ch}》顺利通关啦！下一章靠窗的位子依然留给你。`,
    ],
    farewellUnlockNext: [
      (names, n) => `星数已经攒够门槛啦${n ? `，${n}` : ""}！接下来可以去找${names}了。`,
      (names) => `这一波阅读拿星真稳！接下来可以去找${names}了，乘胜追击吧。`,
    ],
    farewellTaskDone: [
      (title, n) => `《${title}》星级提升了${n ? `，${n}` : ""}！继续保持这股静心阅读的劲头。`,
      (title) => `漂亮，在《${title}》里又点亮了新星星！歇口气再继续吧。`,
    ],
    farewellPaused: [
      (n) => `先读到这儿吧${n ? `，${n}` : ""}，书签和星星记录都已存好，下次回来接着冲满星。`,
      () => "眼睛看累了就歇会儿，阅读位置已稳稳存好，想继续时随时回来。",
    ],
    farewellAllDone: [
      (n) => `今天先聊到这儿吧${n ? `，${n}` : ""}，本章课件全都满星收官啦！`,
      () => "合上书本去吹吹风吧，哪怕只是来避雨听翻书声，图书馆也随时欢迎你。",
    ],
    smallTalk: [
      (n) =>
        `${n ? `${n}，` : ""}我平时整理讲义有个小习惯：读示例代码时，先拿书签盖住底下的运行结果，顺着缩进从上往下慢读，像看侦探小说一样先猜结局。\n\n猜中了自然开心，猜偏了更好——说明刚撞见一个还没摸透的细节。在阅读页哪一行看懵了也不用抄题，点开右侧面板喊我，我陪你逐行顺过去。`,
      () =>
        "前两天傍晚我正给新课件编目录，花猫墨墨悄悄跳上阅览台，一脚踩住空格键不肯挪窝，屏幕上的光标嗖嗖跑出去老远，倒像它在替大家催更似的。\n\n后来我在键盘旁放了块旧绒布，它才肯乖乖蜷在台灯底下打呼噜。你要是在书香巷口遇见它晒太阳，替我挠挠它的下巴，它准冲你竖尾巴。",
      (n) =>
        `馆里收着不少往届留下的借阅批注，我翻下来发现，最管用的笔记从来不是把语法规则工工整整抄一遍，而是在页边随手写一句“这儿我上次差点漏看冒号”。\n\n${n || "你"}翻课件时也可以试试这个法子，哪怕只在心里给易错处贴张小便签，回头复习扫一眼，当时怎么想通的画面一下就回来了。`,
      () =>
        "其实我最偏爱青松学镇下雨的午后。雨水顺着木屋檐滴进石槽里，馆里泡上一壶洋甘菊茶，水汽混着松木书架的旧纸香，连翻页声都变得慢悠悠的。\n\n平时赶路总是急匆匆的人，一遇上雨天躲进馆里，反倒能定下心把最绕的循环流程一点点看透。慢下来读进去的东西，往往留得最久。",
      (n) =>
        `说起来你可能不信${n ? `，${n}` : ""}，编程实验室那位看着挺酷的教练，每隔几天就会趁闭馆前溜过来借参考书，嘴上说是替学生查边界用例，翻书时手倒轻得很，生怕折了页角。\n\n教授就不一样啦，她借走的书回来时总夹着画满吐司和收纳盒的草稿纸。每次理他们还回来的书，我都忍不住在柜台后头偷笑半天。`,
      () =>
        "要是哪一节课件一口气冒出好几个陌生术语，千万别逼自己硬背定义。合上那一页，想象正坐在长椅上和朋友闲聊，试着用最朴素的大白话讲一遍它是干嘛的。\n\n遇到带语音讲解的章节，也可以戴上耳机边听边盯住关键代码行。耳朵跟着思路走、眼睛看着结构变，比一个人干瞪着屏幕默读轻松多了。",
      (n) =>
        `你留意过我衣领边这枚小书铃胸针吗？建馆第一年，总有人盯着课件一坐就是大半天，起身时脖子僵得直吸气，镇长就特意找工匠打了这枚小铃铛送我。\n\n现在每逢馆里安静得太久，我就轻轻碰响它一下，提醒大家眨眨眼、望望窗外的青松。${n ? `${n}也是，` : ""}学得再入神也别亏待自己的眼睛呀。`,
      (n) =>
        `${n ? `${n}，` : ""}要是有哪页讲义读完还是觉得雾蒙蒙的，真的一点都不用慌。编程书跟普通故事书不一样，有些概念本来就得等你亲手敲过两行代码，回头再看才突然透亮。\n\n所以我从不催大家一次把每个字都啃死。先带着七八分印象去练习屋或编程实验室试一试，什么时候想查原话了，推门回来翻开就是，书又不会跑。`,
      () =>
        "每天晚上锁门前，我都会把靠街那扇窗边的暖黄台灯留到最晚。有时候路过书香巷的人抬头看见那团光，哪怕不进来看书，脚步也会不知不觉放慢一点。\n\n门外那个露天书架我也常塞些轻松的防坑小纸条进去。读书本来就该是一件有温度的事，希望你每次来西苑，都像回到熟悉的书房一样自在。",
    ],
  },

  // 教授
  objective: {
    chatLabel: "和教授聊两句",
    chatMoreLabel: "再听教授讲讲",
    ready: [
      (n) => `来得正好${n ? `，${n}` : ""}，客观题按轮次记最高星，答错马上看解析并加练巩固题！`,
      () => "欢迎来练习屋！除了本章主线与支线题单，「无限训练场」也常驻开放任你刷。",
      (n) => `进来吧${n ? `，${n}` : ""}。每组题只保留历史最高星，薄弱点补星能一路冲到三星。`,
      () => "黑板刚擦干净，概念练习都归好类了。想冲本章星级，还是进训练场热身？",
      () => "刚看完新语法脑子嗡嗡转？坐下做一轮概念题归归位，理顺了立马透亮。",
      (n) => `${n ? `${n}，` : ""}精神不错嘛！挑组客观题慢慢推敲，答偏了还能回看对应课件页。`,
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `早呀${n ? `，${n}` : ""}！清早脑子最清醒，来练习屋刷一轮概念题拿星或进训练场热身吧。`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}练习屋采光正好，趁思路敏捷，挑一组客观题冲个三星吧。`,
      ],
      dusk: [
        () => "黄昏最适合复盘了，把薄弱点拉出来补星，或去无限训练场按难度过过筛子。",
      ],
      night: [
        (n) => `夜里还这么用功呀${n ? `，${n}` : ""}？红茶还温着，挑几道题把细节推敲明白吧。`,
      ],
      rain: [
        () => "外头细雨湿滑，快进屋暖和暖和。听着雨声把绕口的小规则一道道理清吧。",
      ],
    },
    allDone: [
      (n) => `${n || "你"}把本章客观题全拿满星啦！想保持手感，随时进「无限训练场」。`,
      () => "这一章的概念题全三星到手咯！练习屋「无限训练场」不含测验题，放心自由刷。",
      () => "原理都掰扯明白了，后面去编程实验室敲代码会轻松很多。想加练随时来训练场。",
      (n) => `难得呀${n ? `，${n}` : ""}，全满星还来练习屋转转。想复习解析或去训练场刷题都随你。`,
    ],
    empty: [
      (n) => `真巧${n ? `，${n}` : ""}，本章没布置客观题，但「无限训练场」常驻开放随时能刷！`,
      () => "今天本章没有常规客观题单，但「无限训练场」随时开门，进去热热身吧。",
      () => "本章暂无客观题任务。想按章节和难度自由刷题的话，无限训练场随时欢迎。",
      () => "新一批客观题还在打磨中，先去无限训练场挑几道小题保持手感也不错。",
    ],
    locked: [
      (ch, reason, n) => `哈哈，${n ? `${n}，` : ""}《${ch}》暂未解锁，需先完成「${reason}」。`,
      (ch, reason) => `《${ch}》的题本先压在讲台下啦，还差前置：「${reason}」，补齐再来。`,
    ],
    farewellChapterComplete: [
      (ch, n) => `恭喜${n ? `，${n}` : ""}！《${ch}》顺利通关，原理和实践都走通了，去歇会儿吧。`,
      (ch) => `太棒了，《${ch}》整章彻底攻克！去练习屋外的篝火边松口气，下章再聚。`,
    ],
    farewellUnlockNext: [
      (names, n) => `概念辨析很到位${n ? `，${n}` : ""}！星数达标，接下来可以去找${names}了。`,
      (names) => `这一轮拿星真稳！门槛已经点亮，接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title, n) => `《${title}》星级再进一步${n ? `，${n}` : ""}！错题吃透了就是真收获。`,
      (title) => `漂亮拿下《${title}》的新星星！随时可以回来继续冲满星。`,
    ],
    farewellPaused: [
      (n) => `先琢磨到这儿吧${n ? `，${n}` : ""}，本轮进度都稳稳留着，回头直接接着答。`,
      () => "歇口气挺明智的，轮次进度已保存，思绪清亮了再回练习屋接着推演。",
    ],
    farewellAllDone: [
      (n) => `本章概念题全三星收尾啦${n ? `，${n}` : ""}，想自由加练随时来无限训练场！`,
      () => "辛苦啦，今天聊得很透彻。路上慢走，随时欢迎再来练习屋喝茶刷题。",
    ],
    smallTalk: [
      (n) =>
        `${n ? `${n}，` : ""}常有人问我，Python 语法查文档就有，为什么还要花工夫抠概念题？其实语法只是工具箱里的螺丝刀，概念才是你脑子里的结构图纸。\n\n死记硬背的写法换道题就容易散架，可一旦你真想通了变量怎么指向数据、循环怎么一步步推进，哪怕隔了大半年没碰键盘，捡起来照样顺手。`,
      () =>
        "每次我自己琢磨课程卡壳了，就爱端着茶杯去东南边的镜湖栈桥站一会儿。你看水面被风吹乱的时候什么倒影都糊成一团，可等风一停，连松针都照得清清楚楚。\n\n做嵌套分支和循环题也是一样的道理。脑子里乱成麻花时别硬想，拿张草稿纸挑个两三步的小数据，自己客串一回解释器把每轮变量写下来，迷雾自然就散了。",
      (n) =>
        `不少人一看见红叉或者报错提示就心里发紧，总觉得自己搞砸了。但在我眼里，报错信息就像一份特别诚实的体检单，哪一行血压高、哪一处类型不对，全都替你标好了。\n\n平时在练习屋做题也是这样，${n || "你"}蒙对一道题只是侥幸路过，真正答错并看懂的那道题，才是替以后写大程序提前排掉的一颗雷。`,
      () =>
        "有时候站在练习屋窗边往外看，我就觉得青松学镇这几间屋子搭得真妙：图书管理员帮大家把新知识慢条斯理铺开，我在这儿陪大家把容易混淆的弯绕掰直，再交给教练去真刀真枪练手。\n\n偶尔傍晚我们四个凑在篝火边喝茶，还会悄悄对一对最近大家最爱在哪儿绊脚。你要是哪道题怎么看都别扭，在练习页右侧喊我，我换个生活比方给你拆。",
      (n) =>
        `${n ? `${n}，` : ""}你发现没有，Python 里最爱绊倒新手的地方，往往用厨房里的小事一比就通了。比如 \`range(start, stop)\` 含头不含尾，就像切吐司面包，停刀那一格本身还没切下来呢。\n\n还有列表、元组和字典：列表是随时能划掉重写的采购单，元组是封好火漆印的档案袋，字典则是每格都贴了名字标签的调料盒——画面一立住，想记混都难。`,
      () =>
        "几乎每一届初学者都会在 `=` 和 `==` 上栽一回跟头，一点都不丢人。我常教大家在心里念出声来：单等号念作“把右边装进左边”，双等号念作“两边是不是一样”，嘴上一顺，手就绝不会敲错。\n\n碰到拿不准的多选题也有个笨但极稳的招数：别把四个选项混成一锅看，挨个遮住其他项，把它当成四道独立的是非题去挑刺，陷阱一下就露馅了。",
      (n) =>
        `天擦黑的时候，我常瞧见几个刚出练习屋的年轻身影围在北边篝火木墩上，为了一道题到底是深拷贝还是浅拷贝争得面红耳赤，连田伯送来的小番茄都顾不上吃。\n\n我每次路过都忍住不插嘴——因为当你试着把脑子里的逻辑讲服另一个人的时候，知识才算真正长在你自己身上了。${n ? `${n}平时` : "平时"}做完题也不妨多问自己一句“为什么”。`,
      (n) =>
        `教了这么多年课，我见过太多开头学得飞快、一到综合题却乱了阵脚的例子；反倒是那些刚开始总爱皱着眉多问两句“凭什么”的人，越往后走步子越稳。\n\n所以呀${n ? `，${n}` : ""}，要是在哪组概念上多磨蹭了一会儿，千万别觉得自己慢。那说明你的大脑拒绝糊弄过去，正在认认真真给新思维修路呢。`,
      () =>
        "刚接触编程的人容易觉得计算机太死板，少个引号、缩进歪两格都不依不饶。可处久了你就会喜欢上这种爽快——它从不跟人打马虎眼，只要逻辑严丝合缝，每次运行都会给你清清楚楚的回应。\n\n把这种把模糊想法一点点磨清晰的手艺学会了，哪怕以后不天天写代码，看待复杂问题的眼光也会透亮许多。",
    ],
  },

  // 编程教练
  programming: {
    chatLabel: "跟教练唠两句",
    chatMoreLabel: "再听教练唠两句",
    ready: [
      (n) => `来了${n ? `，${n}` : ""}？试运行只看效果不计星，正式提交通过公开样例才计星！`,
      () => "键盘手感正好，火把也旺！挑道编程题刷绿公开样例，正式提交冲满三星吧。",
      (n) => `准时啊${n ? `，${n}` : ""}！本章编程题自由开放，不用等前置，挑题上编辑器动真格！`,
      () => "实战题都挂墙上了。落手前先看清输入输出格式，调顺了别忘点提交拿星。",
      () => "写代码跟练剑一样，看十遍不如自己敲一遍。先跑通公开样例再打磨，挑题吧！",
      () => "练习台空着呢，坐！遇到报错先看最后一行提示，别动不动全删重写。",
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `嚯，大清早就来晨练呀${n ? `，${n}` : ""}？趁脑子利落敲两段代码拿星，来吧！`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}这会儿精神正足，挑几道编程题把公开样例一路刷绿冲三星吧！`,
      ],
      dusk: [
        () => "傍晚练手最带劲，趁白天学的招式还热乎，赶紧敲进编辑器里把星星拿下！",
      ],
      night: [
        (n) => `这么晚还加练呀${n ? `，${n}` : ""}？夜里调 bug 最静心，拿下这颗星就早点收工。`,
      ],
      rain: [
        () => "外头雨冷，实验室门前火把正旺！甩甩手上的雨水，窝在台前安心敲几段代码吧。",
      ],
    },
    allDone: [
      (n) => `行啊${n ? `，${n}` : ""}，本章编程题早就全三星刷绿了！想换个更清爽的写法随时练。`,
      () => "这批实战题全拿满星了，干脆利落！随时欢迎回来打磨旧题练手感。",
      () => "墙上任务全拿满星咯。能跑通算及格，写得干净才算高手，随时回来切磋。",
      (n) => `满星了还往编程实验室跑${n ? `，${n}` : ""}，够自律！老题单都挂着，随时直接点开。`,
    ],
    empty: [
      (n) => `手痒想练两把${n ? `，${n}` : ""}？不巧本章没挂编程题单，去图书馆或练习屋攒星吧。`,
      () => "练习台擦得锃亮，可惜本章没有布置编程题。保持好状态，下章开题叫你。",
      () => "今天没新题可敲，连火把噼啪声都格外清楚。去镜湖边松快下手腕吧。",
      () => "新题单还在路上呢，先给自己放个小假，想听实战调 bug 窍门也能跟我唠。",
    ],
    locked: [
      (ch, reason, n) => `先等等${n ? `，${n}` : ""}，《${ch}》实战场还没开闸，需先完成「${reason}」。`,
      (ch, reason) => `《${ch}》的编程擂台还差前置：「${reason}」。办妥了回来马上开敲！`,
    ],
    farewellChapterComplete: [
      (ch, n) => `痛快！${n ? `${n}，` : ""}《${ch}》顺利通关，甩甩手腕去歇会儿吧！`,
      (ch) => `漂亮收官！《${ch}》彻底通关，下一章咱继续冲！`,
    ],
    farewellUnlockNext: [
      (names, n) => `全绿升星，痛快${n ? `，${n}` : ""}！星数达标，接下来可以去找${names}了！`,
      (names) => `代码跑得真利索，门槛已破！接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title, n) => `《${title}》成功升星啦${n ? `，${n}` : ""}！手感已经上道了，继续保持！`,
      (title) => `又点亮新星，《${title}》干得漂亮！歇够了再战下一题。`,
    ],
    farewellPaused: [
      (n) => `先练到这儿吧${n ? `，${n}` : ""}，代码草稿原封存着，换换脑子回来一眼看破 bug。`,
      () => "歇歇手腕是对的，草稿和星级都稳妥留着，状态回满了咱再接着啃！",
    ],
    farewellAllDone: [
      (n) => `本章编程题全三星收工啦${n ? `，${n}` : ""}！去镜湖吹吹风吧，下章实战见。`,
      () => "好代码都是磨出来的，今天发挥够扎实，路上慢走！",
    ],
    smallTalk: [
      (n) =>
        `${n ? `${n}，` : ""}不少新手刚坐到练习台前，总盯着空白编辑器发呆，生怕第一版写丑了报错。其实写代码哪有一气呵成的？连我自己开新脚本，头五分钟敲出来的也全是糙活。\n\n最痛快的恰恰是先把东西写出来、跑崩掉、再顺着报错一点点把它修服帖的过程。等满屏红字突然刷成一片绿灯那一刻，比大夏天灌口冰汽水还爽！`,
      () =>
        "看大家做大题时，我最怕瞧见有人一上来就埋头敲三四十行，最后一点运行，十几个错混在一块儿连从哪儿查都不知道。练实战讲究步步为营，先把最核心的三五行最小版本跑通再说。\n\n比如题目让你读数据、过滤再排序，你就先只写读数据并打印出来看一眼。确认手里拿到的东西没歪，再往上叠下一层逻辑，稳得跟砌石墙一样。",
      (n) =>
        `我常跟人说，调 bug 这活儿其实特像修老机械表，最忌讳心急火燎拿锤子乱敲。你看 traceback 报错长长一串，根本不用慌，视线直接落到最底下那一行，异常名和行号写得明明白白。\n\n要是没报错但结果不对${n ? `，${n}` : ""}，就在循环里插一行 \`print\` 把中间变量全吐出来晒晒太阳。哪一轮数字开始跑偏，内鬼自然当场现形。`,
      (n) =>
        `别看我现在站在这儿挑毛病，当年我刚学编程那会儿干过的蠢事可一点不少。有一回写计分程序死活算不对，我熬到半夜把算法推翻重写了三遍，最后发现是把变量名 \`count\` 手滑拼成了 \`conut\`。\n\n还有一回忘了 \`input()\` 读进来全是字符串，拿两个数字拼成了贪吃蛇……所以${n || "你"}真踩了坑尽管乐呵改，谁还不是这么摔出来的？`,
      () =>
        "公开样例全过了先别急着拍桌子庆祝，真正老练的人交卷前都会自己给自己使个绊子：要是输入是 0 呢？全是负数呢？列表里只有一个元素或者干脆为空呢？\n\n花半分钟在试跑框里塞两组极端小数据测一测，往往能把藏在角落里的漏网之鱼揪出来。自己亲手捉住的 bug，可比交上去判错后再返工舒坦多了。",
      (n) =>
        `傍晚练习屋篝火跟实验室火把一块儿烧起来的时候，我挺喜欢靠在门边听木柴噼啪响，顺便看屋里一排终端屏幕泛着微光。有人皱着眉删删改改，突然握拳小声喊句“通了”，那股劲儿最招人待见。\n\n要是${n || "你"}真被哪道题困住超过十分钟、越改心越毛，别一个人死磕键盘，点开练习页右侧喊我。我不替你写答案，但准保帮你把卡壳那块石头撬松。`,
      () =>
        "有些 bug 坏得很，你的逻辑明明一分不差，偏偏判题结果亮红灯。这时候千万别急着怀疑人生，先点开输出区的字符差异对比瞧一眼——十回里有八回是行尾多带了个空格，或者大小写差了一位。\n\n另外缩进记得老老实实统一用四个空格，别把 Tab 混进去。把这些基本功养成了肌肉记忆，以后写多长的脚本手底下都干净利索。",
      (n) =>
        `镇长老爱在背后打趣我，说我整天守着终端和练习台，把大伙儿吓得进门都不敢大声喘气。冤枉啊${n ? `，${n}` : ""}，我那是怕吵断大家理逻辑的思路！\n\n上次有人调一道循环题调到擦黑，我嘴上没吭声，转头去东边菜圃找田伯讨了一大把甜草莓搁他桌角了。只要肯动手敲代码的人，在我这儿全算自己人。`,
      () =>
        "等哪天你发现自己不再怕报错了，可以试试我最喜欢的保留节目：题目通过之后先别急着关页面，回头打量一眼刚写完的十来行代码，看看能不能把重复的判断合拢、把含糊的变量名改顺眼。\n\n就像铁匠打完胚子总要再淬回火、磨亮刃口一样。哪怕每次只省掉两行啰嗦写法，攒上几章回头看，你都会惊讶自己手艺精进了多少。",
    ],
  },

  // 镇长（章节考试）
  assessment: {
    chatLabel: "跟镇长闲聊几句",
    chatMoreLabel: "再听镇长聊点趣事",
    ready: [
      (n) => `欢迎光临${n ? `，${n}` : ""}！星数已达门槛，正式考试计入成绩、仅一次机会且禁助教。`,
      (n) => `快请进${n ? `，${n}` : ""}！正式考试不开放助教也无主动重考，进场先看备战检查再开卷。`,
      () => "章节考试是本章守关验收，成绩计入正式记录。单题或整卷随时可切，稳住开卷！",
      () => "星数达标，试卷信封已揭封！正式考试只有一次交卷机会，认真检查后再交卷。",
      () => "考场里正清静，不用抢时间，看清题意再落笔，把平时攒的底气都拿出来。",
      () => "来得正好！本章正式考试卷已备齐，确认须知与备战状态后即可开始作答。",
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `早安呀${n ? `，${n}` : ""}！清早脑子最清醒，星数已达标，正适合参加本章正式考试。`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}窗外阳光正好，考场也安静，定下心拿下本章章节考试吧。`,
      ],
      dusk: [
        () => "晚霞把广场染成琥珀色了，星数已经达标，这时候来正式验收本章成果正合适。",
      ],
      night: [
        (n) => `夜深还来参加考试呀${n ? `，${n}` : ""}？屋里暖和，静下心仔细答完早点歇着。`,
      ],
      rain: [
        () => "外头细雨敲窗最让人静心。星数已够，进屋从容完成本章正式考试吧。",
      ],
    },
    allDone: [
      (n) => `${n || "你"}本章的章节考试早就归档啦！成绩和知识点得分随时可查。`,
      () => "本章考试尘埃落定咯！想回看逐题反馈，还是去练习屋无限训练场针对复盘？",
      () => "所有章节考试都已归档，真替你高兴。想回看反馈或去训练场复盘随时点开！",
      (n) => `大功告成还回考场转转${n ? `，${n}` : ""}，旧答卷与知识点分析都替你留着呢。`,
    ],
    empty: [
      (n) => `难得见${n || "你"}来串门！本章没有安排章节考试，攒够星数就能通往下一章。`,
      () => "本章没有守关考试卷，星数达标即通关！先去广场逛逛或喝杯热茶吧。",
      () => "刚翻过待办本，本章未设置章节考试。坐下跟我闲聊两句小镇趣事也行。",
      () => "试卷信封还没送到考场呢，攒满星数直接推门去下一章吧！",
    ],
    locked: [
      (ch, reason, n) => `哈哈，${n ? `${n}，` : ""}《${ch}》试卷还封着呢，需先满足「${reason}」。`,
      (ch, reason) => `想参加《${ch}》考试？有魄力！不过得先搞定「${reason}」，再来揭封。`,
    ],
    farewellChapterComplete: [
      (ch, n) => `漂亮${n ? `，${n}` : ""}！《${ch}》章节考试稳稳收官，整章正式通关啦！`,
      (ch) => `恭喜恭喜，《${ch}》正式通关啦！有薄弱知识点随时去无限训练场复盘。`,
    ],
    farewellUnlockNext: [
      (names, n) => `干得漂亮${n ? `，${n}` : ""}，这一步稳稳过关！接下来可以去找${names}了。`,
      (names) => `步调把握得真稳！接下来可以去找${names}了，一路顺风。`,
    ],
    farewellTaskDone: [
      (title, n) => `好样的${n ? `，${n}` : ""}，《${title}》已顺利归档，记得复盘薄弱点！`,
      (title) => `《${title}》妥妥画上句点咯！记得结合知识点得分做个小复盘。`,
    ],
    farewellPaused: [
      (n) => `先搁笔歇会儿没关系${n ? `，${n}` : ""}，答卷草稿已收进卷宗夹，随时回来检查完善。`,
      () => "正式考核最忌心浮气躁，草稿都稳稳留着，出去透透气再回来仔细核对。",
    ],
    farewellAllDone: [
      (n) => `本章考核全归档啦${n ? `，${n}` : ""}，去感受青松学镇的慢时光或直奔下一章吧！`,
      () => "辛苦啦，学习和歇脚同样重要。回去路上慢走，新章节见！",
    ],
    smallTalk: [
      (n) =>
        `${n ? `${n}，` : ""}你站在星松广场往四周看，会发现镇子被一整圈常青松林轻轻抱在怀里。当初我们几个老朋友建起青松学镇，就是觉得学编程不该只是冷冰冰的题海和黑框框。\n\n我们盼着每位推门进来的人，都能像山麓里的青松一样——哪怕起初长势慢一点也没关系，只要在书香、篝火和湖风里把根扎稳，迟早能迎风独当一面。`,
      (n) =>
        `在镇长考场坐久了，最幸福的事就是翻看大家的成长轨迹。好多人刚进南门那会儿，敲一行 \`print("Hello")\` 都要反复核对引号是中文还是英文，连报错弹窗都不敢点开。\n\n可走过几章再看，${n ? `${n}很快也能` : "大家很快就能"}自己在草稿纸上画循环、拆函数、淡定排查边界条件了。这种一点一滴攒出来的蜕变，比满分奖状还要闪闪发光。`,
      (n) =>
        `有时候我在广场散步，会听见有人叹气说别人已经冲到后面章节了，自己还在磨前头的练习。每逢这种时候，我都会指指西苑的樱花树和北麓的青松——花期和年轮本来就各有各的时辰嘛。\n\n学真本事从来不是百米冲刺${n ? `，${n}` : ""}。有人一眼看懂却忘得快，有人慢吞吞啃上两遍却记一辈子，守住自己舒服的步调就最好。`,
      () =>
        "不少人一听“章节考试”四个字就下意识挺直腰板紧张起来，其实我这间考场摆热茶不摆戒尺。之所以暂时把助教收起来，只是想给你留一方安安静静的小舞台，试试不扶栏杆自己能走多稳。\n\n进场后不妨先切到整卷模式花十秒钟扫一眼全局，再切回单题模式一道道细写。考完如果发现还有薄弱点，去练习屋的无限训练场针对复盘最管用。",
      () =>
        "我书桌正对着南边窗户，写镇志累了抬头就能望见星松广场那根传送晶柱。晴天时它折着碎金似的光，到了傍晚和星夜又泛起清清亮亮的蓝辉，连趴在石板上的橘猫团子都爱眯着眼看。\n\n如果你哪天看倦了正午的太阳，不妨去「设置 → 界面」里切个黄昏或者星夜试试。萤火虫配着满镇暖灯散步，可是咱们学镇的一绝。",
      (n) =>
        `悄悄跟${n || "你"}透个底，镇上另外三位搭档平时可没少在背后夸大家：图书管理员连谁看书爱折返核对都记得清清楚楚，教授总把妙问题记进小本子，教练嘴硬心软，谁刷通了难题他比谁都乐。\n\n有他们三位在前面一路护航攒星，我在最后一站替大家把关盖章，心里踏实得很。在镇里遇到任何坎儿，尽管放心去找他们聊聊。`,
      () =>
        "星松广场中央那口许愿泉井，刚建镇时我和教授偷偷往井壁刻了好几句《Python 之禅》，像什么“明了胜于晦涩”“简单胜于复杂”，每次投币泛起涟漪，就像老朋友在井底给你递纸条。\n\n初学时觉得这些话像漂亮口号，等自己写过几段绕人的长代码回头再听，才会会心一笑——原来前人踩过的坑，早就化成清泉留在这儿了。",
      (n) =>
        `说起来好笑${n ? `，${n}` : ""}，广场上那只胖乎乎的橘猫团子，早些年每天清晨都要顺着门缝溜进考场，理直气壮霸占我的软垫椅，害得我这个正牌镇长只能搬小木凳坐旁边批文件。\n\n后来不知谁考前顺手摸了它一把，居然一次全绿交卷，打那以后“摸团子保佑代码零报错”就传遍全镇了——我看它现在晒肚皮都带着股功臣派头。`,
      (n) =>
        `我常跟来交卷的人讲，会休息和会用功其实是同一种本事。脑子塞得太满的时候，去西北听泉木桥看看瀑布和赤狐，或者在长椅上吹吹晚风，都不是耽误工夫，而是在给思绪留白。\n\n青松学镇的灯火一直替${n || "你"}亮着呢。不管今天是一口气拿下一整章，还是只稳稳读懂了两页讲义，只要往前迈了半步，就值得给自己点个赞。`,
    ],
  },
};

export function roleChatLabel(kind: TaskKind, repeated = false): string {
  return repeated ? ROLE_BANKS[kind].chatMoreLabel : ROLE_BANKS[kind].chatLabel;
}

export function roleSmallTalk(kind: TaskKind, ctx: CopyContext = {}): string {
  const pick = pickNonRepeating(`npc:chat:${kind}`, ROLE_BANKS[kind].smallTalk, ctx.rng);
  return pick(formatName(ctx));
}

export function pickRoleReadyGreeting(kind: TaskKind, ctx: CopyContext = {}): string {
  const bank = ROLE_BANKS[kind];
  const pool: LineFactory[] = [...bank.ready];
  if (ctx.phase && bank.readyAtmosphere[ctx.phase]?.length) {
    pool.push(...bank.readyAtmosphere[ctx.phase]!);
  }
  if (ctx.raining && bank.readyAtmosphere.rain?.length) {
    pool.push(...bank.readyAtmosphere.rain!);
  }
  const pick = pickNonRepeating(`npc:ready:${kind}`, pool, ctx.rng);
  return pick(formatName(ctx));
}

export function pickRoleAllDoneGreeting(kind: TaskKind, ctx: CopyContext = {}): string {
  const pick = pickNonRepeating(`npc:allDone:${kind}`, ROLE_BANKS[kind].allDone, ctx.rng);
  return pick(formatName(ctx));
}

export function pickRoleEmptyGreeting(kind: TaskKind, ctx: CopyContext = {}): string {
  const pick = pickNonRepeating(`npc:empty:${kind}`, ROLE_BANKS[kind].empty, ctx.rng);
  return pick(formatName(ctx));
}

export function pickRoleLockedGreeting(
  kind: TaskKind,
  chapterTitle: string,
  reason: string,
  ctx: CopyContext = {},
): string {
  const template = pickNonRepeating(`npc:locked:${kind}`, ROLE_BANKS[kind].locked, ctx.rng);
  return template(chapterTitle, reason, formatName(ctx));
}

export function pickRoleFarewellChapterComplete(
  kind: TaskKind,
  chapterTitle: string,
  ctx: CopyContext = {},
): string {
  const template = pickNonRepeating(
    `npc:farewell:chapter:${kind}`,
    ROLE_BANKS[kind].farewellChapterComplete,
    ctx.rng,
  );
  return template(chapterTitle, formatName(ctx));
}

export function pickRoleFarewellUnlockNext(
  kind: TaskKind,
  names: string,
  ctx: CopyContext = {},
): string {
  const template = pickNonRepeating(
    `npc:farewell:unlock:${kind}`,
    ROLE_BANKS[kind].farewellUnlockNext,
    ctx.rng,
  );
  return template(names, formatName(ctx));
}

export function pickRoleFarewellTaskDone(
  kind: TaskKind,
  taskTitle: string,
  ctx: CopyContext = {},
): string {
  const template = pickNonRepeating(
    `npc:farewell:task:${kind}`,
    ROLE_BANKS[kind].farewellTaskDone,
    ctx.rng,
  );
  return template(taskTitle, formatName(ctx));
}

export function pickRoleFarewellPaused(
  kind: TaskKind,
  hasRemaining: boolean,
  ctx: CopyContext = {},
): string {
  const pick = hasRemaining
    ? pickNonRepeating(`npc:farewell:paused:${kind}`, ROLE_BANKS[kind].farewellPaused, ctx.rng)
    : pickNonRepeating(`npc:farewell:done:${kind}`, ROLE_BANKS[kind].farewellAllDone, ctx.rng);
  return pick(formatName(ctx));
}
