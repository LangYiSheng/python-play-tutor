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
    dawn: ["早呀！清晨广场石板上还沾着露水，走过这儿听听泉声，比喝冰美式还提神。"],
    dusk: ["你快看，傍晚广场的路灯一盏盏亮起来，配着风铃晶柱的蓝光，怎么拍都像明信片。"],
    night: ["夜里广场安静极了，连橘猫团子都蜷到路灯底下的暖光里打小呼噜了。"],
    rain: ["下雨天石板路有点滑，走慢点呀！躲进图书馆听着雨声翻两页书其实挺爽的。"],
  },
  villager_south: {
    dawn: ["早安！迎宾道两边的樱花沾着露水真好看，感觉今天写代码手气都不会差。"],
    night: ["晚上南门大道的路灯连成一条暖黄的光带，刚做完题慢慢走回来特别解压。"],
    rain: ["刚一出门就飘细雨了，好在青松学镇那四个屋子里头都暖融融的，快找地儿避雨吧。"],
  },
  villager_lake: {
    dawn: ["清晨的玉青湖面浮着一层薄雾，站这儿吸口凉气，困意一下全飞了。"],
    dusk: ["黄昏的镜湖能把整片晚霞倒映进来，不管写没写完代码都值得到栈桥看一眼！"],
    night: ["夜里的镜湖边老有萤火虫慢悠悠飘过来，听着水声放空脑袋太舒服了。"],
    rain: ["细雨敲在睡莲叶上沙沙响，这种安安静静的雨天是我最喜欢青松学镇的模样。"],
  },
  villager_west: {
    dawn: ["图书管理员姐姐早早把窗帘拉开了，现在去西苑图书馆正好能抢到最舒服的窗边座。"],
    night: ["晚上图书馆的暖光从窗户透到巷子里，看着就让人莫名安心，想进去坐会儿。"],
    rain: ["外头下雨正好不急着赶路，窝进图书馆里把这章最绕的那几页慢慢啃完吧。"],
  },
  villager_north: {
    dawn: ["刚从北边松林吹过来的晨风带着股青草味儿，镇长办公室的灯好像都已经亮起来了。"],
    dusk: ["夕阳落在松岚小屋屋檐上的时候真像绘本，每次路过我都忍不住多站两秒。"],
    night: ["这么晚镇长办公室还亮着暖黄的灯呢，不知道他是在看镇志还是又在偷偷泡夜茶。"],
  },
  villager_east: {
    dawn: ["刚经过菜圃，田伯和麦青已经扛着水壶忙活起来了，工坊篝火也冒着淡淡烟火气。"],
    dusk: ["傍晚工坊外那堆篝火烧得最旺，刚做完题的同学老爱围在木墩边唠解法、吐槽踩过的坑。"],
    rain: ["下雨天凑到工坊篝火边烤烤手可太暖和了，顺便发会儿呆想想刚才那道题。"],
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
