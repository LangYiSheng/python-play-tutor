/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/**
 * themes.js — 5 套章节地貌主题、可变尺幅规格与 Python 章节教学语境元数据
 */

export const THEME_LIST = [
  {
    id: 'spring_academy',
    name: '春樱书院',
    subtitle: '樱花春橡 · 暖石广场 · 露天阅读角 · 清浅泉池',
    badgeColor: '#c97b96',
    defaultTime: 'day',
    shrineSprite: 'crystal_cyan',
    fenceKind: 1, // wood_fence
    primaryTrees: ['tree_15', 'tree_12', 'tree_13', 'tree_14'],
    secondaryTrees: ['tree_01', 'tree_04', 'tree_11', 'tree_13', 'tree_14'],
    flowerDensity: 0.24,
    petalMode: 'sakura',
  },
  {
    id: 'cascade_foothills',
    name: '飞瀑山麓',
    subtitle: '北侧高差悬崖 · 蜿蜒山涧溪流 · 冷杉松林 · 晶石矿洞',
    badgeColor: '#4c7a8c',
    defaultTime: 'day',
    shrineSprite: 'crystal_cyan',
    fenceKind: 1,
    primaryTrees: ['tree_07', 'tree_08', 'tree_09', 'tree_10', 'tree_06'],
    secondaryTrees: ['tree_02', 'tree_03', 'tree_01', 'tree_07', 'tree_08'],
    flowerDensity: 0.13,
    petalMode: 'pine',
  },
  {
    id: 'water_boardwalk',
    name: '水乡栈道',
    subtitle: '阔水护城河湾 · 纵横木栈石桥 · 睡莲波光 · 临水观景台',
    badgeColor: '#3f8384',
    defaultTime: 'day',
    shrineSprite: 'crystal_cyan',
    fenceKind: 1,
    primaryTrees: ['tree_13', 'tree_14', 'tree_04', 'tree_11'],
    secondaryTrees: ['tree_01', 'tree_03', 'tree_11', 'tree_13', 'tree_14'],
    flowerDensity: 0.19,
    petalMode: 'water_breeze',
  },
  {
    id: 'pastoral_harvest',
    name: '田园晴野',
    subtitle: '围合沃土果蔬垄 · 木栅院落 · 鲜果市集摊 · 耕耘农人',
    badgeColor: '#b57b3c',
    defaultTime: 'day',
    shrineSprite: 'crystal_amber',
    fenceKind: 1, // wood_fence
    primaryTrees: ['tree_13', 'tree_14', 'tree_04', 'tree_11'],
    secondaryTrees: ['tree_01', 'tree_03', 'tree_13', 'tree_14', 'tree_11'],
    flowerDensity: 0.21,
    petalMode: 'meadow',
  },
  {
    id: 'starlit_woods',
    name: '星夜晶林',
    subtitle: '石矮墙秘院 · 荧光蘑菇群 · 琥珀青晶簇 · 篝火浅潭',
    badgeColor: '#5c6b9c',
    defaultTime: 'night',
    shrineSprite: 'crystal_cyan',
    fenceKind: 2, // fence_stone
    primaryTrees: ['tree_07', 'tree_09', 'tree_10', 'tree_08', 'tree_06'],
    secondaryTrees: ['tree_06', 'tree_08', 'tree_02', 'tree_03', 'tree_12'],
    flowerDensity: 0.16,
    petalMode: 'firefly_woods',
  },
];

export const THEME_MAP = Object.fromEntries(THEME_LIST.map((t) => [t.id, t]));

export const SCALE_MODES = [
  { id: 'auto', label: '随机尺幅', desc: '按种子动态选取紧凑/标准/开阔尺幅' },
  { id: 'compact', label: '紧凑', desc: '44×34 ~ 48×38 · 节奏明快' },
  { id: 'standard', label: '标准', desc: '54×42 ~ 58×46 · 均衡舒展' },
  { id: 'expansive', label: '开阔', desc: '64×50 ~ 72×54 · 宏大水陆景观' },
];

export const SCALE_POOLS = {
  compact: [
    [44, 34],
    [46, 36],
    [48, 36],
    [48, 38],
  ],
  standard: [
    [54, 42],
    [56, 44],
    [58, 44],
    [58, 46],
  ],
  expansive: [
    [64, 50],
    [66, 50],
    [68, 52],
    [72, 54],
  ],
};

export const CHAPTER_TOPICS = [
  { title: '初识青松与变量绑定', summary: '认识 Python 运行环境、print/input 输入输出与变量命名规则。' },
  { title: '数据类型与表达式运算', summary: '掌握 int、float、str、bool 与算术、比较、逻辑表达式。' },
  { title: '条件分支与逻辑判断', summary: '运用 if / elif / else 编写多路条件判断与边界守护。' },
  { title: '循环遍历与累加模型', summary: '熟练使用 for 与 while 循环处理序列扫描、计数与退出条件。' },
  { title: '列表容器与切片操作', summary: '通过索引、切片与列表方法高效组织有序数据集合。' },
  { title: '字符串处理与格式化', summary: '练习字符串切分、拼接、检索与 f-string 结构化输出。' },
  { title: '字典映射与集合去重', summary: '使用键值对快速统计频次，借助集合完成去重与交并差运算。' },
  { title: '函数封装与参数传递', summary: '拆分独立子问题，理解形参、默认参数、返回值与局部变量作用域。' },
  { title: '嵌套结构与二维网格', summary: '处理二维列表、矩阵遍历与表格化数据聚合任务。' },
  { title: '文件读写与异常处理', summary: '安全读取文本与 CSV 数据，使用 try / except 处理运行期异常。' },
  { title: '递推思维与递归入门', summary: '识别自相似子问题，设置清晰的递归基准情形与收敛步。' },
  { title: '排序检索与综合实战', summary: '结合 key 排序、二分查找与模块化设计完成综合编程挑战。' },
];

export function getChapterTopic(chapterIndex) {
  if (chapterIndex <= 1) return CHAPTER_TOPICS[0];
  const idx = (chapterIndex - 1) % CHAPTER_TOPICS.length;
  const base = CHAPTER_TOPICS[idx];
  const cycle = Math.floor((chapterIndex - 1) / CHAPTER_TOPICS.length);
  if (cycle === 0) return base;
  return {
    title: `${base.title}（进阶 ${cycle + 1}）`,
    summary: base.summary,
  };
}

export const CORE_HALL_SPECS = [
  {
    id: 'mayor_hall',
    objectName: 'building_mayor_hall',
    houseKey: 'house_10',
    crestKey: 'crest_mayor',
    crestOffY: -46,
    label: '镇长考场',
    districtSuffix: '镇长考场',
    color: '#345c50',
    mentor: '镇长 · 顾松年',
    purpose: '接待学子、发布本章学习里程碑，并主持本章章节考试。',
    quote: '先把概念读透、练习做实，再来我这里从容拿下本章考试勋章。',
  },
  {
    id: 'library',
    objectName: 'building_library',
    houseKey: 'house_08',
    crestKey: 'crest_library',
    crestOffY: -31,
    label: '小镇图书馆',
    districtSuffix: '静谧书苑',
    color: '#c28647',
    mentor: '图书管理员 · 苏知微',
    purpose: '收录本章配套 PDF 讲义、有声课件与代码示例，随时边读边记。',
    quote: '我已经把本章重点页夹好了书签，遇到看不明白的段落随时问我。',
  },
  {
    id: 'workshop',
    objectName: 'building_workshop',
    houseKey: 'house_04',
    crestKey: 'crest_workshop',
    crestOffY: -30,
    label: '练习屋',
    districtSuffix: '练习屋',
    color: '#b45640',
    mentor: '课程教授 · 林清源',
    purpose: '围绕易混语法与边界情形开展概念辨析、跟踪推演与客观巩固练习。',
    quote: '动笔写大段代码前，先在练习屋把输入输出与边界条件推演清楚。',
  },
  {
    id: 'arena',
    objectName: 'building_arena',
    houseKey: 'house_12',
    crestKey: 'crest_arena',
    crestOffY: -25,
    label: '编程实验室',
    districtSuffix: '编程实验室',
    color: '#466a78',
    mentor: '编程教练 · 陆铮',
    purpose: '在浏览器内编写 Python 代码、运行公开测试样例并提交实战作业。',
    quote: '样例没过别慌，对比一下实际输出和期望输出，一行行定位问题。',
  },
];

export const COTTAGE_HOUSE_KEYS = [
  'house_06',
  'house_05',
  'house_07',
  'house_02',
  'house_01',
  'house_03',
  'house_09',
  'house_11',
];

export const COTTAGE_SPECS = [
  { houseKey: 'house_06', label: '松岚小屋', purpose: '林风拂檐的静谧木屋，窗畔常飘着淡淡茶香。' },
  { houseKey: 'house_05', label: '书香小屋', purpose: '临近书苑的温馨居所，窗台摆着整齐的课堂笔记。' },
  { houseKey: 'house_07', label: '花篱小屋', purpose: '野花环绕的向阳小院，常见蝴蝶与小鸟停驻。' },
  { houseKey: 'house_02', label: '云栖木舍', purpose: '屋檐挂着铜铃的学镇客舍，院角收拾得井井有条。' },
  { houseKey: 'house_01', label: '青砚山居', purpose: '红瓦白墙的研学小筑，木桌上摊开着手绘流程图。' },
  { houseKey: 'house_03', label: '晴风小院', purpose: '邻里常来串门品茗的街巷民居，信箱里塞满明信片。' },
];

export const THEME_COTTAGE_POOLS = {
  spring_academy: {
    general: [
      { label: '樱语小筑', resident: '学长 · 沈知行', purpose: '檐角轻拂春樱花枝的书院邻里木屋，窗畔常飘着清浅花茶香与晨读声。', quote: '写代码和整理花圃一样，变量起名清清楚楚，回头读起来才赏心悦目。' },
      { label: '书香小屋', resident: '伴读生 · 许清欢', purpose: '毗邻街巷的静谧居所，窗台整整齐齐码着各章课堂手札与错题剪贴簿。', quote: '我习惯把容易漏掉的边界条件记在便签上，贴在窗边一眼就能看见。' },
      { label: '花影学舍', resident: '画师 · 温如初', purpose: '春光融融的向阳学舍，屋主常把复杂的循环流程画成直观的彩色格子图。', quote: '想不通程序怎么走的时候，拿纸笔走两轮小数据，逻辑一下就通透啦。' },
      { label: '青砚木舍', resident: '校刊编辑 · 程砚', purpose: '书院外环街角的雅致小舍，案头整齐收纳着同学们的解题思路与读书札记。', quote: '好的注释不是复述代码，而是写清楚“为什么要这样设计”。' },
      { label: '拾芳茶庐', resident: '茶艺师 · 宋茗', purpose: '飘着淡淡春茶清香的街巷居所，常有结伴讨论练习题的学子在此驻足交流。', quote: '卡壳超过十分钟，不如站起来走两步，答案往往在散步时自己跳出来。' },
      { label: '春风客舍', resident: '宿管 · 方姨', purpose: '暖意融融的书院客舍，屋顶炊烟袅袅，为早起晨读的学子留着热腾腾的点心。', quote: '每天稳稳弄懂一个小概念，一学期下来就是了不起的积累。' },
    ],
    waterside: [
      { label: '临水书斋', resident: '诗社学姐 · 柳依', purpose: '紧依清浅泉池的幽静书斋，推窗可见睡莲轻晃，最宜静心精读讲义。', quote: '看水面波纹一层层荡开，是不是很像函数调用一层层展开又收回？' },
      { label: '涟漪花舍', resident: '琴师 · 陆澄', purpose: '池畔清风拂面的临水民居，波光与暖窗相映，暮色里格外宁静柔和。', quote: '把大问题拆成干净的小步骤，代码自然像溪水一样顺畅。' },
    ],
  },
  cascade_foothills: {
    general: [
      { label: '松岚小屋', resident: '护林员 · 孟青山', purpose: '冷杉与松风环抱的山麓木屋，屋檐结实敞亮，透着清爽的松木气息。', quote: '山路再高也是一步步踩出来的，调代码也一样，顺着报错行号往上找准没错。' },
      { label: '云岫木舍', resident: '地质学徒 · 韩峭', purpose: '背倚北侧山崖的高敞居所，窗畔陈列着从寒翠矿洞采集的晶石标本。', quote: '每块矿石都有清晰的纹理，每种数据结构也都有最顺手的使用场景。' },
      { label: '听松石庐', resident: '木匠 · 鲁叔', purpose: '山岩与原木筑成的沉稳山居，屋内工具与图纸收纳得井井有条。', quote: '榫卯差一毫就合不上，Python 的缩进也是代码的筋骨，半格都马虎不得。' },
      { label: '翠微山房', resident: '采药人 · 苏岚', purpose: '松林环道旁的清幽山房，檐下晒着山草，烟囱里升起淡淡松柴炊烟。', quote: '测试样例要挑有代表性的，正数、零、负数和空输入都试过才踏实。' },
      { label: '岩栖小筑', resident: '测绘师 · 魏远', purpose: '视野开阔的山腰民居，窗前挂着风向标与手绘山麓等高线图。', quote: '先看全局地图再选路线，写程序先搭主干框架再填细节。' },
      { label: '岚风客舍', resident: '驿站掌柜 · 赵叔', purpose: '山道交汇处的热闹客舍，常供往来学子歇脚饮水、交流题解。', quote: '走过山涧石桥再往上就是镇长考场，准备好去拿考试勋章了吗？' },
    ],
    waterside: [
      { label: '听涛小屋', resident: '守溪人 · 江澈', purpose: '依傍飞瀑山涧而建的绘本木屋，推窗即闻清脆泉声与飞溅水花。', quote: '你看山泉从高崖落入深潭再汇成溪流，多像数据在管道里一步步流转！' },
      { label: '枕水山居', resident: '垂钓翁 · 严伯', purpose: '紧邻山泉清溪的静谧山居，门外水波潺潺，常见翠鸟停驻岸石。', quote: '心急钓不到鱼，看清题目要求里的返回格式再提交代码吧。' },
    ],
  },
  water_boardwalk: {
    general: [
      { label: '青瓦小筑', resident: '船娘 · 沈采莲', purpose: '水乡街巷转角处的秀气民居，素瓦白墙清爽宜人，檐角风铃轻响。', quote: '水乡的桥讲究两岸稳稳搭牢，写循环也要把起点和终点边界扣准。' },
      { label: '柳浪木舍', resident: '制伞匠 · 周青竹', purpose: '绿树掩映的江南风味木屋，檐下油纸伞色泽温润，屋内茶烟袅袅。', quote: '分支条件越复杂，越要把每种情况排得明明白白、互不重叠。' },
      { label: '烟雨茶寮', resident: '茶博士 · 温伯', purpose: '栈道街区的邻里茶舍，热茶清香四溢，总有讨论代码的欢声笑语。', quote: '来喝杯热茶歇口气，把刚才卡住的那行表达式拆成两行打印看看！' },
      { label: '竹影客舍', resident: '画师 · 顾星河', purpose: '翠竹掩映的温馨客舍，窗畔画夹里收藏着各章学子的水彩速写。', quote: '我最喜欢在全景视角看水乡街巷，座座小桥把四邻八舍连成一家。' },
      { label: '素檐小屋', resident: '织网人 · 阿汐', purpose: '水乡街巷边的清雅木屋，素净木檐下透出安宁温暖的邻里气息。', quote: '列表索引从 0 开始数，就像渡口第一块跳板，数准了才不会踩空。' },
      { label: '桂香民居', resident: '糕点师 · 甜婶', purpose: '飘着桂花糕甜香的街边居所，烟囱白烟轻扬，邻里路过总要打声招呼。', quote: '代码跑通那一刻的开心，可比刚出笼的桂花糕还甜呢！' },
    ],
    waterside: [
      { label: '枕水人家', resident: '摆渡人 · 林舟叔', purpose: '临河而筑的水乡人家，门外数步便是清澈河湾与摇曳睡莲。', quote: '河道四通八达全靠桥路相连，函数之间配合全靠清晰的参数和返回值。' },
      { label: '听涛小屋', resident: '观澜生 · 叶知秋', purpose: '坐落镜湖岸畔的亲水木屋，微风吹皱碧波，推窗即可远眺湖光水色。', quote: '听着水声读讲义，连最绕的嵌套结构都能一环环理顺。' },
      { label: '浮舟水榭', resident: '渔歌老人 · 许伯', purpose: '紧依碧水河湾的木构水榭，临水窗棂通风敞亮，生活气息浓郁。', quote: '顺水行舟省力气，选对合适的数据结构也能让代码事半功倍。' },
      { label: '荷风小筑', resident: '采莲女 · 沈采薇', purpose: '紧邻碧波荷湾的秀气小筑，推窗迎面便是清润荷风与潋滟水光。', quote: '看荷叶一片片铺展在水面，就像列表元素按序排列一样整齐。' },
      { label: '芦雪水舍', resident: '守渡人 · 阿汐', purpose: '依傍河埠水岸的清雅木舍，门外水波轻拍石阶，白鹭常在岸边驻足。', quote: '渡船靠岸要对准埠头，函数传参也要对准类型与顺序。' },
    ],
  },
  pastoral_harvest: {
    general: [
      { label: '麦浪农舍', resident: '农艺师 · 谷丰', purpose: '向阳敞亮的农家瓦舍，窗边挂着饱满麦穗，处处透着丰收喜悦。', quote: '种庄稼按节气一步不落，写程序按输入、处理、输出三步稳扎稳打。' },
      { label: '花篱小屋', resident: '花农 · 林小葵', purpose: '野花清香萦绕的田园居所，阳光洒满木檐，格外明朗温暖。', quote: '每次循环处理一株幼苗，for 循环就是咱们打理整片菜畦的好帮手！' },
      { label: '晴耕木屋', resident: '铁匠学徒 · 石磊', purpose: '田园环道旁的结实木屋，屋主常把常用农具与编程口诀一同整理归类。', quote: '好农具越磨越快，常用的逻辑封装成函数，以后哪儿都能直接调用。' },
      { label: '果香小院', resident: '果园婶婶 · 梅姨', purpose: '飘着草莓与蓝莓果香的温馨农舍，窗畔果篮鲜亮诱人。', quote: '尝颗甜浆果提提神，检查一下变量是不是在循环里不小心被重置啦？' },
      { label: '向阳田舍', resident: '记账员 · 周算', purpose: '紧邻丰收街巷的清静瓦房，屋主正用 Python 字典统计各畦作物产量。', quote: '以前手工算账要半天，现在几行代码一跑，哪种果蔬丰产一目了然！' },
      { label: '稻香居所', resident: '磨坊主 · 梁叔', purpose: '炊烟袅袅的淳朴农庄民居，傍晚微风拂过屋檐，最宜纳凉谈心。', quote: '别怕报错信息长，最后一行往往直接告诉了你问题出在哪儿。' },
    ],
    waterside: [
      { label: '临水田庐', resident: '司水员 · 渠伯', purpose: '靠近灌溉清塘的田园木屋，守护着一方沃土清渠与盎然生机。', quote: '水渠通畅田才旺，数据通路理顺了，程序跑起来才利落！' },
    ],
  },
  starlit_woods: {
    general: [
      { label: '星语木舍', resident: '观星师 · 祁夜', purpose: '静谧林间的观星木舍，窗内暖黄灯火与林间晶芒交相辉映。', quote: '夜空里的星座靠连线辨认，复杂数据靠清晰的键值结构组织。' },
      { label: '萤光小筑', resident: '博物学者 · 萤音', purpose: '秘林深处的清幽居所，窗畔标本册记录着夜行萤火与语法笔记。', quote: '给关键分支加上清晰的判断条件，就像在林间小径点亮指路提灯。' },
      { label: '琥珀林庐', resident: '晶石匠 · 曜叔', purpose: '嵌着暖色窗棂的秘林木庐，案头珍藏着打磨透亮的琥珀辉晶。', quote: '多试几组极端边界样例，就像用不同角度的灯光检验晶石有没有瑕疵。' },
      { label: '月影秘舍', resident: '守夜人 · 沈默', purpose: '星林外环街巷边的安宁客舍，烟囱轻烟融入夜色，守护学子安心夜读。', quote: '夜深思路最清澈，把大任务拆成三五个小函数，不知不觉就写完啦。' },
      { label: '晶歌小屋', resident: '风铃匠 · 泠月', purpose: '檐下悬着青晶风铃的雅致木屋，微风拂过便响起清越悦耳的和弦。', quote: '递归就像晶石的层层倒影，一定要先写好最内层的终止条件哦。' },
      { label: '松月客栈', resident: '掌灯人 · 莫姨', purpose: '松林月色下的温暖客栈，为夜游晶林研学的旅人留着一盏暖茶。', quote: '不管走到第几章，随时都能从广场的传送晶柱回到熟悉的主镇看看。' },
    ],
    waterside: [
      { label: '临水星舍', resident: '星潭学者 · 澜生', purpose: '依偎星夜浅潭的秘境木屋，潭面映着晶芒与暖窗倒影，静谧如画。', quote: '倒影和原像一一对应，就像字典里的键与值，查找起来毫不费力。' },
    ],
  },
};

export const DEFAULT_CHAPTER_PRESETS = [
  { chapterIndex: 1, fixed: true, theme: 'qingsong_classic', scaleMode: 'standard', seed: 'CH1-FIXED-TOWN-HUB' },
  { chapterIndex: 2, fixed: false, theme: 'spring_academy', scaleMode: 'standard', seed: 'CH2-SAKURA-2026' },
  { chapterIndex: 3, fixed: false, theme: 'cascade_foothills', scaleMode: 'expansive', seed: 'CH3-CASCADE-7749' },
  { chapterIndex: 4, fixed: false, theme: 'water_boardwalk', scaleMode: 'expansive', seed: 'CH4-WATER-5120' },
  { chapterIndex: 5, fixed: false, theme: 'pastoral_harvest', scaleMode: 'compact', seed: 'CH5-HARVEST-3381' },
  { chapterIndex: 6, fixed: false, theme: 'starlit_woods', scaleMode: 'standard', seed: 'CH6-STARLIT-9042' },
];
