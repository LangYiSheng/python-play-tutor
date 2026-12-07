import type { TownVillagerMeta } from "./townMeta";

type Resident = Pick<TownVillagerMeta, "spriteKey" | "name" | "lines">;
type ResidentSet = Record<string, Resident>;

// Keys refer to walking routes in town_hub_meta. Unlisted routes keep their original resident.
const residentSets: ResidentSet[] = [
  {},
  {
    villager_plaza: { spriteKey: "chara_12", name: "阿澄", lines: [
      "我把上一章的笔记忘在图书馆了。还好，广场的神像能送我回去。",
      "你也刚到？我正沿着这条路找练习屋，一起走一段吧。",
    ] },
    villager_east: { spriteKey: "chara_24", name: "方宁", lines: [
      "听涛小屋门前这条路通东门。上回我在屋后绕了好久。",
      "我还差一道编程题，先去编程实验室。等会儿东门见。",
    ] },
  },
  {
    villager_plaza: { spriteKey: "chara_18", name: "小满", lines: [
      "我喜欢在这里翻笔记，抬头就能看见图书馆的屋顶。",
      "南门那条路我走过，回去还能找到上一章的老师。",
    ] },
    villager_lake: { spriteKey: "chara_21", name: "林舟", lines: [
      "刚在湖边坐了一会儿，想通那道题了。我得回去试试。",
      "我把每章没弄懂的地方记在一张纸上，下回见到教授就问。",
    ] },
  },
];
export const chapterResidentTextures = [...new Set(residentSets.flatMap(set =>
  Object.values(set).map(resident => resident.spriteKey)))];

export function chapterResidents(routes: TownVillagerMeta[], chapterIndex: number) {
  const set = residentSets[Math.max(0, chapterIndex - 1) % residentSets.length]!;
  return routes.map(route => ({ ...route, ...set[route.id] }));
}
