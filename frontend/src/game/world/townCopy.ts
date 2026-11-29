import type { TownTimePhase } from "./atmosphere";
import type { TownInteractableMeta, TownWildlifeMeta } from "./townMeta";

const lastTownPick = new Map<string, number>();

/** Pick a random outdoor copy line without immediately repeating the previous pick. */
export function pickTownLine(
  poolKey: string,
  lines: readonly string[],
  rng: () => number = Math.random,
): string {
  if (lines.length <= 1) return lines[0] ?? "";
  const previous = lastTownPick.get(poolKey);
  const candidates: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (i !== previous) candidates.push(i);
  }
  const raw = rng();
  const normalized = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const chosen = candidates[Math.floor(normalized * candidates.length)] ?? candidates[0]!;
  lastTownPick.set(poolKey, chosen);
  return lines[chosen]!;
}

export function resetTownCopyHistory() {
  lastTownPick.clear();
}

export const PYTHON_WISHES: readonly string[] = [
  "“优美胜于丑陋，明了胜于晦涩。” —— 《Python 之禅》",
  "“简单胜于复杂，复杂胜于凌乱。” —— 写代码的好习惯。",
  "“可读性很重要。” —— 让明天回看代码的自己也能一眼读懂。",
  "“现在做也许好过不做，但盲目动手往往不如先理清思路。” —— 《Python 之禅》",
  "“面对歧义，拒绝猜测。” —— 拿不准边界条件时先用小例子验证。",
  "泉水泛起涟漪：遇到报错时先读最后一行提示，往往很快就能定位原因。",
  "泉底传来清脆回声：给变量和函数起个见名知意的好名字吧。",
  "微风拂过井口：多动手试跑小例子，是掌握循环与列表最快的方法。",
  "水波轻轻晃动：写条件判断时留心 `==` 与 `=`，一字之差结果截然不同。",
  "一枚硬币沉入泉心：今日签文【上上签】—— 样例一遍通过，缩进整齐无报错！",
  "清泉倒映着松影：记住 `range(n)` 从 0 到 `n - 1`，含头不含尾哦。",
  "泉水叮咚作响：用 `input()` 读入数字后，别忘了按需要转成 `int` 或 `float`。",
  "井畔传来松香：大问题拆成三两步小流程，代码就会清爽许多。",
  "星光落进泉眼：写完程序再试两组边界输入，隐藏漏洞无处可藏。",
  "涟漪一圈圈散开：卡壳不是退步，而是你正在摸清一个新知识点的边界。",
  "泉水清冽如镜：列表切片 `a[:]` 可以浅拷贝一份新列表，修改时不怕牵连原数据。",
  "青松学镇的泉声提醒你：今天也值得为每一次认真调试鼓个掌。",
  "水底泛起柔和微光：先让代码正确运行，再去打磨得更优雅简洁。",
];

const CHIME_BASE_LINES: readonly string[] = [
  "风铃晶柱响起清澈和弦，细碎星光在星松广场上缓缓流转。",
  "指尖轻触晶柱，一串透亮的泛音荡开，仿佛把杂乱的思绪都理顺了。",
  "晶柱奏出三声清脆的宫商和鸣，连枝头停歇的小蓝雀也歪头张望。",
  "蓝青色的微光沿着晶面轻轻跳动，清越铃声穿过整片星松广场。",
  "微风替你拨响了风铃晶柱，清冽乐音像刚刚跑通全部测试一样让人舒心。",
  "晶柱传来悠长余韵，空气里仿佛飘起淡淡松木清香。",
];

const CHIME_ATMOSPHERE_LINES: Partial<Record<TownTimePhase | "rain", readonly string[]>> = {
  dawn: ["晨光穿过风铃晶柱折射出淡金光斑，清脆铃声唤醒了整个青松学镇。"],
  dusk: ["晚霞映在青色晶柱上泛出柔和紫金，暮色里的和弦听起来格外温柔。"],
  night: ["星夜下的风铃晶柱流转着萤蓝微光，清澈乐声与夏夜萤火轻轻呼应。"],
  rain: ["细雨滴在晶柱表面溅出清脆铃音，雨声与和弦交织成青松学镇独有的小夜曲。"],
};

const VILLAGER_ATMOSPHERE_EXTRAS: Record<
  string,
  Partial<Record<TownTimePhase | "rain", readonly string[]>>
> = {
  villager_plaza: {
    dawn: ["清晨的星松广场还带着露水气息，这时候来听泉声最提神了！"],
    dusk: ["傍晚广场的路灯一盏盏亮起来，配着风铃晶柱的光可好看了。"],
    night: ["夜里的广场特别宁静，连橘猫团子都蜷在暖光边打着小呼噜呢。"],
    rain: ["下雨天广场石板亮晶晶的，小心慢走，躲进图书馆看会儿讲义也不错。"],
  },
  villager_south: {
    dawn: ["早安！迎宾大道上的早樱沾着晨露，开启新一章学习心情都会变好。"],
    night: ["晚上南门大道的路灯排成一条暖暖的光带，散步回去特别安心。"],
    rain: ["南门大道飘起细雨啦，不过青松学镇的四个场馆里都暖融融的。"],
  },
  villager_lake: {
    dawn: ["清晨的玉青湖面薄雾轻轻飘着，感觉整个人都清醒了过来。"],
    dusk: ["黄昏的镜湖倒映着满天晚霞，写完代码一定要来栈桥边看一眼！"],
    night: ["夜里的镜湖边常有萤火虫飞来飞去，听着水声整理思路太舒服了。"],
    rain: ["细雨打在镜湖睡莲叶上沙沙作响，是我最喜欢青松学镇的模样。"],
  },
  villager_west: {
    dawn: ["早起的图书管理员已经把窗帘拉开了，现在去西苑书香巷正好占个窗边座。"],
    night: ["晚上图书馆的暖窗灯光透到书香巷里，看着就很有学习的氛围呢。"],
    rain: ["雨声配上书香巷的安静，正适合去图书馆把这一章的重点例题吃透。"],
  },
  villager_north: {
    dawn: ["清晨从镇长府北边吹来的松风带着草木香，今天也要元气满满地学习呀。"],
    dusk: ["夕阳落在松岚小屋的屋檐上真像绘本画面，难怪大家都爱来青松学镇。"],
    night: ["夜里镇长办公室还亮着暖黄的灯，看来镇长也在认真批阅学镇日志呢。"],
  },
  villager_east: {
    dawn: ["刚路过东区菜圃，田伯和麦青已经忙活起来了，工坊篝火也冒着淡淡烟火气。"],
    dusk: ["傍晚工坊外的篝火跳得最欢，刚做完练习的同学常围在木墩边聊解法。"],
    rain: ["雨天在工坊篝火旁烤烤火特别暖和，顺便想想刚才那道题还有没有更妙的写法。"],
  },
};

const INTERACTABLE_ATMOSPHERE_EXTRAS: Partial<
  Record<TownInteractableMeta["kind"], Partial<Record<TownTimePhase | "rain", readonly string[]>>>
> = {
  campfire: {
    night: ["星夜微凉，工坊篝火腾起橘红火星，噼啪声里满是安心的暖意。"],
    dusk: ["暮色四合时拨旺工坊篝火，火光与晚霞把整片木墩照得暖洋洋的。"],
    rain: ["细雨沙沙落着，你在工坊篝火边烤暖手心，驱散了一身湿意与疲惫。"],
  },
  rest: {
    dawn: ["清晨在长椅上坐了一会儿，迎着微凉松风，把今天的学习计划在心里排得井井有条。"],
    dusk: ["坐在暮色笼罩的长椅上，看着青松学镇一盏盏亮起暖灯，心里格外安宁。"],
    night: ["夜风轻柔、萤火点点，在长椅上歇口气，连刚才卡壳的思路都慢慢舒展开了。"],
    rain: ["听着青松学镇的细雨淅沥，在长椅边稍作停顿，享受片刻安静的发呆时光。"],
  },
};

export function pickWishLine(rng?: () => number): string {
  return pickTownLine("micro:well", PYTHON_WISHES, rng);
}

export function pickChimeLine(
  phase: TownTimePhase,
  raining: boolean,
  rng?: () => number,
): string {
  const pool: string[] = [...CHIME_BASE_LINES];
  if (CHIME_ATMOSPHERE_LINES[phase]?.length) pool.push(...CHIME_ATMOSPHERE_LINES[phase]!);
  if (raining && CHIME_ATMOSPHERE_LINES.rain?.length) pool.push(...CHIME_ATMOSPHERE_LINES.rain!);
  return pickTownLine("micro:chime", pool, rng);
}

export function pickVillagerLine(
  villagerId: string,
  baseLines: readonly string[],
  phase: TownTimePhase,
  raining: boolean,
  rng?: () => number,
): string {
  const pool: string[] = [...baseLines];
  const extras = VILLAGER_ATMOSPHERE_EXTRAS[villagerId];
  if (extras?.[phase]?.length) pool.push(...extras[phase]!);
  if (raining && extras?.rain?.length) pool.push(...extras.rain!);
  return pickTownLine(`villager:${villagerId}`, pool, rng);
}

export function pickInteractableLine(
  item: TownInteractableMeta,
  phase: TownTimePhase,
  raining: boolean,
  rng?: () => number,
): string {
  const base = item.messages?.length
    ? [...item.messages]
    : [item.message ?? item.label];
  const extras = INTERACTABLE_ATMOSPHERE_EXTRAS[item.kind];
  if (extras?.[phase]?.length) base.push(...extras[phase]!);
  if (raining && extras?.rain?.length) base.push(...extras.rain!);
  return pickTownLine(`interactable:${item.id}`, base, rng);
}

export function pickAnimalLine(
  animal: Pick<TownWildlifeMeta, "id" | "name" | "species" | "petMsg" | "petMsgs">,
  phase: TownTimePhase,
  raining: boolean,
  rng?: () => number,
): string {
  const pool = animal.petMsgs?.length
    ? [...animal.petMsgs]
    : [animal.petMsg ?? `${animal.name}开心地蹭了蹭你。`];
  if (animal.species === "cat_sleep" && phase === "night") {
    pool.push(`${animal.name}在路灯暖光下翻了个身，发出细细的呼噜声，似乎在梦里抓到了小鱼干。`);
  }
  if (raining && (animal.species === "cat_sleep" || animal.species === "cat_roam")) {
    pool.push(`${animal.name}抖了抖毛尖上的细雨滴，把软乎乎的脑袋往你手心里凑了凑。`);
  }
  if (animal.species === "fox" && phase === "night") {
    pool.push(`${animal.name}在幽蓝火把与萤火间轻盈转身，亮晶晶的眼睛冲你眨了眨。`);
  }
  return pickTownLine(`animal:${animal.id}`, pool, rng);
}
