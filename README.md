<div align="center">

# 🌲 游戏化Python教学智能体

**把高校《Python 程序设计》课堂，搬进一座会思考的像素小镇「青松学镇」✨**

一边逛小镇、撸橘猫、和 NPC 聊天，一边在专职 AI 助教的启发下完成「读课件 → 练思维 → 写代码 → 做测验」🐍

<p>
  <img src="https://img.shields.io/badge/学生端-Vue_3_%2B_Phaser_3-2e6f5e?style=flat-square" alt="Vue 3 + Phaser 3" />
  <img src="https://img.shields.io/badge/教师端-React_%2B_shadcn%2Fui-334155?style=flat-square" alt="React + shadcn/ui" />
  <img src="https://img.shields.io/badge/后端-FastAPI_%2B_LangChain-0f766e?style=flat-square" alt="FastAPI + LangChain" />
</p>

</div>

---

## 💡 为什么做这个项目？

上 Python 入门课，学生和老师常常各自头疼：刷题网站太枯燥、上机报错没人立刻帮着看、直接问通用 AI 又容易直接抄答案，老师备课出题还特别累。

我们想做一个**学生愿意打开、老师用着省心、课堂里真正可控**的 Python 学习系统：

| 对比一下 | 传统刷题网站 | 通用 AI 聊天框 | 🌲 游戏化Python教学智能体 |
| --- | --- | --- | --- |
| **学习氛围** | 列表刷题，容易犯困 😴 | 纯白聊天框，缺乏节奏 | 逛「青松学镇」像素校园，学完一章超有成就感 🎮 |
| **辅导方式** | 只告诉你“通过/错误” | 一问就直接吐出完整源码 | **不泄露标准答案**，一步步启发你自己想明白 🧠 |
| **上下文理解** | 无对话辅导 | 得反复复制题干和报错 | 自动知道你在看哪页课件、写了哪行代码 👀 |
| **教师备课** | 全靠手工整理与出题 | 零散生成，容易跑偏超纲 | AI 帮做配音讲稿、知识图谱与出题，老师审核把关 ✅ |

---

## 🤖 学生与教师的 AI 教学伙伴

### 🎓 学生端：四位驻馆角色 & 专职 AI 助教

走进青松学镇的四座场馆，四位性格鲜明的老师各司其职。阅读、做题和写代码各自配有专职 AI 助教，测验时自动关闭助教保证公平：

<table>
  <thead>
    <tr>
      <th align="center" width="25%">📚 小镇图书馆 · 图书管理员</th>
      <th align="center" width="25%">🧪 练习屋 · 教授</th>
      <th align="center" width="25%">💻 编程实验室 · 编程教练</th>
      <th align="center" width="25%">🏛️ 镇长考场 · 镇长</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/librarian_doc.png" width="132" alt="图书管理员" /></td>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/professor.png" width="132" alt="教授" /></td>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/arena_guard.png" width="132" alt="编程教练" /></td>
      <td align="center"><img src="frontend/public/assets/pixel/portraits/galgame/mayor_py.png" width="132" alt="镇长" /></td>
    </tr>
    <tr>
      <td><b>资料答疑助教</b><br/>陪你读课件与讲义，结合当前页码通俗讲清概念，并标出参考出处。</td>
      <td><b>客观题练习助教</b><br/>看懂你选了什么、卡在哪里，用生活小例子和追问帮你理顺思路。</td>
      <td><b>编程练习助教</b><br/>读懂你的代码草稿与报错，点出逻辑疑点；绝不直接代写完整答案。</td>
      <td><b>章节考试主持</b><br/>负责章节考试与成长记录；考试期间自动关闭 AI，公平验收学习成果。</td>
    </tr>
  </tbody>
</table>

- 🔒 **从根源防泄题**：标准答案、隐藏测试用例与参考代码完全不给大模型，AI 既猜不到也改不了分。
- 👀 **懂你正在学什么**：提问时自动带上当前课件页码、作答草稿与运行报错，直接问“这里为什么错”就行。
- 🧭 **循序渐进启发**：先给思路提示，再帮你定位疑点，实在卡住也只举个不同的简短小例子，留给你自己写出来。
- 🌿 **安静不打扰**：走路、聊天、翻页、试跑代码都不消耗大模型，只有你主动提问才会唤醒助教。

---

### 🧑‍🏫 教师端：全流程 AI 备课小帮手

独立的教师教学工作台支持「一课多班」与七步开课引导，用 AI 帮老师省下大量重复备课时间，所有内容均由老师审核后再发布给学生：

- 🎙️ **AI 课件讲解与声音复刻**：上传 PDF/PPT 后自动整理原文并生成逐页口播讲稿，老师审校通过后还能用**自己的声音**合成伴学配音。
- 🕸️ **自动生成课程知识图谱**：按章节梳理知识点并关联课件页码，支持树形、环形与列表视图，一键导出思维导图与教学大纲。
- ✍️ **AI 智能出题与组卷**：按章节和知识点生成客观题和 Python 编程题，经教师审核后使用。学生可以在客观练习中**排列代码块、比较两段程序并举出反例**。教师可另行组建和导出 A/B 卷。
- 📊 **班级学情一目了然**：自动统计高频错题、助教提问热点与各章进度；老师还能点击「进入小镇」用专属体验存档亲自试玩，不影响正式学生数据。

---

## 🏡 欢迎来到「青松学镇」

在像素绘本风格的 **青松学镇** 里，学习不再是冷冰冰的表单页面：

- 🗺️ **自由探索的四馆校园**：以星松广场为中心，漫步前往图书馆、练习屋、编程实验室和镇长考场；还能逛逛松岚、书香、花篱、听涛四座小屋，去东北菜圃、西北飞瀑矿洞和东南镜湖栈桥吹吹风。
- 🌦️ **晨昼暮夜 & 晴雨变换**：跟随现实时间自然流转清晨、晴昼、黄昏、星夜与细雨，亮起暖黄路灯与萤火虫；想看哪个时辰或天气，在设置里随时切换。
- 💬 **鲜活不重样的镇民与小动物**：
  - 四位教学角色会根据你的真实进度与天气说出不同的问候和反馈，还能找他们听几句**学习小贴士**或**学镇趣闻**。
  - 路上有 6 位散步镇民、2 位菜圃农人，随时打招呼听听不一样的日常闲聊。
  - 广场打盹的橘猫团子 🐱、书香巷的花猫墨墨、菜圃小白兔 🐰、草甸棕兔和瀑布旁的林间赤狐 🦊 都可以互动撸一撸！
  - 还有 16 处户外小彩蛋：投币会冒出《Python 之禅》与编程签文的**星松许愿泉井**、轻碰会响的**风铃晶柱**、暖烘烘的**练习屋篝火**、**露天书架**、**鲜果摊**与各种神秘**信箱**。
- 📖 **清爽顺手的学习小工具**：
  - 课件原页阅读，带逐句同步字幕和语音伴学 🎧
  - 做错题自动补一道同知识点练习，趁热把薄弱处补牢 🎯
  - 打开就能写 Python 并立刻试跑公开样例，错在哪里直观高亮对比 ⚡
  - 测验支持单题和整卷自由切换，交卷后由隔离沙箱公正判分 🛡️

---

## 🚀 快速开始

### 🐳 Docker Compose 一键启动（推荐）

一条命令拉起数据库、Python 判题沙箱、课件转换器、后端与双端 Web：

```bash
# 1. 克隆仓库并准备环境配置
git clone https://github.com/LangYiSheng/python-play-tutor.git
cd python-play-tutor
cp deploy/.env.example deploy/.env
```

打开 `deploy/.env`，填好数据库密码、判题/转换令牌以及首个管理员账号（AI 和语音接口可先留空，启动后在教师后台页面里填就行），然后启动：

```bash
# 2. 启动全部服务
docker compose --env-file deploy/.env -p pythontopia-reborn -f deploy/compose.yml up --build -d --wait

# 3. 检查服务是否就绪
curl http://127.0.0.1:15174/api/health
```

启动后可从以下地址进入系统。

- 🌲 **青松学镇官网** [http://127.0.0.1:15174/](http://127.0.0.1:15174/)
- 🎮 **学生登录** [http://127.0.0.1:15174/login](http://127.0.0.1:15174/login)
- 🧑‍🏫 **教师教学工作台** [http://127.0.0.1:15174/teacher/](http://127.0.0.1:15174/teacher/)

> 第一次使用：用管理员账号登录 `/teacher/`，跟着「开课引导」建班、导入课程包与学生名册，就可以进入青松学镇啦！

<details>
<summary><b>💻 本机轻量开发（SQLite + 热更新，点击展开）</b></summary>

需要 Python 3.12/3.13 与 Node.js 22。

```powershell
# 1. 后端（仓库根目录）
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

```powershell
# 2. 学生端（另开终端）
Set-Location frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 15174
```

```powershell
# 3. 教师端（另开终端）
Set-Location admin
npm ci
npm run dev -- --host 127.0.0.1
```

完整部署、升级与排查命令见 [开发手册](docs/development.md)。

</details>

---

## 📂 项目结构与文档

```text
python-play-tutor/
├── frontend/      # 学生端「青松学镇」（Vue 3 + Phaser 3）
├── admin/         # 教师教学工作台（React + shadcn/ui）
├── backend/       # 后端服务（FastAPI + SQLAlchemy + LangChain）
├── shared/        # 共享世界地图配置与题型契约
├── deploy/        # Docker Compose、判题沙箱与转换器配置
├── scripts/       # 地图生成、资源校验与边界检查脚本
└── docs/          # 产品、架构、接口与开发文档
```

想了解详细的技术架构、接口约定或编写课程内容？请按需查阅：

- 📘 [产品能力与学习流程](docs/product.md) · [已确认需求](docs/requirements.md)
- 🏗️ [系统架构与安全边界](docs/architecture.md) · [HTTP 接口契约](docs/api-contract.md)
- 📦 [课程内容配置与格式 5、6 课程包](docs/content-authoring.md) · [代码排序题与代码辨析题](docs/content-authoring.md#代码排序题与代码辨析题)
- 🎨 [界面设计规范](docs/design/README.md) · [安装部署与开发手册](docs/development.md) · [协作约定](AGENTS.md)

---

## 📄 许可与说明

- 本项目原创代码、文档与原创美术按 [LICENSE](LICENSE) 执行（当前阶段仅供评审、演示、课程验收与团队协作查看）。
- 第三方像素素材、立绘、字体与开源库遵循各自上游许可，署名记录见 [LICENSE-ART.md](LICENSE-ART.md) 与 [第三方清单](docs/legal/open-source.md)。
- 真实课程课件与音视频由部署者私有维护，不随公开仓库分发。
