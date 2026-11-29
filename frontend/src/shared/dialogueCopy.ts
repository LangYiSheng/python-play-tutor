import type { TaskKind } from "./chapterTasks";

export type CopyTimePhase = "dawn" | "day" | "dusk" | "night";

export interface CopyContext {
  phase?: CopyTimePhase;
  raining?: boolean;
  rng?: () => number;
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

interface RoleAtmosphereLines {
  dawn?: readonly string[];
  day?: readonly string[];
  dusk?: readonly string[];
  night?: readonly string[];
  rain?: readonly string[];
}

interface RoleDialogueBank {
  chatLabel: string;
  chatMoreLabel: string;
  ready: readonly string[];
  readyAtmosphere: RoleAtmosphereLines;
  allDone: readonly string[];
  empty: readonly string[];
  locked: readonly ((chapterTitle: string, reason: string) => string)[];
  farewellChapterComplete: readonly ((chapterTitle: string) => string)[];
  farewellUnlockNext: readonly ((names: string) => string)[];
  farewellTaskDone: readonly ((taskTitle: string) => string)[];
  farewellPaused: readonly string[];
  farewellAllDone: readonly string[];
  smallTalk: readonly string[];
}

const ROLE_BANKS: Record<TaskKind, RoleDialogueBank> = {
  reading: {
    chatLabel: "听听阅读小贴士",
    chatMoreLabel: "再听一条阅读小贴士",
    ready: [
      "来，给你留了个靠窗的位置。书架上的资料都按章节排好了，今天想先翻哪一份？",
      "馆里正安静呢，新一批章节讲义已经摆在阅览台上了，挑一份慢慢看吧。",
      "推门进来正好歇口气。我替你把上次的书签夹在原处了，现在开始阅读吗？",
      "每一份课件都是通往实战的地图。翻到不懂的地方，随时可以喊我一起细读。",
      "书页沙沙响的时候最容易静下心来。先选一份本章节资料，把核心概念捋清楚吧。",
      "青松学镇的藏书按章节码得整整齐齐，先读通例子，待会儿去工坊和会馆会轻松很多。",
    ],
    readyAtmosphere: {
      dawn: ["清晨图书馆刚开窗通风，阳光落在书页上最舒服，趁精力充沛读几页讲义吧。"],
      dusk: ["傍晚的余晖洒在书架上暖融融的，读完这一节再去星松广场散散步刚好。"],
      night: ["夜里的阅览灯已经为你点亮，图书馆很安静，适合专心把这一章的要点理顺。"],
      rain: ["窗外正飘着青松学镇的细雨，听着雨声在馆里翻课件，格外让人沉得下心呢。"],
    },
    allDone: [
      "这一阶段的资料你已经全部读完啦，记得真扎实！想回过头再温习哪一份吗？",
      "书架上的必读清单都已经划上对勾了。温故知新也很好，要不要再翻翻重点页？",
      "你的阅读进度已经全部达标了！随时欢迎回来查阅旧讲义、核对概念细节。",
      "这一轮资料都读得很认真。需要回顾之前的课件示例时，图书馆一直为你敞开。",
    ],
    empty: [
      "书架刚整理完毕，老师还没有发布学习资料呢。先去青松学镇逛逛，有新资料再来找我吧。",
      "今天的阅览登记本还是空的，老师尚未布置学习资料。等新课件上架后随时来翻阅。",
      "目前还没有开放新的学习资料，不妨先去星松广场吹吹风，等老师发布安排再来馆里坐。",
      "新章节的资料还没送来图书馆呢，等老师发布学习资料后，我第一时间帮你摆好。",
    ],
    locked: [
      (ch, reason) => `《${ch}》的阅读清单还差一步前置：${reason}。完成后再回图书馆找我吧。`,
      (ch, reason) => `想翻《${ch}》这份资料的话，得先处理好前置要求：${reason}。我在这里等你回来。`,
      (ch, reason) => `《${ch}》书架暂时还锁着呢，提示写着：${reason}。搞定后再来慢慢看。`,
      (ch, reason) => `别着急，《${ch}》需要先完成前置步骤：${reason}。准备好随时回馆里。`,
    ],
    farewellChapterComplete: [
      (ch) => `《${ch}》的必做任务全部完成啦！一路踏实读下来真了不起，带着这份收获继续往前走吧。`,
      (ch) => `太棒了，《${ch}》画上了圆满句号！你的每一页笔记都化成了扎实的底气。`,
      (ch) => `恭喜你走完了《${ch}》的全部必做环节，这份专注和耐心值得好好夸奖自己一番。`,
      (ch) => `《${ch}》已经顺利收官！书香长存，记得把今天攒下的好方法带进下一章。`,
    ],
    farewellUnlockNext: [
      (names) => `这一步的阅读功课顺利完成啦，接下来可以去找${names}了。`,
      (names) => `读得真仔细，基础已经稳稳立住！接下来可以去找${names}了。`,
      (names) => `讲义里的门道已经摸清了，书签我替你留着。接下来可以去找${names}了。`,
      (names) => `这段阅读任务圆满达标，趁着思路清晰，接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title) => `《${title}》已经稳稳读完啦！剩下的内容按自己的节奏慢慢推进就好。`,
      (title) => `合上《${title}》的最后一页感觉不错吧？其余资料随时可以按你的步子继续。`,
      (title) => `《${title}》顺利打勾了！休息一下眼睛，想继续看其他资料时随时回来。`,
      (title) => `你已经完成了《${title}》的阅读目标，稳扎稳打就是最好的进度。`,
    ],
    farewellPaused: [
      "今天先读到这里吧，书签已经帮你夹在刚看到的那一页，下次回来接着往下读。",
      "暂时歇一会儿也好，学习讲究张弛有度。下次推开图书馆门，我们从原进度继续。",
      "阅览位置已经记好啦。去青松学镇透透气，想继续读的时候随时来找我。",
      "先停在这里也不错，趁热在脑海里回味一下刚看的几页，待会儿回来接着学。",
    ],
    farewellAllDone: [
      "今天先聊到这里吧，等老师放上新的学习资料时，欢迎再来图书馆坐坐。",
      "这一阶段的阅读已经全部收尾啦，闲暇时去镇里的镜湖或广场走走吧。",
      "把旧资料再翻一遍总有新体会。等老师有了新安排，再来找我领新书单吧。",
      "感谢来馆里静心复习，有新课程资料上架时我再在这儿等你。",
    ],
    smallTalk: [
      "看课件里的示例代码时，先盖住运行结果在心里推一遍输出，理解会深刻两倍哦。",
      "如果一页讲义里出现好几个新术语，试着用自己的一句大白话复述出来，记起来特别牢。",
      "阅读页面右侧可以随时向我提问，不用抄题目，我会顺着你正在看的那一页帮着一起梳理。",
      "碰到长一点的章节也不用一次啃完，分两次各读十五分钟，每次都能保住高专注度。",
      "图书馆门外的书苑长椅很舒服，还有只叫墨墨的花猫常在那边巡逻，累了记得去看看它。",
      "遇到配音讲稿的课件，可以边听讲解边盯住代码关键行，听觉和视觉一起记效率很高。",
      "做笔记时别只抄语法格式，顺手记一条“什么时候容易用错”，复习时最派得上用场。",
      "青松学镇的藏书其实和实践是连在一起的——读完一节马上去做几道小练习，记忆最牢。",
    ],
  },
  objective: {
    chatLabel: "请教学习心得",
    chatMoreLabel: "再听一条学习心得",
    ready: [
      "欢迎来到教学工坊。把刚读过的概念拿出来试一试，看看哪道题能帮你把道理说透。",
      "黑板刚擦干净，桌上的概念练习已经备好。不用怕答错，每道题都是一面透视镜。",
      "来得正好！读懂讲义是一回事，能辨清细节陷阱又是另一回事，一起做几道题检验一下吧。",
      "工坊的灯一直亮着。挑一组客观题练练手，把似懂非懂的边界彻底理清楚。",
      "真正掌握一个语法点，往往是从“为什么选这个不选那个”开始的。准备开练了吗？",
      "坐吧！这里准备了紧扣本章知识点的互动与概念题，边思考边验证，思路会越来越明朗。",
    ],
    readyAtmosphere: {
      dawn: ["早上头脑最清爽，趁晨光来工坊理清几个易混概念，一整天写代码都会顺手不少。"],
      dusk: ["黄昏时分最适合复盘今天学过的新知识，来工坊做几道概念题巩固记忆吧。"],
      night: ["夜深了工坊里依然暖融融的，静下心解几道概念题，把今天的疑问都在睡前解开。"],
      rain: ["外面下着细雨，正好留在工坊喝杯热茶，把这章的概念细节一道道拆明白。"],
    },
    allDone: [
      "这组客观题你已经全部攻克了！脉络很扎实，要不要再回看几道印象深的题？",
      "工坊里的概念练习已经全部通关啦。温故能知新，随时可以打开题目再复盘一遍。",
      "所有概念题都顺利通过了，干得漂亮！想再重温一下关键考点吗？",
      "这部分练习已经画上满分的句点。需要回看解析或巩固记忆时，随时点开就行。",
    ],
    empty: [
      "老师目前还没有发布客观题练习，等新题单安排下来，再回教学工坊一起切磋吧。",
      "工坊的题板今天还空着呢，老师尚未布置客观题练习。先去青松学镇四处转转吧。",
      "暂时还没有新的客观题练习上线，不妨先去图书馆翻翻讲义，等老师发布后再来。",
      "新一批概念练习还在准备中，等老师发布之后再来工坊检验你的理解吧。",
    ],
    locked: [
      (ch, reason) => `《${ch}》的概念练习还差前置步骤：${reason}。先把地基打牢再回来找我。`,
      (ch, reason) => `别急着推演《${ch}》的习题，目前需要先完成：${reason}。做好了工坊随时欢迎你。`,
      (ch, reason) => `《${ch}》的练习题本暂时还合着：${reason}。完成后马上就能来工坊开练。`,
      (ch, reason) => `想要开启《${ch}》的客观题，还需先落实这一步：${reason}。我去备好粉笔等你回来。`,
    ],
    farewellChapterComplete: [
      (ch) => `《${ch}》的必做任务全部完成了！把原理吃透的感觉真踏实，继续向下一章进发吧！`,
      (ch) => `祝贺你圆满完成《${ch}》的全部必做任务，思维又敏锐了一大截。`,
      (ch) => `《${ch}》已经全部攻克！每理顺一个概念，后面写复杂程序就多一分从容。`,
      (ch) => `好样的，《${ch}》顺利收官！带着这份清晰的逻辑，去探索更广阔的 Python 世界吧。`,
    ],
    farewellUnlockNext: [
      (names) => `这组概念练习过关了！思路理得很清楚，接下来可以去找${names}了。`,
      (names) => `漂亮地拿下了这一步！趁着概念还热乎，接下来可以去找${names}了。`,
      (names) => `这里的要点已经过关，工坊的考题难不倒你。接下来可以去找${names}了。`,
      (names) => `概念辨析到位了！下一步已经开启，接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title) => `《${title}》顺利过关啦！剩下的题目，按你自己的节奏一步步来就好。`,
      (title) => `已经拿下《${title}》！把刚才的思路沉淀一下，其余练习随时可以继续。`,
      (title) => `《${title}》完成了，逻辑很稳！想继续挑战下一项，或者歇会儿再回来都可以。`,
      (title) => `漂亮，《${title}》已经达标。保持这份耐心，后面的内容也会越来越顺。`,
    ],
    farewellPaused: [
      "今天先思考到这里，草稿和进度都留在原处。下次回来我们接着往深处聊。",
      "卡壳时先出去透透气往往最管用，回来再看同一道题，灵感常常自己就冒出来了。",
      "工坊的桌椅替你留着，进度已保存。等你休息好了，我们从刚才那一题继续。",
      "学习重在理解而非赶进度，先歇一会儿，下次回来我们接着拆解剩下的题。",
    ],
    farewellAllDone: [
      "今天就复盘到这里吧，等老师布置新练习时，欢迎再回教学工坊切磋。",
      "这一轮概念题已经全部收尾了，去青松学镇的篝火旁或镜湖边放松一下吧。",
      "有空常回来温习思路，等有新安排时，教学工坊的大门随时为你敞开。",
      "今天的讨论很愉快！等老师发布下一批题目，我们再继续深入探索。",
    ],
    smallTalk: [
      "很多初学者会把赋值符号 `=` 和相等判断 `==` 混为一谈——心里默念“放进去”和“比一比”，一下就能区分开。",
      "遇到多选题拿不准时，逐条把选项当成独立的判断题去验证，准确率会比凭直觉高得多。",
      "答错一道题其实比蒙对更有价值：它精准指出了你理解里的盲区，补上就再也不会掉坑了。",
      "如果一道概念题看两遍还绕不过弯，不妨在练习右侧问问我，我会用一个生活小例子带你推理。",
      "学习 `range(start, stop, step)` 时记住“含头不含尾”，就像切面包片，终点那一下不算进去。",
      "工坊门外的篝火晚上特别暖和，很多同学思考累了都会在木墩上坐几分钟再回来。",
      "理解条件分支和循环最好的办法，是用纸笔拿一个 3 行小数据当一次“人工 Python 解释器”。",
      "别小看数据结构之间的差别：列表像可增删的清单，元组像封好蜡印的记录，字典则是带索引标签的收纳盒。",
    ],
  },
  programming: {
    chatLabel: "听听编程经验",
    chatMoreLabel: "再听一条编程经验",
    ready: [
      "练习台收拾利索了！挑一组编程题，把脑子里的想法敲成能跑通的 Python 代码吧。",
      "键盘手感正好！别光在心里想，动手写几行、跑一遍样例，程序会立刻给你最真实的反馈。",
      "欢迎来到练习会馆。今天准备挑战哪几道编程题？记得先拿公开样例热热身。",
      "写代码最忌讳一口吃成胖子——先跑通主干逻辑，再把边界情况一个个补齐，开练吧！",
      "热身完毕就可以上场了！碰到报错别慌，能把红字读懂并修好，才算真正练出了真功夫。",
      "练习会馆随时待命！挑一道题打开编辑器，看看今天能一次跑过多少个测试用例。",
    ],
    readyAtmosphere: {
      dawn: ["清晨思路最利落，来会馆敲几段短小精悍的 Python 代码当晨练吧！"],
      dusk: ["傍晚练手最带劲，把今天学到的语法敲进编辑器里，手感立刻就稳了。"],
      night: ["夜里的会馆火把正旺，趁着安静专心调试几道题，跑出绿色通过的感觉最解压！"],
      rain: ["窗外雨声淅淅沥沥，最适合窝在练习台前沉浸式写几段优雅的代码。"],
    },
    allDone: [
      "这轮编程实战你已经全数通关啦！手感正热，想回来看看自己写过的代码、试试更简练的写法吗？",
      "会馆里的编程任务都标上绿色通过了！随时欢迎回来复盘解法或打磨代码风格。",
      "全部编程题都漂亮拿下了，实力肉眼可见地涨了一截！还要进去看看历史提交吗？",
      "这组实战训练已经圆满达标。想回来重构优化一下解法的话，练习台随时空着。",
    ],
    empty: [
      "练习台擦得锃亮，不过老师还没有发布编程题练习呢。先去镇里转转，开练时再喊你！",
      "今天会馆还没挂出新的编程题单，等老师发布安排后再回来大显身手吧。",
      "暂时还没有编程题练习上线，不如先去图书馆或教学工坊攒攒招式，等开馆再来练！",
      "老师尚未布置编程题练习。保持手感，等新题单到位后马上来会馆实战。",
    ],
    locked: [
      (ch, reason) => `《${ch}》上场实战前还得完成热身：${reason}。准备就绪了马上回会馆开练！`,
      (ch, reason) => `《${ch}》的编程擂台还差一步前置：${reason}。搞定了随时回来敲代码。`,
      (ch, reason) => `别着急动手，《${ch}》要求先完成：${reason}。打好基础再上机效率翻倍！`,
      (ch, reason) => `《${ch}》的练习台暂时还锁着：${reason}。完成后再来会馆冲关吧。`,
    ],
    farewellChapterComplete: [
      (ch) => `太燃了！《${ch}》的必做任务全部拿下，这一章的实战经验已经实打实刻进手指记忆里了！`,
      (ch) => `漂亮收官！《${ch}》全部必做环节圆满达成，带着这股势头冲向下一章吧！`,
      (ch) => `《${ch}》已经彻底通关！每一次调试和运行都算数，为你的坚持点赞。`,
      (ch) => `干得真漂亮，《${ch}》全部达标！休息一下手腕，准备迎接新的挑战吧。`,
    ],
    farewellUnlockNext: [
      (names) => `这轮编程实战漂亮过关！手感正热，接下来可以去找${names}了。`,
      (names) => `代码跑得干脆利落，这一步拿下！接下来可以去找${names}了。`,
      (names) => `测试全绿的感觉是不是特别痛快？接下来可以去找${names}了。`,
      (names) => `这一关实战已经达标，顺着这股好状态，接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title) => `《${title}》全部跑通啦！剩下的编程题按你自己的节奏继续攻克就好。`,
      (title) => `漂亮拿下《${title}》！把刚才的调试经验收好，其余题目随时等你来战。`,
      (title) => `《${title}》已经稳稳过关。喝口水活动活动手指，剩下的题随时继续。`,
      (title) => `又攻下一城——《${title}》完成了！继续保持这个专注度，后面会越写越顺。`,
    ],
    farewellPaused: [
      "代码草稿都替你妥妥存着呢，先歇歇手腕和眼睛。下次回来直接从刚才那行接着写。",
      "调试久了站起来走两步往往比死盯屏幕更有效，你的进度我都留好了，随时回来继续。",
      "今天先练到这里也不错，换换脑子再回来，说不定一眼就看出 bug 藏在哪儿了。",
      "练习台替你留着位子，草稿不会丢。等状态回满，我们再继续把剩下的题啃下来。",
    ],
    farewellAllDone: [
      "今天练得够扎实了！等老师发布新的编程实战题，再来会馆热身开敲。",
      "这一阶段已经全部通过，去青松学镇的镜湖栈桥吹吹风、放松一下眼睛吧。",
      "好代码都是反复打磨出来的。等老师有了新题单，随时回练习会馆找我！",
      "今天先收工吧，等下一波编程挑战上线，我们再一起把样例刷成满屏绿色。",
    ],
    smallTalk: [
      "遇到 Python 报错别紧张，先直接看 traceback 的最后一行——异常类型和行号往往已经把答案说了一半。",
      "不确定循环到底跑了什么值？临时加一行 `print(...)` 把中间变量打出来看看，问题立刻现形，提交前删掉就好。",
      "注意 `input()` 读进来的永远是字符串！要做加减乘除之前，记得先用 `int()` 或 `float()` 转换类型。",
      "写完核心代码后，别急着直接交：自己试一下空输入、0、负数或者边界值，常常能提前捉住隐藏 bug。",
      "如果输出和预期长得几乎一样却判错，打开结果区的差异对比看看——多半是多了一个空格或漏了换行。",
      "缩进混用空格和 Tab 是经典暗坑，保持统一的 4 个空格，代码既清爽又不容易出 `IndentationError`。",
      "代码卡住超过十分钟时，别一个人硬扛：点开右侧面板问问我，我会顺着你的当前草稿和报错给你点拨。",
      "把一道大题拆成「读输入 → 算核心结果 → 按格式输出」三段来写，思路比一锅炖清楚十倍！",
    ],
  },
  assessment: {
    chatLabel: "聊聊青松学镇",
    chatMoreLabel: "再听一则学镇趣事",
    ready: [
      "来得正好。把这一章学过的本领都带上，挑一份章节测验，检验一下自己的收获吧。",
      "欢迎来到镇长办公室！前面读的讲义、练的题目都在此刻派上用场，从容进场作答吧。",
      "茶已经沏好了，试卷也备妥了。测验支持单题和整卷切换，全部答完后再统一交卷哦。",
      "每一次章节测验，都是青松学镇为你记录成长里程碑的时刻。深吸一口气，开始挑战吧！",
      "你已经做好充分准备走到这里了。沉住气看清每一道题的要求，发挥出真实水平就好。",
      "镇长办公室的桌案已经清理妥当，选好本章节测验，去验收这段时间的学习成果吧。",
    ],
    readyAtmosphere: {
      dawn: ["晨光正好，头脑清醒的时候来做一份章节测验，最容易发挥出好状态。"],
      dusk: ["暮色温柔，正是验收今日学习成果的好时辰。准备好看一看本章节测验了吗？"],
      night: ["星夜下的青松学镇格外宁静，办公室灯光暖亮，适合静心完成一份章节测验。"],
      rain: ["窗外细雨绵绵，屋内正好专心答卷。带好这一章攒下的本领，沉着迎战吧。"],
    },
    allDone: [
      "这一阶段的章节测验你已经全部完成了！成绩和作答记录都在这里，要再打开复盘一下吗？",
      "测验已经全部顺利交卷并判定完毕，这份成长记录值得珍藏！想回看逐题详情吗？",
      "你在本章测验中的表现已经归档完毕。回头看看做过的题，常常会有新的启发。",
      "所有章节测验都已完成啦！随时可以进来回顾答卷细节，总结经验为下一章蓄力。",
    ],
    empty: [
      "老师目前还没有发布章节测验呢。不妨趁这会儿在青松学镇散散步，有新安排再来找我。",
      "政务案头暂时还没收到新的测验安排，等老师发布章节测验后再来办公室吧。",
      "本章还没有开放测验任务。先去图书馆、工坊或会馆打牢功底，时机到了再来一试身手。",
      "测验卷还在老师那里筹备中，等正式发布后，镇长办公室随时欢迎你前来应考。",
    ],
    locked: [
      (ch, reason) => `《${ch}》的章节测验还差最后一步准备：${reason}。完成后再回来参加检验吧。`,
      (ch, reason) => `测验是整章的综合验收，《${ch}》需要先完成：${reason}。等你准备齐全再来找我。`,
      (ch, reason) => `《${ch}》的考卷还封在信封里，需要先满足：${reason}。做完前置就来开启吧。`,
      (ch, reason) => `别着急进考场，《${ch}》还有前置任务等着你：${reason}。稳扎稳打后再来镇长办公室。`,
    ],
    farewellChapterComplete: [
      (ch) => `祝贺你！《${ch}》的必做任务全部圆满完成！整个青松学镇都在为你的进步喝彩！`,
      (ch) => `《${ch}》顺利收官！从阅读、练习一路走到测验，你交出了一份扎实的成长答卷。`,
      (ch) => `太出色了，《${ch}》的所有必做环节均已完成。带着这份信心，开启下一段学习旅程吧！`,
      (ch) => `《${ch}》已经正式通关！每一步踏实的积累都在发光，继续向前探索吧！`,
    ],
    farewellUnlockNext: [
      (names) => `这一步已经顺利完成了。接下来可以去找${names}了。`,
      (names) => `干得漂亮，新阶段的大门已经打开。接下来可以去找${names}了。`,
      (names) => `你的节奏把握得很稳！接下来可以去找${names}了。`,
      (names) => `这一环节圆满落幕，继续乘胜追击——接下来可以去找${names}了。`,
    ],
    farewellTaskDone: [
      (title) => `《${title}》已经顺利完成啦！剩下的安排按自己的节奏稳步推进就好。`,
      (title) => `好样的，《${title}》成功过关！歇口气，剩下的内容等你准备好再继续。`,
      (title) => `《${title}》画上了句号。把今天的收获收进笔记，后续任务从容推进。`,
      (title) => `你已经完成了《${title}》，离整章圆满又近了一大步！`,
    ],
    farewellPaused: [
      "草稿已经稳妥收进卷宗里了，先放松一下，准备好时随时回来接着作答。",
      "测验不必慌张，出去透透气整理下思路，下次回来从原进度继续就好。",
      "今天先到这里吧，镇长办公室的大门随时向你敞开，下次回来继续完成答卷。",
      "暂且搁笔歇一会儿也无妨，保持冷静和专注，回来时状态会更好。",
    ],
    farewellAllDone: [
      "这一阶段的任务已经全部圆满结束了。去青松学镇的广场、镜湖和菜圃逛逛吧！",
      "今天先聊到这里，等老师发布下一章的新安排时，再来镇长办公室见！",
      "学习与休息同样重要。所有测验都已完成，好好享受青松学镇的慢时光吧。",
      "辛苦啦！有新章节开启时，青松学镇的四大场馆随时欢迎你再次启程。",
    ],
    smallTalk: [
      "青松学镇的名字取自环绕小镇的苍翠松林——希望每一位来到这里的同学，学编程都能像青松一样根基稳健。",
      "听说星松广场的许愿泉井里藏着不少《Python 之禅》的回声，路过时不妨投枚硬币听听今天的签文。",
      "橘猫团子每天都在广场石板上晒太阳打盹，据说心情焦躁时摸一摸它，找 bug 的运气都会变好。",
      "在「设置 → 界面」里可以随心切换青松学镇的晨昼暮夜和晴雨天气，星夜的萤火虫和暖窗光非常治愈哦。",
      "测验阶段会自动收起助教，因为这是检验你独立思考能力的舞台——平时在图书馆、工坊和会馆尽管大胆提问！",
      "西边书苑的花猫墨墨、东边菜圃的田伯和麦青、西北瀑布旁的林间赤狐……学镇的每个角落都藏着小惊喜。",
      "做章节测验时，可以先用「整卷模式」通览题量，再用「单题模式」逐题细写，节奏会舒服很多。",
      "学习编程就像走石板路，不怕步子慢，只怕停下来。每天推进一小步，回过头就会发现走得很远了。",
    ],
  },
};

export function roleChatLabel(kind: TaskKind, repeated = false): string {
  return repeated ? ROLE_BANKS[kind].chatMoreLabel : ROLE_BANKS[kind].chatLabel;
}

export function roleSmallTalk(kind: TaskKind, ctx: CopyContext = {}): string {
  return pickNonRepeating(`npc:chat:${kind}`, ROLE_BANKS[kind].smallTalk, ctx.rng);
}

export function pickRoleReadyGreeting(kind: TaskKind, ctx: CopyContext = {}): string {
  const bank = ROLE_BANKS[kind];
  const pool: string[] = [...bank.ready];
  if (ctx.phase && bank.readyAtmosphere[ctx.phase]?.length) {
    pool.push(...bank.readyAtmosphere[ctx.phase]!);
  }
  if (ctx.raining && bank.readyAtmosphere.rain?.length) {
    pool.push(...bank.readyAtmosphere.rain!);
  }
  return pickNonRepeating(`npc:ready:${kind}`, pool, ctx.rng);
}

export function pickRoleAllDoneGreeting(kind: TaskKind, ctx: CopyContext = {}): string {
  return pickNonRepeating(`npc:allDone:${kind}`, ROLE_BANKS[kind].allDone, ctx.rng);
}

export function pickRoleEmptyGreeting(kind: TaskKind, ctx: CopyContext = {}): string {
  return pickNonRepeating(`npc:empty:${kind}`, ROLE_BANKS[kind].empty, ctx.rng);
}

export function pickRoleLockedGreeting(
  kind: TaskKind,
  chapterTitle: string,
  reason: string,
  ctx: CopyContext = {},
): string {
  const template = pickNonRepeating(`npc:locked:${kind}`, ROLE_BANKS[kind].locked, ctx.rng);
  return template(chapterTitle, reason);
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
  return template(chapterTitle);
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
  return template(names);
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
  return template(taskTitle);
}

export function pickRoleFarewellPaused(
  kind: TaskKind,
  hasRemaining: boolean,
  ctx: CopyContext = {},
): string {
  return hasRemaining
    ? pickNonRepeating(`npc:farewell:paused:${kind}`, ROLE_BANKS[kind].farewellPaused, ctx.rng)
    : pickNonRepeating(`npc:farewell:done:${kind}`, ROLE_BANKS[kind].farewellAllDone, ctx.rng);
}
