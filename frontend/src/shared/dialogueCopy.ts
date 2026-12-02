import type { TaskKind } from "./chapterTasks";

export type CopyTimePhase = "dawn" | "day" | "dusk" | "night";

export interface CopyContext {
  stage?: {
    hasNext: boolean;
    nextChapterTitle?: string;
    chapterCompleted: boolean;
    remainingRequiredKinds: TaskKind[];
    remainingSummary?: string;
  };
  phase?: CopyTimePhase;
  raining?: boolean;
  studentName?: string;
  rng?: () => number;
}

export function stageGreeting(kind: TaskKind, tasks: { locked: boolean; completed: boolean; lock_reason: string | null; handed_in?: boolean }[], ctx: CopyContext) {
  if (!tasks.length) return "这章在我这儿没有安排。";
  if (tasks.every(task => task.locked)) return tasks[0]?.lock_reason || "先把前面的任务做完，再来找我。";
  if (tasks.every(task => task.completed)) return "这章在我这儿的任务都做完了，想再看看也行。";
  if (kind === "assessment" && tasks.every(task => task.completed || task.handed_in)) return "卷子已经收到了，等批改结果出来吧。";
  return pickRoleReadyGreeting(kind, ctx);
}

export function stageDirections(title: string, ctx: CopyContext) {
  const stage = ctx.stage;
  if (!stage) return "";
  if (stage.chapterCompleted) {
    return stage.hasNext
      ? `恭喜，《${title}》的必做任务都完成了。从听涛小屋门前往东走，东门已经开了，${stage.nextChapterTitle ? `过去就是《${stage.nextChapterTitle}》` : "过去就是下一章"}。想去别的已解锁章节，也可以到广场找传送晶柱。`
      : `恭喜，《${title}》的必做任务都完成了。走到这里，当前开放的最后一章也收官了。`;
  }
  const labels = { reading: "必读资料", objective: "客观题练习", programming: "编程题练习", assessment: "章节测验" };
  const remaining = stage.remainingSummary ?? stage.remainingRequiredKinds.map(kind => labels[kind]).join("、");
  if (!remaining) return "";
  return `本章还有${remaining}。${stage.hasNext ? "这些都完成后，东门才会开。" : ""}`;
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
  // 图书管理员：温柔细心、守着松木书架与花猫墨墨的知性馆长姐姐
  reading: {
    chatLabel: "和她多聊两句",
    chatMoreLabel: "再听她聊会儿",
    ready: [
      (n) => `来啦${n ? `，${n}` : ""}？靠窗的位置替你留好了，挑一份本章讲义慢慢看吧。`,
      (n) => `欢迎回来${n ? `，${n}` : ""}。新课件已经按页码理平了，哪一页看不明白随时喊我。`,
      () => "嘘——阅览台刚清静下来，松木桌面也擦干净了。选一份讲义翻开看看吧。",
      (n) => `${n ? `${n}，` : ""}你上次夹的书签我没乱动。想接着往下读，还是先翻份新的？`,
      () => "本章的必读资料都在目录里备齐了。遇到绕人的代码例子先别急，我陪你顺。",
      () => "来得正好，这章讲义里有几张配图画得很巧，点开一份按自己的步子读吧。",
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `早安${n ? `，${n}` : ""}！晨风刚吹进阅览室，趁脑子最清亮，先翻几页讲义热热身吧。`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}午后光线斜照在书桌上刚好不晃眼，挑份讲义静下心读吧。`,
      ],
      dusk: [
        () => "晚霞都铺到书脊上了，趁天还没黑，先把这一节的讲义顺一遍吧。",
      ],
      night: [
        (n) => `这么晚还来读书呀${n ? `，${n}` : ""}？窗边的暖灯替你留着，看完早些休息。`,
      ],
      rain: [
        () => "外头雨声滴滴答答的，馆里正暖和。抖抖雨丝，选份资料安安静静看吧。",
      ],
    },
    allDone: [
      (n) => `${n || "你"}已经把本阶段的必读资料全读完啦，借阅卡上都打满小勾了呢。`,
      () => "这一轮阅读清单都圆满收尾啦。想回头温习哪份旧讲义，书架随时为你留着。",
      (n) => `欢迎回来${n ? `，${n}` : ""}，读完的课件还按原页码收着，随时可以重翻查漏。`,
      () => "必读任务都过关咯。旧书重翻常有新体会，想查哪个例子直接点开就好。",
    ],
    empty: [
      (n) => `来串门呀${n ? `，${n}` : ""}？老师还没放上新的学习资料，先在窗边歇歇脚吧。`,
      () => "刚清点完书单，目前还没有新讲义上架。难得清闲，先去镇里逛逛吧。",
      () => "今天的阅览登记本还是空白呢，等新课件一送到，我就摆在最显眼处等你。",
      () => "暂时没有待读的新资料。去书香巷找墨墨玩会儿吧，有新内容再来找我。",
    ],
    locked: [
      (ch, reason, n) =>
        `哎呀，${n ? `${n}，` : ""}《${ch}》的书架锁扣还没开，需要先完成「${reason}」才能借阅哦。`,
      (ch, reason) =>
        `《${ch}》的讲义已入库，不过按规定得先满足「${reason}」，我在窗边等你回来。`,
      (ch, reason) =>
        `想翻《${ch}》还得再等等，借阅签上写着要先完成「${reason}」呢。`,
      (ch, reason) =>
        `《${ch}》暂未拆封，还差一步前置：「${reason}」。办妥了随时推门找我。`,
    ],
    farewellChapterComplete: [
      (ch, n) => `太棒了${n ? `，${n}` : ""}，《${ch}》的必做任务全部圆满收官！去镇里吹吹风犒劳自己吧。`,
      (ch) => `恭喜呀，《${ch}》整章都打上勾啦！歇歇眼睛，下一章窗边位还留给你。`,
      (ch) => `《${ch}》顺利通关！一页页静心读下来的底气最踏实，去广场散散步吧。`,
      (ch) => `合上书本真轻快，《${ch}》全部完成咯！有新章节开放我们再接着读。`,
    ],
    farewellUnlockNext: [
      (names, n) => `必读资料稳稳读完啦${n ? `，${n}` : ""}！趁热打铁，接下来可以去找${names}了。`,
      (names) => `这一步阅读顺利达标，书签替你收好咯。接下来可以去找${names}了，去试试手吧。`,
      (names) => `重点都抓住啦！接下来可以去找${names}了，忘掉细节随时回馆里翻原页。`,
      (names) => `阅读功课妥妥过关！接下来可以去找${names}了，顺着好状态往前推吧。`,
    ],
    farewellTaskDone: [
      (title, n) => `《${title}》已经稳稳读完啦${n ? `，${n}` : ""}！先放松下眼睛，剩下的按自己节奏来。`,
      (title) => `合上《${title}》最后一页咯！喝口温水歇会儿，其余资料随时接着翻。`,
      (title) => `《${title}》顺利打上完成标记！不用赶进度，书架一直安安静静等你。`,
      (title) => `漂亮，又读透了一份《${title}》！歇口气，想继续时再推门回来。`,
    ],
    farewellPaused: [
      (n) => `先读到这儿吧${n ? `，${n}` : ""}，书签已经替你夹回原进度了，下次翻开就能接着看。`,
      () => "眼睛看累了就歇会儿，阅读位置已稳稳存好，想继续时随时回来。",
      () => "书签给你夹稳当了，出去透透气吧，下次推门我们直接接着往下读。",
      () => "读书讲究细嚼慢咽，原进度都替你记着呢，回头随时回来继续。",
    ],
    farewellAllDone: [
      (n) => `今天先聊到这儿吧${n ? `，${n}` : ""}。等新讲义上架，我再挂出新书牌等你。`,
      () => "本阶段阅读都收尾啦，去镜湖边走走吧，有新课件再来图书馆找我。",
      () => "合上书本去吹吹风吧，哪怕只是来避雨听翻书声，图书馆也随时欢迎你。",
      () => "谢谢你今天来馆里静心看书，路上慢走，新章节见。",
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
        `说起来你可能不信${n ? `，${n}` : ""}，练习场那位看着挺酷的教练，每隔几天就会趁闭馆前溜过来借参考书，嘴上说是替学生查边界用例，翻书时手倒轻得很，生怕折了页角。\n\n教授就不一样啦，她借走的书回来时总夹着画满吐司和收纳盒的草稿纸。每次理他们还回来的书，我都忍不住在柜台后头偷笑半天。`,
      () =>
        "要是哪一节课件一口气冒出好几个陌生术语，千万别逼自己硬背定义。合上那一页，想象正坐在长椅上和朋友闲聊，试着用最朴素的大白话讲一遍它是干嘛的。\n\n遇到带语音讲解的章节，也可以戴上耳机边听边盯住关键代码行。耳朵跟着思路走、眼睛看着结构变，比一个人干瞪着屏幕默读轻松多了。",
      (n) =>
        `你留意过我衣领边这枚小书铃胸针吗？建馆第一年，总有人盯着课件一坐就是大半天，起身时脖子僵得直吸气，镇长就特意找工匠打了这枚小铃铛送我。\n\n现在每逢馆里安静得太久，我就轻轻碰响它一下，提醒大家眨眨眼、望望窗外的青松。${n ? `${n}也是，` : ""}学得再入神也别亏待自己的眼睛呀。`,
      (n) =>
        `${n ? `${n}，` : ""}要是有哪页讲义读完还是觉得雾蒙蒙的，真的一点都不用慌。编程书跟普通故事书不一样，有些概念本来就得等你亲手敲过两行代码，回头再看才突然透亮。\n\n所以我从不催大家一次把每个字都啃死。先带着七八分印象去工坊或会馆试一试，什么时候想查原话了，推门回来翻开就是，书又不会跑。`,
      () =>
        "每天晚上锁门前，我都会把靠街那扇窗边的暖黄台灯留到最晚。有时候路过书香巷的人抬头看见那团光，哪怕不进来看书，脚步也会不知不觉放慢一点。\n\n门外那个露天书架我也常塞些轻松的防坑小纸条进去。读书本来就该是一件有温度的事，希望你每次来西苑，都像回到熟悉的书房一样自在。",
    ],
  },

  // 教授：儒雅通透、爱在镜湖栈桥与讲台间思考的学院派女教授
  objective: {
    chatLabel: "和教授聊两句",
    chatMoreLabel: "再听教授讲讲",
    ready: [
      (n) => `来得正好${n ? `，${n}` : ""}，草稿纸刚理平。挑组概念题试试水，答偏了咱们一起拆。`,
      () => "欢迎来工坊坐！这儿不是考场，提前揪出小误区最划算，准备先拆哪一组？",
      (n) => `进来吧${n ? `，${n}` : ""}。这章有几个概念容易混，做几道小题把道理捋透最牢靠。`,
      () => "黑板刚擦干净，概念练习都归好类了。哪道题绕住了别硬想，喊我换个比方讲。",
      () => "刚看完新语法脑子嗡嗡转？坐下做几道题归归位，理顺了立马豁然开朗。",
      (n) => `${n ? `${n}，` : ""}精神不错嘛！挑组题慢慢推敲，把背后的逻辑捏实最重要。`,
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `早呀${n ? `，${n}` : ""}！清早脑子最清醒，正适合辨清几个容易混的 Python 概念。`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}工坊采光正好，趁思路敏捷，坐下挑一组概念题过过招吧。`,
      ],
      dusk: [
        () => "黄昏最适合复盘了，把白天学的知识点拿来做几道题过过筛子吧。",
      ],
      night: [
        (n) => `夜里还这么用功呀${n ? `，${n}` : ""}？红茶还温着，挑几道题把细节推敲明白吧。`,
      ],
      rain: [
        () => "外头细雨湿滑，快进屋暖和暖和。听着雨声把绕口的小规则一道道理清吧。",
      ],
    },
    allDone: [
      (n) => `${n || "你"}把工坊的概念题全攻克啦，思路真稳！想重看哪道解析随时点开。`,
      () => "这一轮客观题全部通关咯！隔两天重瞄一眼常有新发现，想复盘还是来蹭杯茶？",
      () => "原理都掰扯明白了，后面去会馆敲代码会轻松一大截。题单随时可重翻。",
      (n) => `难得呀${n ? `，${n}` : ""}，题都做完了还回工坊转转。想核对哪道题直接打开就行。`,
    ],
    empty: [
      (n) => `真巧${n ? `，${n}` : ""}，红茶刚泡好，不过老师还没发下新题单，坐下歇会儿吧。`,
      () => "今天工坊没新题，新粉笔还没拆封呢。先去小镇别处逛逛，有题单再切磋。",
      () => "目前还没开放新的概念练习。学习像文火煲汤，不急，去吹吹风吧。",
      () => "新一批客观题还在打磨中。闲着的话，点下面选项听我聊聊常见小误区也行。",
    ],
    locked: [
      (ch, reason, n) =>
        `哈哈，${n ? `${n}，` : ""}想拆《${ch}》的题得先把「${reason}」落实，我在工坊等你。`,
      (ch, reason) =>
        `《${ch}》的题本先压在讲台下啦，还差前置步骤：「${reason}」，补齐再来吧。`,
      (ch, reason) =>
        `打开《${ch}》的概念练习前要先搞定「${reason}」，地基稳了做题才通透。`,
      (ch, reason) =>
        `《${ch}》目前还锁着呢，提示要先完成「${reason}」。办妥了随时回来推敲。`,
    ],
    farewellChapterComplete: [
      (ch, n) => `恭喜${n ? `，${n}` : ""}！《${ch}》必做任务圆满收官，原理和实践都走通了，去歇会儿吧。`,
      (ch) => `太棒了，《${ch}》整章彻底攻克！去工坊外的篝火边松口气，下一章再聚。`,
      (ch) => `《${ch}》全部通关啦！你的思维条理比刚开始清楚多了，好好放松一下吧。`,
      (ch) => `漂亮，《${ch}》顺利收官！去镜湖边吹吹风，新章节开放时工坊随时欢迎你。`,
    ],
    farewellUnlockNext: [
      (names, n) => `概念辨析很到位${n ? `，${n}` : ""}！趁思路清亮，接下来可以去找${names}了。`,
      (names) => `工坊这一关稳稳拿下啦！接下来可以去找${names}了，把逻辑真正用起来吧。`,
      (names) => `小陷阱都没晃倒你，漂亮！接下来可以去找${names}了，随时欢迎绕回来查漏。`,
      (names) => `这边的要点已经过关！趁脑子热乎，接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title, n) => `《${title}》顺利过关啦${n ? `，${n}` : ""}！看得出你是真把道理捋顺了，歇口气吧。`,
      (title) => `漂亮拿下《${title}》！其余题目不用赶着一口气做完，桌位替你留着。`,
      (title) => `《${title}》稳稳达标咯！想趁热继续下一组，还是先出去晒会儿太阳都随你。`,
      (title) => `《${title}》完成了！保持这股细想慢推的劲头，后面学什么都顺手。`,
    ],
    farewellPaused: [
      (n) => `先琢磨到这儿吧${n ? `，${n}` : ""}，草稿都替你收好了，出去看会儿云再回来接着聊。`,
      () => "歇口气挺明智的，别把脑子熬成浆糊。进度已保存，思绪清亮了再回工坊。",
      () => "题单给你压好镇纸了。刚才想通的几步已是实打实的收获，随时回来继续。",
      () => "理解比赶速度重要得多，草稿都在原处留着，下次推门接着往下推演。",
    ],
    farewellAllDone: [
      (n) => `今天就复盘到这儿吧${n ? `，${n}` : ""}，等放出新题单，记得再来工坊喝茶。`,
      () => "这轮练习全收尾啦，去东边菜圃逛逛吧，田伯种的向日葵最近开得正好。",
      () => "有空常回来转转，哪怕想到怪点子来找我讨论也很欢迎，新课见！",
      () => "辛苦啦，今天聊得很透彻。路上慢走，下一批题目上线再见。",
    ],
    smallTalk: [
      (n) =>
        `${n ? `${n}，` : ""}常有人问我，Python 语法查文档就有，为什么还要花工夫抠概念题？其实语法只是工具箱里的螺丝刀，概念才是你脑子里的结构图纸。\n\n死记硬背的写法换道题就容易散架，可一旦你真想通了变量怎么指向数据、循环怎么一步步推进，哪怕隔了大半年没碰键盘，捡起来照样顺手。`,
      () =>
        "每次我自己琢磨课程卡壳了，就爱端着茶杯去东南边的镜湖栈桥站一会儿。你看水面被风吹乱的时候什么倒影都糊成一团，可等风一停，连松针都照得清清楚楚。\n\n做嵌套分支和循环题也是一样的道理。脑子里乱成麻花时别硬想，拿张草稿纸挑个两三步的小数据，自己客串一回解释器把每轮变量写下来，迷雾自然就散了。",
      (n) =>
        `不少人一看见红叉或者报错提示就心里发紧，总觉得自己搞砸了。但在我眼里，报错信息就像一份特别诚实的体检单，哪一行血压高、哪一处类型不对，全都替你标好了。\n\n平时在工坊做题也是这样，${n || "你"}蒙对一道题只是侥幸路过，真正答错并看懂的那道题，才是替以后写大程序提前排掉的一颗雷。`,
      () =>
        "有时候站在工坊窗边往外看，我就觉得青松学镇这几间屋子搭得真妙：图书管理员帮大家把新知识慢条斯理铺开，我在这儿陪大家把容易混淆的弯绕掰直，再交给教练去真刀真枪练手。\n\n偶尔傍晚我们四个凑在篝火边喝茶，还会悄悄对一对最近大家最爱在哪儿绊脚。你要是哪道题怎么看都别扭，在练习页右侧喊我，我换个生活比方给你拆。",
      (n) =>
        `${n ? `${n}，` : ""}你发现没有，Python 里最爱绊倒新手的地方，往往用厨房里的小事一比就通了。比如 \`range(start, stop)\` 含头不含尾，就像切吐司面包，停刀那一格本身还没切下来呢。\n\n还有列表、元组和字典：列表是随时能划掉重写的采购单，元组是封好火漆印的档案袋，字典则是每格都贴了名字标签的调料盒——画面一立住，想记混都难。`,
      () =>
        "几乎每一届初学者都会在 `=` 和 `==` 上栽一回跟头，一点都不丢人。我常教大家在心里念出声来：单等号念作“把右边装进左边”，双等号念作“两边是不是一样”，嘴上一顺，手就绝不会敲错。\n\n碰到拿不准的多选题也有个笨但极稳的招数：别把四个选项混成一锅看，挨个遮住其他项，把它当成四道独立的是非题去挑刺，陷阱一下就露馅了。",
      (n) =>
        `天擦黑的时候，我常瞧见几个刚出工坊的年轻身影围在北边篝火木墩上，为了一道题到底是深拷贝还是浅拷贝争得面红耳赤，连田伯送来的小番茄都顾不上吃。\n\n我每次路过都忍住不插嘴——因为当你试着把脑子里的逻辑讲服另一个人的时候，知识才算真正长在你自己身上了。${n ? `${n}平时` : "平时"}做完题也不妨多问自己一句“为什么”。`,
      (n) =>
        `教了这么多年课，我见过太多开头学得飞快、一到综合题却乱了阵脚的例子；反倒是那些刚开始总爱皱着眉多问两句“凭什么”的人，越往后走步子越稳。\n\n所以呀${n ? `，${n}` : ""}，要是在哪组概念上多磨蹭了一会儿，千万别觉得自己慢。那说明你的大脑拒绝糊弄过去，正在认认真真给新思维修路呢。`,
      () =>
        "刚接触编程的人容易觉得计算机太死板，少个引号、缩进歪两格都不依不饶。可处久了你就会喜欢上这种爽快——它从不跟人打马虎眼，只要逻辑严丝合缝，每次运行都会给你清清楚楚的回应。\n\n把这种把模糊想法一点点磨清晰的手艺学会了，哪怕以后不天天写代码，看待复杂问题的眼光也会透亮许多。",
    ],
  },

  // 练习场教练：爽朗务实、守着工坊篝火与终端的外冷内热实战派大哥
  programming: {
    chatLabel: "跟教练唠两句",
    chatMoreLabel: "再听教练唠两句",
    ready: [
      (n) => `来了${n ? `，${n}` : ""}？练习台收拾利索了，挑道题先跑公开样例，见红字报错也别慌。`,
      () => "键盘手感正好，火把也旺！别想一口气写花活，先把主干逻辑跑通，开练吧。",
      (n) => `准时啊${n ? `，${n}` : ""}！纸上谈兵结束，选道题上编辑器动真格的，卡壳了喊我。`,
      () => "实战题都挂墙上了。落手前先看清输入输出格式，别栽在多余空格上。",
      () => "写代码跟练剑一样，看十遍不如自己敲一遍。先跑出正确答案再打磨，挑题吧！",
      () => "练习台空着呢，坐！遇到报错先看最后一行提示，别动不动全删重写。",
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `嚯，大清早就来晨练呀${n ? `，${n}` : ""}？趁脑子利落敲两段代码开手，来吧！`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}这会儿精神正足，挑几道编程题把公开样例一路刷绿，痛快得很！`,
      ],
      dusk: [
        () => "傍晚练手最带劲，趁白天学的招式还热乎，赶紧敲进编辑器里压实手感！",
      ],
      night: [
        (n) => `这么晚还加练呀${n ? `，${n}` : ""}？夜里调 bug 最静心，跑通这几道就早点收工。`,
      ],
      rain: [
        () => "外头雨冷，会馆火把正旺！甩甩手上的雨水，窝在台前安心敲几段漂亮代码吧。",
      ],
    },
    allDone: [
      (n) => `行啊${n ? `，${n}` : ""}，这轮编程题早就全刷绿了！手痒想再压几行代码随时开练。`,
      () => "这批实战题全拿下了，干脆利落！想回看历史提交或换个清爽写法，随你便。",
      () => "墙上任务全打绿钩咯。能跑通算及格，写得干净才算高手，随时欢迎打磨旧题。",
      (n) => `通关了还往会馆跑${n ? `，${n}` : ""}，够自律！老题单都挂着，想练手感直接点开。`,
    ],
    empty: [
      (n) => `手痒想练两把${n ? `，${n}` : ""}？不巧今天没挂新题单，去镜湖边松快下手腕吧。`,
      () => "练习台擦得锃亮，可惜老师还没发编程题。先去图书馆或工坊攒两手新招吧。",
      () => "今天没新题可敲，连火把噼啪声都格外清楚。保持好状态，开题了马上叫你。",
      () => "新题单还在路上呢，先给自己放个小假，想听实战调 bug 窍门也能跟我唠唠。",
    ],
    locked: [
      (ch, reason, n) =>
        `先等等${n ? `，${n}` : ""}，《${ch}》实战场还没开闸，规矩写着要先完成「${reason}」。`,
      (ch, reason) =>
        `《${ch}》的编程擂台还差一步前置：「${reason}」。热身做足再上场效率翻倍！`,
      (ch, reason) =>
        `想进《${ch}》练习台？先把「${reason}」啃下来，基础垫稳了敲代码才不卡壳。`,
      (ch, reason) =>
        `《${ch}》这组题还锁着呢，得先搞定「${reason}」，收拾利索了回来马上开敲！`,
    ],
    farewellChapterComplete: [
      (ch, n) => `痛快！${n ? `${n}，` : ""}《${ch}》必做任务让你一口气全拿下了，甩甩手腕去歇会儿吧！`,
      (ch) => `漂亮收官！《${ch}》所有必做环节全绿通过，喘口气，下一章咱继续冲！`,
      (ch) => `《${ch}》彻底通关！亲手修过的 bug 全长成真本事了，去镜湖栈桥吹吹风吧。`,
      (ch) => `干得真利索，《${ch}》全部达标！现在看报错不怵了吧？下章再战！`,
    ],
    farewellUnlockNext: [
      (names, n) => `全绿通过，痛快${n ? `，${n}` : ""}！趁手感正热，接下来可以去找${names}了。`,
      (names) => `代码跑得真利索，实战过关！接下来可以去找${names}了，手生了随时回会馆。`,
      (names) => `这组编程题收拾服帖咯！接下来可以去找${names}了，照这个势头一路拿下。`,
      (names) => `会馆目标顺利达标！接下来可以去找${names}了，有新题我再在这儿候着。`,
    ],
    farewellTaskDone: [
      (title, n) => `《${title}》全跑通啦${n ? `，${n}` : ""}！手感已经上道了，喝口水按自己节奏接着练。`,
      (title) => `漂亮拿下《${title}》！其余题目随时等你回来挑战，练习台一直给你留着。`,
      (title) => `又攻下一城，《${title}》稳稳过关！活动下手指，歇够了再战下一题。`,
      (title) => `《${title}》完成了，干得漂亮！手酸就去外头走两步，随时回来接着敲。`,
    ],
    farewellPaused: [
      (n) => `先练到这儿吧${n ? `，${n}` : ""}，代码草稿原封不动替你存着，换换脑子回来一眼就能看破 bug。`,
      () => "歇歇手腕是对的，草稿和进度都稳妥留着，状态回满了咱再接着啃！",
      () => "别跟一道题较死劲，练习台替你留着草稿，出去吹吹风回来准顺手。",
      () => "收工喘口气！心急容易看花冒号缩进，草稿已存好，下次直接接着那行写。",
    ],
    farewellAllDone: [
      (n) => `今天练得够扎实了${n ? `，${n}` : ""}！去镜湖吹吹风吧，有新实战题咱再开敲。`,
      () => "本阶段全数通关咯，好好放松，等下一波挑战挂上墙再一起刷绿灯！",
      () => "好代码都是磨出来的，今天复盘不错，路上慢走，新题单见！",
      () => "收工啦！别老坐着，去广场逗逗那只懒橘猫吧，下次新课见。",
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
        `傍晚工坊篝火跟会馆火把一块儿烧起来的时候，我挺喜欢靠在门边听木柴噼啪响，顺便看屋里一排终端屏幕泛着微光。有人皱着眉删删改改，突然握拳小声喊句“通了”，那股劲儿最招人待见。\n\n要是${n || "你"}真被哪道题困住超过十分钟、越改心越毛，别一个人死磕键盘，点开练习页右侧喊我。我不替你写答案，但准保帮你把卡壳那块石头撬松。`,
      () =>
        "有些 bug 坏得很，你的逻辑明明一分不差，偏偏判题结果亮红灯。这时候千万别急着怀疑人生，先点开输出区的字符差异对比瞧一眼——十回里有八回是行尾多带了个空格，或者大小写差了一位。\n\n另外缩进记得老老实实统一用四个空格，别把 Tab 混进去。把这些基本功养成了肌肉记忆，以后写多长的脚本手底下都干净利索。",
      (n) =>
        `镇长老爱在背后打趣我，说我整天守着终端和练习台，把大伙儿吓得进门都不敢大声喘气。冤枉啊${n ? `，${n}` : ""}，我那是怕吵断大家理逻辑的思路！\n\n上次有人调一道循环题调到擦黑，我嘴上没吭声，转头去东边菜圃找田伯讨了一大把甜草莓搁他桌角了。只要肯动手敲代码的人，在我这儿全算自己人。`,
      () =>
        "等哪天你发现自己不再怕报错了，可以试试我最喜欢的保留节目：题目通过之后先别急着关页面，回头打量一眼刚写完的十来行代码，看看能不能把重复的判断合拢、把含糊的变量名改顺眼。\n\n就像铁匠打完胚子总要再淬回火、磨亮刃口一样。哪怕每次只省掉两行啰嗦写法，攒上几章回头看，你都会惊讶自己手艺精进了多少。",
    ],
  },

  // 镇长：沉稳温暖、望着星松广场与传送晶柱的年轻洒脱东道主镇长
  assessment: {
    chatLabel: "跟镇长闲聊几句",
    chatMoreLabel: "再听镇长聊点趣事",
    ready: [
      (n) => `欢迎光临${n ? `，${n}` : ""}！测验卷摊平在桌上了，单题或整卷都能切，稳住节奏开卷吧。`,
      (n) => `快请进${n ? `，${n}` : ""}，一路学到这儿辛苦啦！热茶刚沏好，来给本章盖最后一枚章吧。`,
      (n) => `看你这从容劲儿${n ? `，${n}` : ""}，前面练得挺顺手嘛！深呼吸，检查妥当再交卷就行。`,
      () => "测验不是刁难，只是帮你看清这一章长了多少本事。定下心来，挑份卷子开始吧！",
      () => "办公室里正清静，不用抢时间，看清题意再落笔，把平时攒的底气都拿出来。",
      () => "来得正好！我刚合上镇志，本章节测验都备齐了，祝你交出满意的答卷。",
    ],
    readyAtmosphere: {
      dawn: [
        (n) => `早安呀${n ? `，${n}` : ""}！清早松风爽利、脑子最清醒，趁着好状态开卷吧。`,
      ],
      day: [
        (n) => `${n ? `${n}，` : ""}窗外阳光正好，办公室也安静，定下心把本章测验稳稳收进兜里吧。`,
      ],
      dusk: [
        () => "晚霞把广场染成琥珀色了，这时候来验收本章成果还挺有仪式感的，请坐吧。",
      ],
      night: [
        (n) => `夜深还来敲门呀${n ? `，${n}` : ""}？屋里暖和，安安静静答完早点回去歇着。`,
      ],
      rain: [
        () => "外头细雨敲窗最让人静心。进屋避避雨，从容把本章测验拿下吧。",
      ],
    },
    allDone: [
      (n) => `${n || "你"}这阶段的测验早就漂亮交卷啦！成绩和逐题记录都归好档了，随时可查。`,
      () => "本轮测验都尘埃落定咯！想抽旧卷子复盘细节，还是单纯来蹭杯茶？",
      () => "所有章节测验都已归档，真替你高兴。想回看评分反馈随时点开，不收查阅费！",
      (n) => `大功告成还回办公室转转${n ? `，${n}` : ""}，挺念旧嘛！旧答卷都替你留得好好的。`,
    ],
    empty: [
      (n) => `难得见${n || "你"}来串门！老师还没送来新的测验卷，喝口热茶歇会儿吧。`,
      () => "你来早啦，新测验还在老师那儿酝酿呢。先去广场许愿井投枚硬币玩玩吧！",
      () => "刚翻过待办本，目前还没开放章节测验。坐下跟我闲聊两句小镇趣事也行。",
      () => "测验信封还没送到办公室呢，今天放你自由撒欢，有新安排再来找我！",
    ],
    locked: [
      (ch, reason, n) =>
        `哈哈，${n ? `${n}，` : ""}《${ch}》的测验卷还得先完成「${reason}」才能揭封，茶温着等你！`,
      (ch, reason) =>
        `想挑战《${ch}》测验？有魄力！不过得先把「${reason}」补齐，练扎实了再来。`,
      (ch, reason) =>
        `《${ch}》的考卷还锁在信封里，提示要先搞定「${reason}」，办妥了随时来领。`,
      (ch, reason) =>
        `还差一小步——《${ch}》要求先完成「${reason}」才开放测验，回头不见不散！`,
    ],
    farewellChapterComplete: [
      (ch, n) => `漂亮${n ? `，${n}` : ""}！《${ch}》从头到尾圆满拿下，去广场摸摸团子犒劳自己吧！`,
      (ch) => `恭喜恭喜，《${ch}》正式通关啦！揣好这份底气歇一歇，下一段旅程更精彩。`,
      (ch) => `太出色了，《${ch}》必做环节全部收官！今天先放松，新章节我们再出发。`,
      (ch) => `《${ch}》全部拿下，真替你骄傲！去广场走走吧，学镇等着你的下个里程碑。`,
    ],
    farewellUnlockNext: [
      (names, n) => `干得漂亮${n ? `，${n}` : ""}，这一步稳稳过关！接下来可以去找${names}了。`,
      (names) => `步调把握得真稳！接下来可以去找${names}了，一路顺风，有空再回来喝茶。`,
      (names) => `这一环漂亮落幕！接下来可以去找${names}了，趁热继续往前探索吧。`,
      (names) => `哈哈，就知道难不倒你！接下来可以去找${names}了，回头再来我这儿报喜。`,
    ],
    farewellTaskDone: [
      (title, n) => `好样的${n ? `，${n}` : ""}，《${title}》顺利过关！喝口水松松神经，剩下的慢慢来。`,
      (title) => `《${title}》妥妥画上句点咯！先歇两分钟，其余安排按自己步调推进就好。`,
      (title) => `漂亮拿下《${title}》！离整章圆满又近了一大步，稳住节奏继续加油。`,
      (title) => `《${title}》完成了！有空也可以回看逐题反馈，说不定能捡到意外小收获。`,
    ],
    farewellPaused: [
      (n) => `先搁笔歇会儿没关系${n ? `，${n}` : ""}，答卷草稿已收进卷宗夹，吹吹风随时回来接着写。`,
      () => "测验最忌心浮气躁，原进度都稳稳留着，出去透透气说不定一眼就有眉目了。",
      () => "今天先到这儿吧，镇长办公室不打烊，草稿收好了，下次直接接着答。",
      () => "行，先给脑子放个小假。保持平常心，歇好了随时回来把卷子收尾。",
    ],
    farewellAllDone: [
      (n) => `测验全收尾啦${n ? `，${n}` : ""}，别围着书桌转了，去感受青松学镇的慢时光吧！`,
      () => "今天先聊到这儿，等老师发布新安排，记得再来镇长办公室坐坐！",
      () => "辛苦啦，学习和歇脚同样重要。回去路上慢走，新章节见！",
      () => "好啦，放你自由活动！等下一章开启，四大场馆随时欢迎你回来。",
    ],
    smallTalk: [
      (n) =>
        `${n ? `${n}，` : ""}你站在星松广场往四周看，会发现镇子被一整圈常青松林轻轻抱在怀里。当初我们几个老朋友建起青松学镇，就是觉得学编程不该只是冷冰冰的题海和黑框框。\n\n我们盼着每位推门进来的人，都能像山麓里的青松一样——哪怕起初长势慢一点也没关系，只要在书香、篝火和湖风里把根扎稳，迟早能迎风独当一面。`,
      (n) =>
        `在镇长办公室坐久了，最幸福的事就是翻看大家的成长轨迹。好多人刚进南门那会儿，敲一行 \`print("Hello")\` 都要反复核对引号是中文还是英文，连报错弹窗都不敢点开。\n\n可走过几章再看，${n ? `${n}很快也能` : "大家很快就能"}自己在草稿纸上画循环、拆函数、淡定排查边界条件了。这种一点一滴攒出来的蜕变，比满分奖状还要闪闪发光。`,
      (n) =>
        `有时候我在广场散步，会听见有人叹气说别人已经冲到后面章节了，自己还在磨前头的练习。每逢这种时候，我都会指指西苑的樱花树和北麓的青松——花期和年轮本来就各有各的时辰嘛。\n\n学真本事从来不是百米冲刺${n ? `，${n}` : ""}。有人一眼看懂却忘得快，有人慢吞吞啃上两遍却记一辈子，守住自己舒服的步调就最好。`,
      () =>
        "不少人一听“章节测验”四个字就下意识挺直腰板紧张起来，其实我这间办公室摆热茶不摆戒尺。测验里之所以暂时把助教收起来，只是想给你留一方安安静静的小舞台，试试不扶栏杆自己能走多稳。\n\n进场后不妨先切到整卷模式花十秒钟扫一眼全局，再切回单题模式一道道细写。把它当成给这一章拍张留念照，心里一下就松快了。",
      () =>
        "我办公桌正对着南边窗户，写镇志累了抬头就能望见星松广场那根传送晶柱。晴天时它折着碎金似的光，到了傍晚和星夜又泛起清清亮亮的蓝辉，连趴在石板上的橘猫团子都爱眯着眼看。\n\n如果你哪天看倦了正午的太阳，不妨去「设置 → 界面」里切个黄昏或者星夜试试。萤火虫配着满镇暖灯散步，可是咱们学镇的一绝。",
      (n) =>
        `悄悄跟${n || "你"}透个底，镇上另外三位搭档平时可没少在背后夸大家：图书管理员连谁看书爱折返核对都记得清清楚楚，教授总把妙问题记进小本子，教练嘴硬心软，谁刷通了难题他比谁都乐。\n\n有他们三位在前面一路护航，我在最后一站替大家把关盖章，心里踏实得很。在镇里遇到任何坎儿，尽管放心去找他们聊聊。`,
      () =>
        "星松广场中央那口许愿泉井，刚建镇时我和教授偷偷往井壁刻了好几句《Python 之禅》，像什么“明了胜于晦涩”“简单胜于复杂”，每次投币泛起涟漪，就像老朋友在井底给你递纸条。\n\n初学时觉得这些话像漂亮口号，等自己写过几段绕人的长代码回头再听，才会会心一笑——原来前人踩过的坑，早就化成清泉留在这儿了。",
      (n) =>
        `说起来好笑${n ? `，${n}` : ""}，广场上那只胖乎乎的橘猫团子，早些年每天清晨都要顺着门缝溜进我办公室，理直气壮霸占我的软垫椅，害得我这个正牌镇长只能搬小木凳坐旁边批文件。\n\n后来不知谁考前顺手摸了它一把，居然一次全绿交卷，打那以后“摸团子保佑代码零报错”就传遍全镇了——我看它现在晒肚皮都带着股功臣派头。`,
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
