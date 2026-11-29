<div align="center">

# 游戏化Python教学智能体

**把高校《Python 程序设计》课堂，搬进一座会思考的像素校园「青松学镇」。**

融合 **2D 绘本像素学习世界** · **学生侧受控启发式教学智能体** · **教师侧全流程 AI 备课工作台** · **双层隔离代码评测**

<p>
  <img src="https://img.shields.io/badge/Student_World-Vue_3_%2B_Phaser_3-284b43?style=for-the-badge" alt="Vue 3 + Phaser 3" />
  <img src="https://img.shields.io/badge/Teacher_Workbench-React_%2B_shadcn%2Fui-1f2937?style=for-the-badge" alt="React + shadcn/ui" />
  <img src="https://img.shields.io/badge/Backend-FastAPI_%2B_PostgreSQL-0f766e?style=for-the-badge" alt="FastAPI + PostgreSQL" />
  <img src="https://img.shields.io/badge/AI_Agents-LangChain_create__agent-b45309?style=for-the-badge" alt="LangChain Agents" />
  <img src="https://img.shields.io/badge/Python_Sandbox-Pyodide_WASM_%2B_go--judge-4338ca?style=for-the-badge" alt="Pyodide + go-judge" />
</p>

<p>
  <a href="#为什么构建本项目">为什么做</a> ·
  <a href="#双端教学智能体矩阵">双端智能体</a> ·
  <a href="#青松学镇像素学习世界">青松学镇</a> ·
  <a href="#系统架构与评测安全">系统架构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#项目结构">项目结构</a> ·
  <a href="#文档导航">文档导航</a>
</p>

</div>

---

## 为什么构建本项目

在高校《Python 程序设计》等编程入门大班课堂中，教学长期面临三道难题：**初学者面对枯燥刷题缺乏动力**、**上机调试时教师难以一对一即时辅导**、**通用大模型直接进课堂极易泄题并产生脱离教材的幻觉**。

**游戏化Python教学智能体**以「学生爱学、教师减负、教学可控」为原则，将沉浸式像素校园 **「青松学镇」** 与 **双端协同教学智能体** 深度融合：

| 对比维度 | 传统在线题库 / OJ 平台 | 通用大模型聊天窗口 | 游戏化Python教学智能体（本项目） |
| --- | --- | --- | --- |
| **学习趣味与沉浸感** | 列表式刷题，初学者易畏难流失 | 纯文本对话，缺乏章节结构与节奏 | **青松学镇 2D 像素校园**自然承接「读—练—测」完整闭环 |
| **防泄题与教学可控** | 无 AI 对话启发辅导 | 粘贴题干即可套出完整答案与源码 | **标准答案与大模型物理隔离** + 三阶分层启发，测验期自动关闭助教 |
| **学习现场状态感知** | 仅返回通过或报错 | 不了解当前课件页码与代码草稿 | 提问时**自动冻结同步当前页码、作答草稿与公开运行报错**，免反复粘贴 |
| **Python 评测体验** | 每次试跑依赖远端排队 | 无法在课堂内完成可靠统一评分 | 练习端 **Pyodide 浏览器 WASM 即时试跑**，测验端 **go-judge 隔离容器**权威判题 |
| **教师侧 AI 赋能** | 纯手工整理讲义、出题与核查学情 | 零散问答，缺少审校且容易脱纲 | **AI 授课配音（含声音复刻）、知识图谱、智能生题与学情诊断**，全程人工审校把关 |

---

## 双端教学智能体矩阵

系统拆分为 **学生游戏化学习端（`/world`）** 与 **教师智能教学工作台（`/teacher/`）**，由各自专职的受控智能体协同驱动。

### 学生侧：四位驻馆角色与三大受控辅导智能体

学生在青松学镇的四大场馆中与固定教学角色互动，推进「必读资料 → 客观/交互练习 & 编程实践 → 章节测验」学习闭环。前三个学习环节分别绑定独立的 `create_agent` 专职助教，测验环节严格关闭助教保障考核公平：

<table>
  <thead>
    <tr>
      <th align="center" width="25%">小镇图书馆 · 图书管理员</th>
      <th align="center" width="25%">教学工坊 · 教授</th>
      <th align="center" width="25%">练习会馆 · 练习场教练</th>
      <th align="center" width="25%">镇长办公室 · 镇长</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/librarian_doc.png" width="136" alt="图书管理员" /></td>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/professor.png" width="136" alt="教授" /></td>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/arena_guard.png" width="136" alt="练习场教练" /></td>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/mayor_py.png" width="136" alt="镇长" /></td>
    </tr>
    <tr>
      <td><b>资料答疑智能体</b><br/>绑定当前授权课件与已审校讲稿，支持全文检索与分段读取；用通俗例子解答概念并标注引用页码。</td>
      <td><b>客观与交互题辅导智能体</b><br/>感知公开题干、学生当前选项/交互控件现场状态与知识点进度，围绕概念辨析启发追问。</td>
      <td><b>编程题辅导智能体</b><br/>读取公开题干、代码草稿与最新公开样例运行报错，拆解逻辑疑点；需示例时仅给异题 2–5 行短代码。</td>
      <td><b>单元测验守护（零 AI 介入）</b><br/>主持单题/整卷切换的章节测验，统一交卷锁卷并由隔离沙箱判分；日常提供学镇引导与成长见证。</td>
    </tr>
  </tbody>
</table>

#### 学生侧智能体核心设计机制

- **架构级防泄题（答案零暴露）**：题目的标准答案、参考代码与隐藏测试用例仅留在后端判定层，**绝不进入大模型提示词、上下文或工具返回值**；模型仅拥有只读检索工具，没有任何改分、解锁或直接通过关卡的权限。
- **实时学习现场状态感知**：仅当学生明确发送问题时触发模型调用，服务端自动冻结并核验当前阅读页码、作答草稿、交互题公开状态或最新运行反馈，学生直接问“这一步为什么报错”即可获得精准点拨。
- **三阶分层启发式引导（导而不代）**：尚未动手时给出概念切入点；已有草稿或报错时直指具体疑点引导自查；多轮卡壳时仅以不同场景的简短代码示范核心语法，把最终编码留给学生完成。
- **严格隔离与预算可控**：会话按「学生 × 班级 × 活动/资料」隔离；长对话自动触发上下文摘要压缩；支持管理员统一维护全站开关、模型连接、单次请求预算与每名学生跨班累计每日提问上限。**走路、翻页、播音、对白与普通试运行全程零模型调用。**

---

### 教师侧：全流程 AI 备课与学情洞察工作台

教师工作台以 **「AI 生成加速 + 教师人工审校把关」** 为核心理念，支持 **一课多班**（课程内容全课共享，名册、开放排期与成绩按班隔离）及 **七步开课引导**：

| 教师侧 AI 能力模块 | 核心功能亮点 | 质量与安全把关 |
| --- | --- | --- |
| **AI 授课与语音伴学** | 批量/ZIP 上传 PDF 与 PPTX 课件，一键串联 **「原文整理 → 整册逻辑校准 → 分级口播讲稿 → 语音合成」**；支持低文本碎片页自动附页图多模态识别，以及**教师个人声音复刻与朗读风格定制**。 | 原页图像、整理稿、原始文本与讲稿同屏审校；仅**已接受且指纹有效**的讲稿向学生开放并可合成配音，原文改动自动标失效提醒复核。 |
| **AI 知识建构与课程知识图谱** | 按章节自动抽取「课程 → 章 → 节 → 知识点」结构并精准绑定原始课件页码，支持**树形 / 环形 / 列表**三视图缩放浏览，一键导出 **XMind 思维导图、Excel 清单与 Word 大纲**。 | 知识点与关联题库、待审讲稿实时联动，点击待审批卡片直达对应课件首个待审页。 |
| **AI 智能生题、交互题与组卷** | 支持按章节与知识点定向生成四类客观题（单选/多选/判断/填空）及三类 Python 编程题（**程序填空 / 程序改错 / 程序设计**）；内置**交互练习题**（HTML/CSS/JS 沙箱）编辑器与在线试答；支持蓝图缺口补题与 A/B 平行卷组卷，导出 Word / 学习通格式。 | 编程题生成内置沙箱盲解验题与初始代码反送分校验；**所有 AI 生题进入待审草稿池**，须经教师人工复核通过方可入库发布。 |
| **学情洞察、评测管理与进镇体验** | 全课活跃覆盖、章节四阶段推进总览、班级横向对比、**高频错题与助教提问热点诊断**；提供**学生 × 任务矩阵**、成绩单 CSV 导出、服务器判题队列监控，以及教师专属 **「进入小镇」独立体验存档**。 | 教师体验存档与正式学生名册和班级统计严格隔离；支持**格式 4 完整课程目录包**跨服务器导出、差异预览与幂等导入。 |

---

## 青松学镇像素学习世界

**青松学镇**是一张 56×44 绘本柔和色阶的 2D 像素学习小镇，学生在单一 Phaser 世界画布中自由漫游，打开任何学习工作区时，透明卡片间隙依然看得见小镇风景与呼吸感：

- **清晰的校园空间与四馆闭环**
  - **星松广场**居中连接四方石板大道：北往 **镇长办公室**（章节测验），西往 **小镇图书馆**（伴学课件与视频），东往 **教学工坊**（客观题与交互练习），东南往 **练习会馆**（Python 编程实战）。
  - 外围环绕 **松岚 / 书香 / 花篱 / 听涛** 四座风貌民居、西北 **翡翠矿洞与悬崖飞瀑**、东北 **社区菜圃** 与东南 **镜湖观景栈桥**，支持点击建筑名牌或打开地图按路网加权自动寻路。
- **晨昼暮夜连续光影 & 晴雨双氛围**
  - 默认随本机时间平滑插值 **清晨 / 晴昼 / 黄昏 / 星夜** 光色与晴雨天气，呈现暖琥珀路灯、夜间屋窗暖光、动态水面与瀑布、落樱花瓣、星夜萤火与细雨涟漪；支持在「设置 → 界面」随时手动切换心仪时辰与天气，并完整遵循减少动效偏好。
- **有温度、不重复的鲜活交互（全程零模型调用）**
  - **四位核心教学角色**：根据学生真实任务进度与当前小镇时辰/天气，从多套人设文案池中**防连续重复**随机问候与反馈，并可在对话中随时听取专属学习小贴士或青松学镇趣事。
  - **6 位漫步居民与 2 位菜圃农人**：小禾、阿远、清岚、知夏、林溪、周扬与菜圃里的田伯、麦青各具多条日常与雨夜彩蛋对白。
  - **5 只可抚摸小动物与 16 处户外小交互**：广场打盹的橘猫团子、书香巷巡逻的花猫墨墨、菜圃小白兔、草甸棕兔、林间赤狐；以及藏着 18 条《Python 之禅》与避坑签文的 **星松许愿泉井**、**风铃晶柱**、**工坊篝火**、**露天书架**、**农园鲜果摊**、**政务/工坊信箱**、**观景栈桥**与三处林荫长椅。
- **面向百人课堂打磨的学习工作区**
  - **课件伴学阅读**：浏览器内原页自适应渲染 PDF/PPTX，已审校配音课件常驻紧凑播放条与逐句同步字幕，保留阅读位置并记录服务端有效阅读证据。
  - **知识点动态补题练习**：支持固定题单与按知识点目标抽题，首次答错自动从同知识点题池追加巩固题，所有题目答对并订正通过方记完成。
  - **丝滑的 Python 编程台**：集成按需加载的 Monaco 编辑器与 Python 3.12 标准库补全；**Pyodide 0.27.7 运行时单次拉取并全局内存复用**，配合预压缩 `.gz` 传输（约 5.82 MB）应对大班并发；结果区内置公开样例可视化字符级 Diff 对比。

---

## 系统架构与评测安全

```mermaid
flowchart TB
    subgraph Client["浏览器双端独立应用（主题与状态隔离）"]
        Student["学生学习端 /world<br/>Vue 3 + Pinia + Phaser 3<br/>Monaco + PDF.js + Pyodide WASM 沙箱"]
        Teacher["教师教学工作台 /teacher/<br/>React + TypeScript + shadcn/ui<br/>课程图谱 · 讲稿审校 · 智能出题 · 学情洞察"]
    end

    subgraph Edge["同源反向代理 Nginx"]
        Proxy["静态产物分发（gzip_static）与 /api 转发"]
    end

    subgraph Core["FastAPI 模块化领域单体（backend/app）"]
        Auth["鉴权与权限隔离<br/>学号/工号 · 一课多班 · 教师体验身份"]
        Learn["教学与进度引擎<br/>章节任务点 · 阅读证据 · 补题练习 · 锁卷测验"]
        Agent["受控学生助教 create_agent<br/>答案物理隔离 · 状态冻结 · 额度与摘要压缩"]
        Studio["课程工作室与授课流水线<br/>原文整理 · 整册校准 · TTS 声音复刻 · AI 生题"]
    end

    subgraph Infra["隔离执行与持久化基础层"]
        DB[("PostgreSQL<br/>业务数据与持久化任务队列")]
        Storage[("私有文件存储<br/>本地卷 / S3 鉴权流")]
        Judge["go-judge 隔离容器<br/>仅内网 · 仅 Python · cgroup/seccomp"]
        Conv["LibreOffice 转换容器<br/>禁网 · 非 root · 只读输入"]
        LLM["外部大模型 / TTS 供应商<br/>Fernet 加密密钥 · 按需显式调用"]
    end

    Student --> Proxy
    Teacher --> Proxy
    Proxy --> Core
    Core --> DB
    Core --> Storage
    Learn --> Judge
    Studio --> Conv
    Agent --> LLM
    Studio --> LLM
```

### 双层 Python 代码评测边界

| 场景 | 执行位置 | 职责与安全边界 |
| --- | --- | --- |
| **练习公开样例试运行 & 练习正式提交** | 浏览器 `opaque-origin` sandbox iframe + Pyodide WASM Worker（`connect-src 'none'` 禁网） | 零后端排队延迟，支持超时保护与随时中止；练习提交重新运行全部公开样例并由后端校验回执幂等记录完成，不进入服务器判题队列。 |
| **章节测验代码评判** | 独立 `go-judge` 容器（无宿主机端口，仅 API 内网通信，非 root UID + cgroup/seccomp 隔离） | 统一交卷后原子锁卷并写入数据库持久队列，服务端逐例比对公开与隐藏用例；隐藏用例与预期输出永不外泄，未知派发先对账不盲目重送。 |

---

## 快速开始

> 当前交付以桌面 Chromium（1920×1080）与键盘鼠标为基准；支持 Docker Compose 一键部署与本机轻量开发两种方式。完整部署、升级与故障排查见 [开发手册](docs/development.md)。

### 方式一：Docker Compose 全栈一键启动（推荐）

默认一条命令拉起 `db`（PostgreSQL）、`judge`（go-judge Python 沙箱）、`converter`（PPT 转换器）、`api`（FastAPI）与 `web`（Nginx + 双端静态产物）五个服务。

**1. 克隆仓库并准备私有环境文件**

```bash
git clone https://github.com/LangYiSheng/python-play-tutor.git
cd python-play-tutor
cp deploy/.env.example deploy/.env
```

编辑 `deploy/.env`，为以下关键项填入独立随机值与首个管理员信息（`AI` 与 `TTS` 配置可先留空，启动后也可在后台「全站设置」中图形化配置）：

- `REBORN_DB_PASSWORD`：数据库密码
- `REBORN_GO_JUDGE_AUTH_TOKEN`：判题服务内网令牌
- `REBORN_CONVERTER_TOKEN`：PPT 转换器内网令牌（至少 24 位）
- `REBORN_ADMIN_STUDENT_ID` / `REBORN_ADMIN_PASSWORD`：首次启动自动初始化的管理员账号（工号为纯数字，密码至少 8 位且不能与工号相同）

**2. 启动服务并验证健康状态**

```bash
docker compose --env-file deploy/.env -p pythontopia-reborn -f deploy/compose.yml up --build -d --wait
curl http://127.0.0.1:15174/api/health
```

**3. 默认访问入口**

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| **学生端 · 青松学镇** | `http://127.0.0.1:15174/` | 学生使用学号登录进入「青松学镇」像素世界 |
| **教师教学工作台** | `http://127.0.0.1:15174/teacher/` | 教师与管理员使用工号登录备课、开班与查看学情 |
| **API 健康检查** | `http://127.0.0.1:18081/api/health` | 验证 FastAPI 与数据库连接状态 |

**4. 首次上手三步走**

1. 使用环境变量配置的管理员账号登录 `http://127.0.0.1:15174/teacher/`，在「全站设置」按需配置学生助教、讲稿生成与语音合成接口，并可创建教师账号。
2. 新建课程或将格式 4 课程目录包放入 `data/course/` 后在后台预览导入，跟随 **七步开课引导** 完成建班、导入学生名册、准备课件与开放章节。
3. 点击班级行的 **「进入小镇」** 即可以教师专属体验身份进入青松学镇预览学习流程，或让正式学生通过首页学号登录体验。

<details>
<summary><b>方式二：本机轻量开发启动命令（SQLite + Vite 热更新）</b></summary>

前置环境：Python 3.12 / 3.13、Node.js 22。

**1. 启动后端（仓库根目录执行，PowerShell 示例）**

```powershell
New-Item -ItemType Directory -Force .tmp
$repo = (Get-Location).Path
$env:REBORN_DATABASE_URL = 'sqlite:///' + (Join-Path $repo '.tmp/local-dev.db').Replace('\', '/')
$env:REBORN_STORAGE_ROOT = Join-Path $repo '.tmp/local-dev-storage'
$env:REBORN_ENV = 'development'
Set-Location backend
python -m venv .venv
./.venv/Scripts/Activate.ps1
python -m pip install -r requirements.lock
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 18081
```

**2. 启动学生端（另开终端）**

```powershell
Set-Location frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 15174
```

**3. 启动教师工作台（另开终端）**

```powershell
Set-Location admin
npm ci
npm run dev -- --host 127.0.0.1
```

访问 `http://127.0.0.1:15174/` 进入学生端，访问同域 `http://127.0.0.1:15174/teacher/` 进入教师工作台。更多数据库、PostgreSQL 容器与测试专项说明见 [开发手册](docs/development.md#本机开发)。

</details>

---

## 技术栈一览

| 层级 | 核心技术 |
| --- | --- |
| **学生游戏端（`frontend/`）** | Vue 3 · TypeScript · Pinia · Vue Router · Phaser 3 · Monaco Editor · PDF.js · Pyodide 0.27.7 · Lucide Vue |
| **教师工作台（`admin/`）** | React · TypeScript · Tailwind CSS · shadcn/ui · Lucide React |
| **后端服务（`backend/`）** | Python 3.12/3.13 · FastAPI · SQLAlchemy · Alembic · PostgreSQL（开发可用 SQLite）· LangChain `create_agent` |
| **沙箱与基础设施（`deploy/`）** | Docker Compose v2 · Nginx（`gzip_static`）· go-judge v1.14.1 · LibreOffice Converter · Fernet 凭据加密 |

---

## 项目结构

```text
python-play-tutor/
├── frontend/        # 学生端「青松学镇」Vue 3 + Phaser 3 应用、工作区组件与单元/E2E 测试
├── admin/           # 教师端独立 React + shadcn/ui 教学工作台（课程工作室、知识图谱、学情统计）
├── backend/         # FastAPI 模块化单体（鉴权、章节任务、受控助教、授课配音、课程工作室、包交换）
├── shared/          # 前后端与双端共享的固定世界地图配置（world.json）、题型与交互练习契约
├── scripts/         # 青松学镇地图生成器、世界可达性校验、资产存在审计、文档与模块边界检查
├── deploy/          # 五服务 Compose 编排、Python-only go-judge 沙箱与 PPT 转换容器定义
├── assets/          # 保留素材源及上游署名、授权核验记录
├── docs/            # 产品说明、已确认需求、系统架构、API 契约、界面规范与开发手册
└── data/course/     # 本地私有课程包交换区（已忽略，不纳入 Git 与镜像）
```

---

## 文档导航

本项目维护单一事实源的公开规范文档，所有文档链接与锚点均通过 `node scripts/check-docs.mjs` 校验：

| 主题 | 文档入口 |
| --- | --- |
| 文档索引与维护规则 | [docs/README.md](docs/README.md) |
| 产品能力、学习流程与支持范围 | [docs/product.md](docs/product.md) |
| 已确认需求与稳定约束编号 | [docs/requirements.md](docs/requirements.md) |
| 系统架构、数据流与模块边界 | [docs/architecture.md](docs/architecture.md) |
| HTTP 接口、字段与权限契约 | [docs/api-contract.md](docs/api-contract.md) |
| 课程格式 4、任务规则与授课讲解规范 | [docs/content-authoring.md](docs/content-authoring.md) |
| 交互练习题编写指南与沙箱接口 | [docs/interactive-practice-authoring.md](docs/interactive-practice-authoring.md) |
| 学生游戏端 & 教师后台界面设计规范 | [docs/design/README.md](docs/design/README.md) |
| 安装、部署、配置、排查与本机验证手册 | [docs/development.md](docs/development.md) |
| 开发协作约定与核心业务边界 | [AGENTS.md](AGENTS.md) |

---

## 许可与素材声明

- 本项目原创代码、文档、界面编排与原创资产按 [LICENSE](LICENSE)（Source-Available Notice）执行，当前阶段仅供评审、演示、课程验收与团队协作查看，未另行书面授权不开放外部复用。
- 第三方像素美术、立绘、字体、音频与开源软件库分别遵循其上游许可，完整来源与署名记录见 [LICENSE-ART.md](LICENSE-ART.md) 与 [docs/legal/open-source.md](docs/legal/open-source.md)。
- 真实课程课件、音视频与环境凭据由部署者私有维护，不随公开仓库分发；缺少模型、语音、转换或判题服务时，界面如实展示不可用状态。
