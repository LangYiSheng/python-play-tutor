import type { TownTimePhase } from "./atmosphere";

export type PetCelebrationKind = "star_gain" | "chapter_clear";

export interface PetCelebrationEvent {
  kind: PetCelebrationKind;
  starsGained?: number;
}

export interface PetDialogueContext {
  mapKey: string;
  petKey: string | null;
  phase?: TownTimePhase;
  raining?: boolean;
}

const OUTDOOR_MAPS = new Set(["town_hub", "market_hub"]);

const lastPetPick = new Map<string, number>();

export function resetPetCopyHistory(): void {
  lastPetPick.clear();
}

function pickFromPool(
  poolKey: string,
  lines: readonly string[],
  rng: () => number = Math.random,
): string {
  if (!lines.length) return "";
  if (lines.length === 1) return lines[0]!;
  const previous = lastPetPick.get(poolKey);
  const candidates: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (i !== previous) candidates.push(i);
  }
  const raw = rng();
  const normalized = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const chosen = candidates[Math.floor(normalized * candidates.length)] ?? candidates[0]!;
  lastPetPick.set(poolKey, chosen);
  return lines[chosen]!;
}

/** Room & hub lines covering every playable map in Pythontopia. */
export const PET_SCENE_QUOTES: Readonly<Record<string, readonly string[]>> = {
  town_hub: [
    "青松风里带着木香，今天先去哪间屋子逛逛？",
    "沿着石板路慢慢走，我在你脚边跟着呢。",
    "广场那边好热闹，说不定能遇到新任务！",
    "走累了就去古井边吹吹风，我陪你歇一会儿。",
  ],
  mayor_hall: [
    "稳住节奏，平时练过的都派得上用场！",
    "镇长考场气氛好认真，我就在一旁陪你。",
    "别紧张，把题意看清再下笔，我相信你！",
    "深呼吸一下，等会交卷了我给你鼓掌。",
  ],
  library: [
    "书香真好闻，翻一页讲义就多一分底气。",
    "慢慢看，把概念理顺写题最省力啦。",
    "嘘——图书馆里我把脚步放得轻轻的。",
    "遇到好例题可以多瞄两眼，我帮你记着页码！",
  ],
  workshop: [
    "每做对一道小题，思维就更锋利一点！",
    "遇到卡壳别急，换个角度再读一遍题干。",
    "练习屋里亮堂堂的，正好活动活动脑筋。",
    "错题不怕，弄懂一道就少一个坑！",
  ],
  arena: [
    "写代码像搭积木，先跑通最小样例吧！",
    "报错信息都是线索，我们一行一行看。",
    "键盘敲得啪啪响，听着就很有气势！",
    "别忘了先试运行公开样例，稳稳的再提交。",
  ],
  market_hub: [
    "松荫集真热闹呀，风里都是松果香！",
    "逛完集市别忘了回小屋看看摆设哦。",
    "广场看板那边好像有新悬赏，去瞅瞅吧？",
    "闻到了染料和木头的香气，集市真好逛！",
  ],
  market_tailor: [
    "哇，染缸的颜色好漂亮，快去镜子前试试！",
    "换一身新装束走回小镇，回头率肯定拉满。",
    "试穿又不花松果，多挑几套看看嘛！",
    "这一排书生袍好有气质，我都看花眼了。",
  ],
  market_academy: [
    "松荫书院好安静，适合翻翻以前学过的讲义。",
    "去演练桌抽几道题热热身？我替你加油！",
    "温故而知新，把旧知识点复习一遍超踏实。",
    "书卷气扑面而来，感觉我也变聪明了一点。",
  ],
  market_cottage: [
    "回到自己的小屋最放松啦，暖烘烘的！",
    "墙上的代码画框挂得真气派呀。",
    "这儿的摆设越来越像我们的秘密基地了。",
    "点上面可以装修小屋哦，给我留一块打盹的毯子吧！",
  ],
};

/** Outdoor atmosphere extras blended in when walking in town_hub / market_hub. */
export const PET_ATMOSPHERE_QUOTES: Readonly<
  Partial<Record<TownTimePhase | "rain", readonly string[]>>
> = {
  dawn: [
    "早呀！晨雾还没散，早起学习脑子最清醒啦。",
    "露水凉凉的，踩在石板路上好舒服。",
    "早安！今天也要一起攒亮晶晶的星星哦。",
  ],
  dusk: [
    "夕阳把屋顶染成橘子色了，真好看。",
    "傍晚的风暖暖的，路灯快要亮起来啦。",
    "太阳快落山了，今天学到的东西都装进脑袋了吗？",
  ],
  night: [
    "灯笼亮起来啦，晚上的学镇安静又温柔。",
    "夜深了别太熬哦，学完这一节就早点休息。",
    "你看路灯下的暖光，我走过去影子拉得好长！",
    "星星都出来了，就像你拿到的满分星一样亮。",
  ],
  rain: [
    "下雨啦，踩水洼要注意别弄湿鞋哦！",
    "雨滴答答的，躲进屋里看课件或者写代码最惬意。",
    "我抖抖毛上的雨点——陪你一起冒雨散步也不错！",
    "雨天空气凉丝丝的，正好专心攻克一道编程题。",
  ],
};

/** Per-species personality chatter mixed into room & idle interactions. */
export const PET_SPECIES_QUOTES: Readonly<Record<string, readonly string[]>> = {
  fox1: [
    "嘿嘿，我蓬松的大尾巴已经帮你嗅到最优解的味道了！",
    "弯路少走一步，代码就能清爽一截，聪明吧？",
    "风一吹我耳朵就竖起来了，前面有什么好玩的？",
    "别看我爱溜达，盯起 bug 来眼神可尖着呢。",
  ],
  cat1: [
    "呼噜呼噜……讲义摊开的时候最适合趴在旁边晒太阳了。",
    "本喵勉强陪你走这一趟，顺路记得多攒点松果。",
    "伸个大懒腰——写完这道题咱们就歇两分钟吧。",
    "喵，刚才路过窗台阳光超暖，差点走不动道了。",
  ],
  cat3: [
    "缩进整齐、命名清楚的代码，看着就像顺滑的毛一样舒服。",
    "别慌，先理清输入和输出，思路自然就明朗了。",
    "轻手轻脚跟着你，绝不打断你的专注节奏。",
    "逻辑严密的时候最帅气了，继续保持。",
  ],
  cat_extra: [
    "喵呜～只要跟在你身后，去哪间屋子我都开心！",
    "走慢点嘛，我的小短腿正努力跟上你的步伐呢。",
    "今天也有认真学习吗？贴贴一下给你充点电！",
    "听说攒够松果就能添新家具，好期待呀。",
  ],
  bunny1: [
    "耳朵竖得高高的！你一敲代码我就认真听着。",
    "蹦哒蹦哒，踩着松软的草边心情一下子变好了。",
    "要是遇到难题别怕，我们拆成一小步一小步来！",
    "刚刚偷偷数了数你的星星，亮闪闪的好厉害。",
  ],
  bunny2: [
    "松果、松果、亮晶晶的松果！攒起来布置小屋超有成就感！",
    "跑起来脚底生风，今天感觉状态满分！",
    "猜猜我藏了几颗松果？嘿嘿，全靠你拿星赚来哒。",
    "元气满满出发！下一道题肯定也难不倒你。",
  ],
  bird1: [
    "啾啾！顺风报喜：前面空气清新，宜写好代码！",
    "飞高一点帮你看路，图书馆和实验室都不远哦。",
    "拍拍翠绿小翅膀，给你哼一段轻松的伴学小调～",
    "啾！变量名起得顺口，读起来就像鸟鸣一样清脆。",
  ],
  bird3: [
    "金冠信雀随时待命，见证你的每一次进步！",
    "仪态要稳，代码也要稳，咱们讲究的就是从容通关。",
    "叮咚，为你捎来林间清风和一份好心情。",
    "这一路走来足迹真扎实，继续向前飞吧！",
  ],
};

/** Direct tap / petting reactions per species + universal fallbacks. */
const PET_TAP_SPECIES_QUOTES: Readonly<Record<string, readonly string[]>> = {
  fox1: [
    "呀，摸到耳朵尖啦！好痒好痒～",
    "摇摇蓬松大尾巴，给你加满机灵 buff！",
    "嘿嘿，再顺两下毛我就帮你盯紧语法细节！",
  ],
  cat1: [
    "呼噜呼噜……手感不错吧，准你多摸两秒。",
    "喵～别挠下巴啦，差点要原地打盹了。",
    "哼，看在你这么勤奋的份上，勉强蹭蹭你手心。",
  ],
  cat3: [
    "轻蹭一下你的袖口——继续加油，我在呢。",
    "呼噜声很小，但我其实很开心你来招呼我。",
    "嗯，顺毛很舒服，接下来也一起冷静解题吧。",
  ],
  cat_extra: [
    "喵呜！蹭蹭贴贴，今天也最喜欢和你一起学啦！",
    "开心得直转圈圈，给你送上一颗小爱心～",
    "软乎乎充电完成！现在精力值 100%！",
  ],
  bunny1: [
    "蹦哒！摸摸头顶耳朵就会开心得晃起来～",
    "哇，谢谢摸摸！我也要陪你把这一章学扎实。",
    "暖呼呼的！感觉又有力气往前冲啦。",
  ],
  bunny2: [
    "嗖地蹦高高！摸一下松果运 +10！",
    "哈哈好痒！等会拿了星星咱们去集市逛一圈吧！",
    "拍拍小爪子击个掌，今天效率一定超高！",
  ],
  bird1: [
    "啾啾啾！歪歪脑袋蹭蹭你的指尖～",
    "扑棱两下小翅膀，唱首打气歌送给你！",
    "好开心！我落在你肩边帮你把关每一行代码。",
  ],
  bird3: [
    "微微点头致意——金冠信雀收到你的鼓励啦！",
    "理理金色羽冠，精神抖擞陪你迎接下一关！",
    "啾！有我在旁助阵，今天的任务必定手到擒来。",
  ],
};

const PET_TAP_GENERIC_QUOTES: readonly string[] = [
  "蹦哒一下！随时都在你身边陪着你哦。",
  "蹭蹭你～休息两秒，再继续出发吧！",
  "收到摸摸！今天也要开开心心写 Python！",
];

/** Idle chatter when the student pauses in place for a while. */
const PET_IDLE_GENERIC_QUOTES: readonly string[] = [
  "发呆中……在想刚才那道题的思路吗？",
  "原地活动一下肩膀吧，看久了屏幕记得眨眨眼。",
  "微风吹得真舒服，我都快跟着打起小盹了。",
  "随时准备出发！想去哪儿点一下路或地图就行。",
  "偷偷数了数石板缝里的小草，一、二、三……",
  "整理一下思路再动身，磨刀不误砍柴工嘛。",
];

/** Learning celebration lines triggered right after earning stars or clearing a chapter. */
const PET_STAR_GAIN_QUOTES: readonly string[] = [
  "太棒啦！刚摘到新星星，松果袋子又鼓了一圈！",
  "亮晶晶的新星星到手！我就知道你肯定行！",
  "好耶！又进账亮闪闪的星星和松果，原地蹦个高！",
  "这一波发挥超稳！新星星把整条路都照亮了。",
  "干得漂亮！一步一个脚印攒起来的星星最踏实。",
  "鼓掌鼓掌！刚拿到的星星可真耀眼，继续冲呀！",
];

const PET_CHAPTER_CLEAR_QUOTES: readonly string[] = [
  "哇——整章通关啦！太厉害了，必须绕着你开心转三圈！",
  "恭喜通关这一章！这一路的努力全都开花结果啦！",
  "通关达成！要不要顺路去松荫集犒劳一下自己呀？",
  "好气派的通关印章！下一章的新风景我也陪你一起看！",
  "整章拿下！我就说你写起 Python 来超有天赋的！",
  "欢呼！！这一章圆满收官，咱们离高手又近了一大步！",
];

export function pickPetEntryLine(
  ctx: PetDialogueContext,
  rng: () => number = Math.random,
): string {
  const sceneLines = PET_SCENE_QUOTES[ctx.mapKey] ?? [];
  const speciesLines = ctx.petKey ? (PET_SPECIES_QUOTES[ctx.petKey] ?? []) : [];
  const atmosphereLines: string[] = [];
  if (OUTDOOR_MAPS.has(ctx.mapKey)) {
    if (ctx.raining) {
      atmosphereLines.push(...(PET_ATMOSPHERE_QUOTES.rain ?? []));
    }
    if (ctx.phase && ctx.phase !== "day") {
      atmosphereLines.push(...(PET_ATMOSPHERE_QUOTES[ctx.phase] ?? []));
    }
  }

  const roll = rng();
  if (atmosphereLines.length && roll < 0.3) {
    return pickFromPool(`atmo:${ctx.mapKey}:${ctx.raining ? "rain" : ctx.phase}`, atmosphereLines, rng);
  }
  if (speciesLines.length && roll >= 0.68) {
    return pickFromPool(`species:${ctx.petKey}`, speciesLines, rng);
  }
  const pool = sceneLines.length ? sceneLines : speciesLines;
  return pickFromPool(`scene:${ctx.mapKey}`, pool, rng);
}

export function pickPetTapLine(
  petKey: string | null,
  rng: () => number = Math.random,
): string {
  const specific = petKey ? (PET_TAP_SPECIES_QUOTES[petKey] ?? []) : [];
  const pool = specific.length ? [...specific, ...PET_TAP_GENERIC_QUOTES.slice(0, 1)] : PET_TAP_GENERIC_QUOTES;
  return pickFromPool(`tap:${petKey ?? "generic"}`, pool, rng);
}

export function pickPetIdleLine(
  ctx: PetDialogueContext,
  rng: () => number = Math.random,
): string {
  const speciesLines = ctx.petKey ? (PET_SPECIES_QUOTES[ctx.petKey] ?? []) : [];
  const pool: string[] = [...PET_IDLE_GENERIC_QUOTES, ...speciesLines];
  if (OUTDOOR_MAPS.has(ctx.mapKey)) {
    if (ctx.raining) pool.push(...(PET_ATMOSPHERE_QUOTES.rain ?? []));
    if (ctx.phase && ctx.phase !== "day") pool.push(...(PET_ATMOSPHERE_QUOTES[ctx.phase] ?? []));
  }
  return pickFromPool(`idle:${ctx.petKey ?? "generic"}:${ctx.mapKey}`, pool, rng);
}

export function pickPetCelebrationLine(
  event: PetCelebrationEvent,
  petKey: string | null,
  rng: () => number = Math.random,
): string {
  if (event.kind === "chapter_clear") {
    return pickFromPool(`celebrate:clear:${petKey ?? "any"}`, PET_CHAPTER_CLEAR_QUOTES, rng);
  }
  const base = pickFromPool(`celebrate:star:${petKey ?? "any"}`, PET_STAR_GAIN_QUOTES, rng);
  if (event.starsGained && event.starsGained >= 2) {
    return `一口气拿下 +${event.starsGained} 颗星！${base}`;
  }
  return base;
}
