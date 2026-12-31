# HTTP接口契约

All routes use /api. JSON fields use snake_case. Bearer session authentication is required except auth/login and health. Student requests carry explicit classroom_id. Public registration is closed. Errors return detail; malformed inputs return422. All public timestamps include an explicit UTC offset; release inputs must carry a timezone and are normalized to UTC before storage.

## Session and classes

- Public user fields additionally include `must_change_password`. POST /auth/password {current_password?,new_password} requires an authenticated session and an 8–200 character new password different from the login identifier and current password. Only accounts with server-side `must_change_password: true` may omit `current_password`; other accounts must provide and validate it. A supplied current password is always validated. The operation atomically revokes all sessions and returns a new {access_token,user} session for this client. Login accepts 1–200 characters so existing credentials keep working. Newly set passwords use the common length rule. Temporary-password accounts may only call /auth/me, /auth/password and /auth/logout until changed; other authenticated endpoints return403.
- GET /teacher/classrooms/{id}/students returns student roster {id,student_id,name,must_change_password,disabled} for active and archived classrooms (archived classrooms are read-only). POST same path {students:[{student_id,name}]} supports single additions and bulk import on active classrooms, creates up to 500 students and memberships atomically, and returns {created,bound,existing}; new student IDs must be at least 8 digits because they also serve as temporary passwords. Existing classroom students are skipped without modifying credentials; existing regular students can join the class while keeping their credentials. Staff and preview IDs reject the entire request. Concurrent duplicate writes return409 without partial creation.
- POST /teacher/classrooms/{id}/students/import-preview accepts multipart `file`: UTF-8 or GB18030 CSV or single-worksheet XLSX, 2MB, at most 500 students. Scans up to the first 20 rows and 50 columns to detect a header row containing both `学号` and `姓名` columns (preferring dedicated single-keyword columns and leftmost matches on duplicates). Text student IDs only, no formulas in matched headers or selected columns, bounded archive expansion. Returns `{students:[{student_id,name,action:create|bind|existing}],detected_columns:{header_row,student_id_header,student_id_column,name_header,name_column}}`; preview is read-only on active classrooms, confirmation uses the create endpoint and revalidates authorization and conflicts. GET /teacher/roster-template?fmt=xlsx|csv returns a downloadable XLSX (with text-formatted student ID cells) or UTF-8 BOM CSV roster template for authenticated teachers.
- GET /teacher/classrooms/{id}/reset-chapters returns the ordered chapters `{id,order_index,title,release_status}` of the classroom's course (active or archived, teacher/admin only) for chapter-scoped progress reset selection.
- POST /teacher/classrooms/{id}/students/batch {student_ids:[string],action:reset-password|remove|reset-progress,reset_scope?:all|chapters,chapter_ids?:[int]} accepts 1–500 student IDs and returns {affected} (plus `deleted` counts on `reset-progress`). Only students already in the owned classroom may be targeted; any invalid target rejects all changes. Reset password sets each password to their own student ID, revokes sessions and requires password change (shorter legacy IDs require a custom temporary password from an administrator). Remove only deletes this membership, preserving accounts, other classrooms and learning evidence. Reset progress clears either all classroom learning records & player position (`reset_scope="all"`) or only the selected chapters' reading/exercise/practice/assessment/quest records (`reset_scope="chapters"`, reconciling `PlayerPosition` back to the furthest unlocked chapter when needed), rejecting with 409 if any targeted student has in-flight judge submissions or active assistant calls. Teachers cannot reset staff passwords; all staff change their own password with the old password.
- POST /teacher/classrooms/{id}/town-session `{chapter_id?}` creates or reuses a dedicated student identity for the authenticated teacher and selected classroom, optionally placing that preview student directly at the specified chapter's plaza only if the chapter is open in that classroom, then returns `{access_token,token_type,user}` with `user.town_preview: true`. Access requires classroom management and an installed course; an unknown or out-of-course `chapter_id` returns 404/403 and a chapter that is not open returns 403. The token can play only in the bound classroom and depends on the issuing teacher session remaining valid. Teacher logout, password changes, account suspension and loss of classroom access revoke preview access. The preview identity is omitted from class membership and teacher learning statistics. It cannot log in with a password or join additional classes.

- POST /auth/login {student_id,password} -> {access_token,user:{id,student_id,name,role,dev_tools_enabled}}. GET /auth/me returns the same public user fields; POST /auth/logout. `student_id` is a string of 1–32 ASCII digits, trimmed at the boundary, preserving leading zeroes. All roles use this field, interpreted as the work number for staff. The database enforces uniqueness across roles. Invalid credentials and disabled accounts return 401. The former POST /auth/register route returns 404. Unassigned legacy accounts must receive a real login identifier before they can log in.
- GET /classrooms returns authorized classroom summaries {id,name,course_id,course_name,teacher_id,teacher_name,status}; by default only active classrooms are returned. Teachers and administrators may pass `?include_archived=true` to also list archived classrooms (active first); students and preview identities always receive only active classrooms. Teacher names are returned without work numbers. join_code is included only for the owning teacher/admin on active classrooms, never for archived classrooms or student members. POST /teacher/courses/{course_id}/classrooms {name} (teacher); POST /classrooms/join {join_code}; DELETE /teacher/classrooms/{id}/members/{user_id} (owner/admin, active classrooms only). Authorized teacher progress/member details use `student_id` instead of email (nullable only for unassigned legacy users).
- 班级管理列表 `GET /teacher/classrooms/management` 按任课范围返回班级。改名使用 `PATCH /teacher/classrooms/{id}`，归档使用同路径下的 `POST /archive`，恢复已归档班级使用 `POST /restore`（课程排他锁下校验无正式学生已加入同课程其他在教班，冲突返回 409），仅管理员可调用 `POST /teacher/courses/{course_id}/transfer` 转交整门课。正式删除使用 `DELETE /teacher/classrooms/{id}`，有学习记录时仅管理员可执行。归档保留成员关系且支持教师只读查看名册、报表、发布记录、学生档案与评测记录。正式删除解除成员关系并保留历史，原班任课教师及管理员通过管理列表的 `?deleted=true` 查找已删除班级，使用 `GET /teacher/classrooms/{id}/history` 和 `/history/{student_id}` 只读查阅。这里的 student_id 路径参数是学生内部用户 ID。
- `PATCH /teacher/courses/{course_id}` 接收 `name` 和 `expected_revision`，由管理员或课程负责人修改课程名。成功后返回课程实例，版本不匹配且名称有变化时返回 409。
- `GET /teacher/courses/{course_id}/deletion-preview` 由管理员或课程负责人查看删除影响，返回 `name,revision,confirmation,can_delete,blocked_reason,counts`。数量覆盖所属教学班、受影响的正式学生、阅读记录、提交、测验试卷及课程内容。管理员或课程负责人确认后调用 `DELETE /teacher/courses/{course_id}`，在查询参数中带上 `expected_revision` 和 `confirmation`。成功返回 204，在同一事务内删除课程、所有所属班级和这些班级的学习数据。删除预览已过期、相关任务仍在执行或存在跨课程引用时返回 409。
- 全站账号列表 `GET /admin/accounts?role=teacher|student` 返回含 `disabled` 的可分页记录，支持查询 `q` 和 `classroom_id`。创建教师 `POST /admin/teachers {student_id,name,password?}`，省略密码则使用工号，工号不足8位时须设置密码，重复工号返回409。以 `/admin/accounts/{user_id}` 为基址，`PUT /name {name}` 修改姓名，`PUT /status {disabled}` 停用或启用，`POST /reset-password {password?}` 设置临时密码（教师须提供密码），`DELETE` 永久删除并返回204。停用撤销现有会话。删除事务与关联记录一并提交，管理员和体验账号禁止单独删除。全局概览 `GET /admin/overview` 汇总各班学习任务、资料合成及代码评测。以上路由均须管理员身份。
- `POST /admin/students {student_id,name}` 创建尚未关联班级的学生账号，成功返回 `201` 和 `{id,name,student_id}`。学号保留前导零，须为 8–32 位数字，并作为初始密码，首次登录须修改。学号已占用时返回 `409`。该路由须管理员身份。
- `GET /world?classroom_id=…` 返回 `relocated`、学生位置 `player`（含 `map_revision`）、当前所在关卡章节 `current_chapter_id`、按序已解锁章节列表 `unlocked_chapter_ids`、当前章节地图详情 `chapter_map:{chapter_id,map_mode,map_revision,map_config,map_compiled,relocated_reason}`、四个固定 NPC、已开放章节（含各章 `map_mode,map_config,map_revision`）及建筑入口。课程首章 `map_mode="fixed_hub"` 复用平台经典主镇，后续章节 `map_mode="procedural"` 下发预编译几何；若原所在章暂停开放或被前置章锁定，自动回落到当前可进入的前沿开放章（无开放章时为 `null`）；若本章室外地图已重生成而原保存点位于室外，自动重定位至新广场晶柱旁并返回 `relocated:true`、`chapter_map.relocated_reason="map_regenerated"`。
- `PUT /world/position` 接收 `classroom_id,map_key,tile_x,tile_y,direction,chapter_id?,map_revision?`，校验当前地图与当前章节室外可达位图，返回 `{...player,relocated}`（若室外 `map_revision` 或 `chapter_id` 过期则拒绝旧坐标写入，重定位至当前章广场并返回 `{...player,relocated:true,relocated_reason,world}`）。`POST /world/transition` 接收 `classroom_id,portal_id,chapter_id?,map_revision?`，校验班级、所在地图和与对应场馆入口的距离，返回 `{player,world,relocated}`；学生位于室内期间教师更新室外地图不会打断室内操作，学生从室内出门（`*_exit`）时自动落在新地图对应场馆门前锚点并附 `world.chapter_map.relocated_reason="outdoor_map_updated_on_exit"`。`POST /world/chapter-travel` 接收 `classroom_id,mode(statue|map_teleport|next_chapter|prev_chapter),target_chapter_id?,chapter_id?,map_revision?`，先核对来源章节与室外地图修订（过期时返回 `{player,world,relocated:true,current_chapter_id}`），再校验班级、目标开放章节、按序解锁状态及交互点邻近（`next_chapter` 校验本章出口，`prev_chapter` 校验本章入口，`statue` 校验广场传送晶柱，`map_teleport` 支持室内外直达目标章传送晶柱），成功返回 `{player,current_chapter_id,world}`。

## Development and preview progress reset

- `User.dev_tools_enabled` is true for a regular student only when the API process explicitly has both `REBORN_ENV=development` and `REBORN_DEV_TOOLS=1`. It is also true for a dedicated teacher preview student, whose session has `town_preview: true`. The capability comes from the server.
- `POST /dev/progress/reset {classroom_id,confirmed:true}` requires the authenticated student to belong to that classroom. The body cannot select another user. Explicit confirmation is required. Invalid input returns 422, unauthorized role or membership is rejected, and unfinished judge/assistant work returns 409 without clearing progress.
- 全部重置返回 `{ok,user_id,classroom_id,deleted,preferences}`。事务清理本人在该班的关卡、松荫集进度及课程已见题目记录，并重置本人账号的引导进度与静音开关。`preferences` 为重置后的账号偏好快照，保留键位和版本已读记录。客户端收到成功回执后清除本人该班的阅读位置、草稿和会话恢复指针，再从出生点进入。账号、成员关系、服务端答疑审计和预算记录保留。
- The ordinary `/dev/progress/reset` route is registered only when both explicit development switches are enabled. `POST /teacher-town/progress/reset` accepts the same confirmation and response shape, and authorizes only the teacher preview identity in its bound classroom. This route is available to that identity in production as well.

## Learning and formal submissions

- 学生调用 `GET /chapter-tasks` 时，响应中的 `wallet` 返回该班补齐升星奖励后的松果余额、累计获得与累计支出。学生端据此在退出活动时更新余额。

- 无限训练场的 `GET /training-arena/options?classroom_id=…` 返回本人的可选章节与知识点，含教师体验的演示通行或单章直达授权。`POST /training-arena/sessions` 的 `chapter_ids` 省略或为空时使用全部已解锁章，显式选章时知识点须属于所选章节。抽题、续抽、判题与助教都会重新核对题目及来源课件的可访问范围；旧题单失效时，选项接口返回 `active_session: null` 和空题目列表。

- 代码排序题 `code_order`、代码辨析题 `code_compare` 和输入构造题 `code_input` 仅用于客观练习和训练场，沿用 `POST /submissions` 或 `POST /training-arena/sessions/{round_id}/submit`。新版公共题面使用 `structure.version=2`、`runner` 与 `input`。排序题另含 `blocks` 与 `tests:[{id,input,expected}]`，辨析题另含 `programs:{A,B}`。`content_revision` 是本题修订号。两题均提交 `answer`，禁止使用顶层 `browser_cases` 或 `code`。
- 输入构造题回执为 `{version:2,revision,input,observation}`。`observation` 含 `actual` 或 `error_type` 之一。仅错误发现型还必须含 `reference`，即公开的 `goal.reference` 标准程序的实际结果。标准程序运行失败时不提交。服务端按题面目标判分，并复核与已验证输入相符的执行结果。停止、超时和环境故障不提交。
- 排序回执为 `{version:2,revision,order,results:[{id,status:"ok",actual}]}`，每个块恰用一次，初排也可提交。单例错误用 `{id,status:"runtime_error",error_type}`，编译失败用 `compile_error` 替换整个 `results`。辨析回执为 `{version:2,revision,program,probe:{input,A,B}}`。旧版多用例辨析题在升级时转为单反例，旧页面需刷新后提交。反例与已知输入匹配时校验已知输出。拒绝额外字段、错序、缺例、重复、类型或输入域错误、超出 64 KiB 的回执（422）和过期修订号（409）。排序反馈含 `runner`、`cases`、`passed_count`、`total_count` 和 `order_numbers`，辨析反馈含 `program_correct`、`probe_valid`。重发相同题位、幂等键与回执可取回原结果。轮次恢复从 `submitted_answer` 还原逐例数据，反馈不重复携带 `cases`。
- 仅 `code_order` 题面带 `can_indent: true` 时，草稿和回执（包括编译失败）还须携带 `indents`。键集与全部可移动块 ID 相同，值是 0 至 2 的整数。参考层级 `reference_indents` 仅供教师验题和参考解还原。普通题不接收 `indents`，不从块内空格推断题目类型。
- 无版本排序题沿用 `{"order":["z","n","k"]}`，无版本辨析题沿用 `{"program":"B","input":[2,4],"A":[4],"B":[]}`。见[出题示例](content-authoring.md#代码排序题与代码辨析题)。
- 轮次题位提交后锁定。恢复时已答题位可含本人的 `submitted_answer` 及 `feedback.correct_answer`，后者给出可读代码或示例反例。未答题位不返回判据。助教 `state.answer` 接受对应的结构化作答，仅使用已授权的公开题面、学生作答与允许展示的反馈。私有答案对象不会随题面返回，提交后按已锁定题位展示示例解。
- 固定和按知识点客观练习的整轮结算按实际答对数和总题数比较 30%、60%、80% 三档门槛。补星按基准轮累计修复后的比例判定。训练场的 `grants_stars` 固定为 `false`。

- `GET /activities/{id}?classroom_id=…` 返回已授权的练习或测验、公开题面和本人进度。公开题面的 `source` 仅按白名单放行公开元信息标量与列表，阻断嵌套字典或私有字段外泄。打开内容、保存测验草稿及正式提交均检查本班章节开放状态和当前前置要求。已交试卷继续判定。
- `GET /library?classroom_id=…` 列出学生有权阅读的资料及开放章节关联。`GET /materials/{id}?classroom_id=…` 返回资料详情，同路径的 `/file` 支持 HTTP Range 和私有缓存控制。阅读任务的证据写入章节参与接口。
- 教师创建或更新知识点练习时传入 `practice_rules`，例如 `{"student_max_percent":40,"goals":[{"knowledge_point_id":7,"total":3,"by_kind":{"boolean":1}}]}`。`student_max_percent` 取 0 到 100 的整数，缺省为 40。学生题上限按整轮基础题数乘百分比向下取整，各知识点基础题数取 `total` 和题型最低数量之和两者中的较大值。仅调整占比时，已开始的轮次沿用原题单。知识点限同一章节，发布时校验全局去重后能否满足各项配额。可通过 `published: false` 保存题量不足的草稿。更新练习时省略 `practice_rules` 保留当前方式，显式传 `null` 切换为固定题单。切换为已发布的固定题单时，须在同一请求中提交有效的 `question_ids`。
- 新建未发布的客观练习可附 `practice_paper_revision`。服务端按练习模式将当前教师的对应新建工作稿及关联补题任务转入这个活动，工作稿版本不符返回 409。活动只绑定已就绪题，待审位置和补题进度留在编辑器。固定题单仍有待审题或本轮补题尚未核对时，应从编辑器处理后再发布。
- 学生首次打开 `GET /activities/{id}?classroom_id=…` 时生成个人题单。响应的 `questions` 只包含本人已分配的公开题目。`progress.practice` 提供各知识点目标和通过数（`goals` 中的 `total/by_kind/accepted/accepted_by_kind`），以及每次分配的 `question_id/knowledge_point_id/status/appended`。单独查询进度不触发抽题。正式提交后重新读取活动可获得新增题面和最新通过状态；非本人题单中的题拒绝提交。
- POST /submissions {classroom_id,activity_id,question_id,idempotency_key,mode:submit,answer?,code?,browser_cases?}; GET /submissions/{id}?classroom_id. Return id, activity/question/mode/status/feedback/created_at. Knowledge-point practice allows immediate retries of incorrect assigned questions. The retired server run mode returns 422; the ordinary Run action executes only in the browser and creates no Submission. Python practice submissions require browser_cases[{input,output,stdout,stderr}] for every current public sample (1–20 cases, stdout/stderr at most 16000 characters each). The server validates the current samples and compares returned output, persisting feedback.source=browser_practice with passed_count/total_count and public sample diagnostics, without creating a judge payload. Missing, partial, stale or invalid receipts return 422. Retries bind the same code and complete receipt to the same idempotency key; changed evidence returns 409. This is client-reported practice evidence, not proof of trusted execution or an exam grade. Assessment rejects single-question submissions. Existing historical receipts remain readable.
- Completed server-side Python judging adds `feedback.passed_count` and `feedback.total_count`, aggregated from the actual server-side go-judge execution and output comparison results (public and hidden together). Queued/running/infrastructure-error responses omit counts; old receipts may also omit them and the UI must not infer counts from public samples. Hidden inputs, expected/actual output and case indices remain private. Public diagnostic fields retain their existing filtering.
- GET /activities/{id}/assessment?classroom_id returns {id,status:draft|grading|graded|attention,revision,locked,legacy,question_ids,answers:[{question_id,answer,code}],results:[public_submission],correct_count,total,score:int|null,max_score:100,completed,passed}. All state is authenticated-student/classroom/activity scoped. A new empty sheet has id:null/revision:0 and GET creates no rows. On a student first read, an already fully graded legacy sheet is bound once to an immutable legacy attempt using only its actual existing question/answer/submission identities; this endpoint alone commits that binding under the authenticated user lock, without creating or regrading submissions. Other world/progress/evidence reads remain pure. Before hand-in results is empty. Submitted answers are immutable; grading uses existing per-question Submission rows and the durable database-backed go-judge worker. No expected answers, hidden cases or internal execution payloads are returned.
- GET /activities/{id}/assessment/status?classroom_id returns lightweight polling state `{id,status,revision,locked,completed,graded_count,total,status_signature}`. It is strictly read-only (never commits legacy bindings) and reads neither `question_secrets` nor `assessment_attempts.answers`.
- PUT /activities/{id}/assessment {classroom_id,revision,answers:[{question_id,answer?,code?}]} persists the whole draft and increments revision. Unknown/duplicate question IDs and extra fields are rejected; a stale revision or locked sheet returns 409. Teacher preview cannot write. Drafts may be incomplete and are never graded.
- POST /activities/{id}/assessment/submit {classroom_id,idempotency_key,answers:[{question_id,answer?,code?}]} requires every currently configured question answered, atomically locks the sheet and stages all question submissions/execution payloads. Repeating the same key and answers returns the same receipt, including after the current question set changes; another key or changed answers returns 409. Concurrent hand-ins are serialized by authenticated user lock and a unique actor/class/activity sheet. A failure staging any question rolls back the whole hand-in. There is no student unlock or blind executor resubmission endpoint.
- A sheet is complete when grading reaches a terminal academic result for every question. The score is `correct_count * 100 // total` and remains null during grading. Infrastructure errors and uncertain dispatch leave the sheet locked for reconciliation. Submitted sheets retain the original question IDs and earned grades.
- Feedback contains detail/status and optional public samples[{status,stdout,stderr,compile_output}]. Completed go-judge submissions may include aggregate elapsed_ms for dispatch-to-result time (not queue wait or per-hidden-case timings). Hidden tests, expected outputs and hidden indices are absent. States include prepared/dispatching/queued/running/accepted/wrong_answer/compile_error/runtime_error/time_limit/memory_limit/infrastructure_error/submission_unknown. New server-judged submissions progress prepared→dispatching→terminal through the existing database queue; historical queued/running rows become submission_unknown on startup for manual reconciliation; receipt fields remain stored, with no retired-provider polling or replay. Uncertain dispatches require reconciliation; no blind resubmit.

## Teachers and authoring

`GET /teacher/courses/{course_id}/preparation-summary` 供课程负责人和管理员查询本课程备课状态。各视图共用 `chapters` 与 `releases_by_classroom`。章节依章序返回标题、知识点数量、必做与选做课件及已发布练习数量、已发布测验数量和星级门槛。每章 `checks` 包括课件就绪、讲稿梳理、语音配音、随堂测试、练习和测验六项，`done_count` 与 `percent` 按六项计算。每份课件分别累计讲稿和配音缺项，因此 `todo_count` 和 `todo_items` 的数量可能多于未完成的类别数。开放状态按在教班级 ID 分组，无记录为 `[]`，不计入六项进度。

- 默认 `view=overview` 同时返回 `onboarding`、`review_summary`、活动草稿总数 `draft_activity_count`，以及未处理的工作室异常任务数 `failed_job_count` 和最近两条摘要 `failed_jobs`。
- `view=chapters` 附带 PDF 和演示文稿的讲稿、配音、随堂小测及导出状态 `videos`，以及按章分组的 `material_tasks_by_chapter`。各章随堂题数遵循自己的阅读范围。导出元数据中的 `chapters` 留空，逐页口播详情由 `/course-studio/videos` 提供。
- `view=teaching` 只返回章节与各在教班开放安排，班级归档后仍可通过授权的班级接口查询历史安排。

`GET /teacher/courses/card-stats` 按可管理课程 ID 返回 `chapters`、`questions` 和 `pending`。后两项分别为可用题数、可审核题目与待审讲稿页数之和。空课程各项为零。授权与分组统计在同一条查询中完成。

以下接口以 `/teacher/courses/{course_id}` 为前缀。

- `GET /catalog?view=activities` 返回章节和活动，含活动的有序题目 ID。`view=chapters` 只取章节，省略参数时仍返回完整目录。
- `GET /course-studio/assessment-counts` 返回待审题数 `question_count` 和课程试卷数 `exam_count`，不读取试卷内容。
- `GET /activities/{activity_id}/question-previews` 只返回当前教师可见的固定题单摘要，按题序排列，包含题目 ID、标题、题型、题干摘要、难度和知识点 ID。展开详情时单独读取题目。知识点练习仍按章节候选题预览。
- `GET /questions?reviewable=true&projection=approval` 对可审核题目使用轻量分页结果。`POST /questions/batch-approve` 接收 1 至 100 个 `question_ids` 和预期状态 `expected_status`（默认 `draft`，重新启用时为 `disabled`）。仅更改通过校验的题目状态，按 ID 去重，返回 `approved_ids` 和逐题的 `errors[{id,detail}]`。引用、状态或权限不符的题目保留原状。
- `GET /synthesis/inbox` 返回正在运行或排队的任务总数 `active_count`、最近 30 条历史内仍需关注的 `failed_keys` 和课程审批汇总 `review`。`details=true` 时附带至多 20 条 `running` 和 30 条 `history`。管理员全站入口为 `GET /admin/synthesis/inbox`，`review` 为 `null`。

`GET /teacher/courses` 列出可管理课程，`POST /teacher/courses {name}` 创建空课程。课程可以没有班级。以 `/teacher/courses/{course_id}` 为前缀，`GET /onboarding` 返回开课引导七步就绪统计（在教班级与加入码、正式学生数、章节与就绪课件数、有效讲稿/配音页数与知识点数、可用/草稿题数、必读与已发布练习测验数、已开放与定时章节数），`GET/POST /classrooms` 列班或开班，`GET /insights`（筛选 `classroom_id,scope=active|all`，默认 `scope=active`）按统一班级范围汇总教学规模、活跃学生覆盖（含随堂练习）、开放必做完成率、测验表现与各测验已出分均分对比（`assessment_averages`）、章节四阶段推进总览、各班章节推进对比（`classroom_chapters`）、班级横向对比（含 `status`）、去噪高频卡点题目（`difficult_questions`，附首次通过率与仍未掌握人数，排序口径与错题 `unresolved` 一致）与智能体提问热点，并返回范围回显 `scope`（统一排除体验账号、已删除班级及教师/管理员本号助教会话，且错题仅计入已判定提交）。同前缀下 `GET /analytics/mistakes`（筛选 `classroom_id,scope=active|all,source,chapter_id,knowledge_point_id,search,include=all|points|questions,sort=unresolved|first_pass|correction|wrong_submissions,page,size`；省略 `scope` 时默认 `all`，`knowledge_point_id=0` 表示未关联知识点）按 `(user_id, question_id)` 去噪聚合随堂练习（按插页独立序合批）、普通练习与单元测验（排除 `browser_practice` 回执，优先按正式试卷 `submission_ids` 绑定，缺失绑定或历史无试卷时回退最新已判提交）的首次通过率、最终掌握率、订正率、低样本标记（`< 5` 人次）与仍未掌握人数，`knowledge_points` 不受知识点与搜索筛选塌缩并附 `chapter_order/retired/top_questions`，题目明细返回历史已删标记 `retired`；`GET /analytics/assistant`（筛选 `classroom_id,scope=active|all,scene,chapter_id,view=full|overview|pages|questions|students|messages,trend=7|30|all,student_id,material_id,page_no,question_id,question_source,date_from,date_to,sort,search,page,size`；省略 `scope` 时默认 `all`，`date_from > date_to` 返回 422）按 `Asia/Shanghai` 自然日（超 90 天按周）统计提问趋势与近 7 日提问数（含当日上界）、区分历史提问人数 `asking_students` 与在籍提问人数 `enrolled_asking_students`、提供按页签拆分的课件页码热力带（`view=pages` 支持 `page_no` 精确定位并保留完整热力带）、随堂/普通练习区分的题目热点、学生分布与脱敏提问原文分页，且下钻筛选仅过滤原文明细不塌缩热点列表。`GET /teacher/classrooms/{id}/activity-report` 支持在教与已归档班级只读查看，返回开放章数统计、班级状态，并按章列出资料、练习和测验、必做状态、三态进度计数与各生进度（含练习补题数与测验题数统计），`?grades=true` 查看测验成绩；`GET /teacher/classrooms/{id}/activity-report/export?kind=grades|details&fmt=xlsx|csv&view=matrix|summary` 导出全班成绩单或任务点明细（`.xlsx` 包含双工作表，学号以文本格式保存；`.csv` 采用 UTF-8 BOM 并转义公式前缀）。班级独立设置各章的发布、暂停和开放时间。

课程内容工作区的只读图谱入口为 `GET /teacher/courses/{course_id}/course-graph`，返回课程名称、章节及资料摘要和章节关系。子路径同样校验当前课程权限。

- `/search?search=…&kind=all&page=1&size=10` 搜索章节、资料、知识点和题目，支持限定单一类型，匹配标题或题干。返回命中总数、当前页及轻量定位信息。
- `/materials/{id}` 查询资料的页码依据、讲解稿与音频数量。 `/points/{id}` 返回知识点的可核对来源与关联题数。展开关联题目使用题库的 `knowledge_point_id` 分页筛选。
- `/questions/{id}` 返回所选题目的名称、题干、状态、题型、所属章节、关联知识点与明确引用的可见资料。
- `/tasks` 读取本班执行中的课件任务，另返回各资料最近一次执行中至多 30 条仍在队列里的失败或中断记录。返回 run_id、当前阶段、进度和可用操作。

以下审批接口以 `/teacher/courses/{course_id}/content-review` 为前缀，查询范围为当前教师在该课程可见的待审草稿。

- `GET /summary` 返回待审讲稿页数 `narration_count`、来源课件数 `material_count` 和可审题数 `question_count`。`total` 仍为待审页数与可审题数之和。
- `GET /materials?page=1&size=25` 按课件标识去重，按标题和标识排序，返回 `items`、`page`、课件总数 `total` 及可审题数 `question_count`。每项提供 `material_id`、`material_title`、`material_kind`、`narration_count` 和最早待审页码 `first_page_no`。
- `GET /groups` 按章汇总，`GET /groups/{chapter_id}/materials` 按该章内的来源资料汇总。两者均支持分页及可选的 `kind=question|narration`。`total` 为分组数，`item_total` 为过滤后草稿总数，每组另列题目数、讲稿页数与可批量通过数。
- 每条草稿只进入一个审批组。多章关联按课程顺序归入首个可见章节。`chapter_id=0` 表示未归章，`material_id=0` 表示无可核对的来源资料。
- `GET` 基础路径接受 `page`、`size`、`kind`、`chapter_id` 和 `material_id`，返回分页草稿与审阅版本。 `GET /narrations/{id}` 返回单页讲解草稿及来源详情。 `POST /decisions` 接收 1 至 100 个明确的对象（类型、标识、版本）、`accept` 或 `reject` 决定，以及接受单页讲稿时的可选修订文本。
- `GET /groups/{chapter_id}/preview` 返回该章在当前类型筛选下可通过的草稿数、题目数、讲稿页数、须单独审阅的数量和确认令牌。 `POST /groups/{chapter_id}/accept` 接收 `kind`、`expected_count`、`token`，一次事务覆盖已预览的所有页。成员或版本变化返回 409，需重新预览。

- GET /teacher/courses/{course_id}/catalog -> {chapters,knowledge_points,activities,npcs}, restricted to the authorized course. Passing view=chapters returns chapter metadata alone.
- 教师通过 `POST /teacher/courses/{course_id}/questions/verify-cases` 发送 `{kind,structure,answer}`。成功返回 `{verified:true,answer,rows}`。`rows` 按顺序返回排序题各公开用例的 `{actual}`，或辨析题唯一参考反例的 `{A,B}`。输入构造题的答案只需 `{"witness": 输入值}`，成功时返回一行输入和观测结果。答案携带验题凭证，可用于保存或审批。失败返回 422 和具体原因，服务不可用返回 503。请求不发布题目。保存为可用或批审时，服务端校验凭证，必要时自动补验。新版私有答案字段、旧版判据和限制见[内容规范](content-authoring.md#代码排序题与代码辨析题)。
- 教师批审旧辨析题时，`needs_example_run` 表示需补验。`POST /teacher/courses/{course_id}/questions/comparison-examples` 接收 `{question_ids}`（1 至 100 项），返回 `{items,verified_ids,errors}`。仅对有权编辑的草稿或已停用题返回必要的程序、输入约束、私有示例与指纹。浏览器验题后向同路径下的 `/verify` 提交 `{items:[{id,fingerprint,A,B}]}`，返回 `{verified_ids,errors}`。服务端核对版本、示例和返回值，拒绝过期写入，重复提交同一结果保持幂等。补验只补写示例结果，仍需单独通过审核。
- GET /teacher/courses/{course_id}/questions with page (or filter params including `usage`) returns {items,total,page}, ordered newest-first by `source.created_at` (then id). Items contain id, title, kind, status, source_type, chapter_ids, difficulty, coding_type, usage and created_at. Search matches title or prompt. Use `kind=objective` for all objective kinds and `kind=python` for all programming questions. New and edited programming questions require an explicit `source.coding_type` (`fill_code`, `debug` or `design`). The kind, coding_type, difficulty, status, source and usage (`both`/`assessment`, legacy `practice` and `inserted_page` normalize to `both`) filters apply before pagination. `reviewable=true` restricts results to drafts the current teacher can review in this course. GET /teacher/courses/{course_id}/questions/{id} returns one authorized teacher detail. GET /teacher/courses/{course_id}/chapters/{chapter_id}/question-candidates returns chapter-scoped selection metadata, coding_type/usage, public sample availability and same-chapter `used_in_assessment`/`used_in_practice` flags. `POST /teacher/courses/{course_id}/questions/import-coding` batch-imports 1–100 Python coding questions (`fill_code`/`debug`/`design`, orthogonal difficulty & `usage`) as reviewable `draft` records with private `reference_solution` & `hidden_cases` stored only in `QuestionSecret`.
- GET /teacher/courses/{course_id}/knowledge-points accepts page, size, search and chapter_id and returns {items,total,page}. Both paginated lists default to 10 rows and accept up to 100. GET /teacher/courses/{course_id}/knowledge-point-labels returns id, title and chapter_id for up to 65 selected IDs passed as repeated ids query parameters.
- `POST /teacher/courses/{course_id}/chapters` 使用 `title,order_index?` 创建章节，同路径下 `PUT /{id}` 更新章节；课程内按排序最早的未删除首章固定使用 `map_mode="fixed_hub"`，后续章节自动分配或保持 `map_mode="procedural"`，章节摘要返回 `map_mode,map_config,map_revision`。`GET /teacher/courses/{course_id}/chapters/{chapter_id}/map` 返回 `{chapter_id,course_id,title,order_index,map_mode,map_revision,course_revision,map_config,map_compiled,open_classroom_count,active_student_count}`（统计仅计入正式学生，排除 `TownPreviewStudent`）；`PUT` 同路径接收 `{map_config:{theme,scale_mode,seed},map_compiled,expected_revision}`（`expected_revision` 为必填正整数，比对本章 `map_revision`），在课程排他锁内校验配置与预编译几何同源、阻挡位图、核心场馆入口及可达性后递增 `map_revision` 与课程 `revision`，对固定首章或旧版本返回 409，几何不合法返回 422。知识点由 `/knowledge-points` 管理。删除章节使用级联预览。
- `POST /teacher/courses/{course_id}/activities` 接收 `id,chapter_id,title,kind,practice_kind?,required?,order_index?,published?,knowledge_point_ids?,question_ids?,practice_rules?`，同路径下 `PUT /{id}` 修改。`kind=practice` 时选择 `objective` 或 `programming` 并设置必做或选做。`kind=assessment` 的测验均为必做。固定题单和按知识点抽题按活动类型校验。
- 保存练习前先校验新配置。切换题单模式、改变抽题目标、调整固定题单或撤回发布时，服务端在同一事务内结束受影响的进行中轮次（`abandoned`，`revision` 加一）。不请求清档令牌，保留已完成轮次、作答、历史星级及已解锁章节。无效配置整体回滚。
- 编辑题目的实质内容仅结束包含它的进行中轮次。题目移出练习范围后自动从固定题单解绑，无法发布的练习转为草稿，`amendment_summary.paused_practices` 返回转草稿的练习数。测验仍遵循局部补答和删除计分约定。
- GET/POST /teacher/courses/{course_id}/questions and PUT/DELETE /teacher/courses/{course_id}/questions/{id} manage an independent question bank. POST {id,title,kind,prompt,chapter_ids?,knowledge_point_ids?,source_type?:ai_generated|imported,status?:draft|ready|disabled,options?,samples?,answer?,hidden_cases?,source?}; PUT accepts partial edits and optional `expected_status` guard (returning 409 if the question's current status changed). Questions do not require activity_id. Ready questions need at least one authorized chapter and valid grading configuration; knowledge points are optional and must belong to selected chapters. source contains optional reference evidence. Teacher responses include owner_id, chapter_ids, knowledge_point_ids, source_type, status, source, activities:[{id,title,chapter_id}] and private grading fields; student responses never include private answers/cases. Cross-owner changes are rejected. Removing required chapter associations or making a referenced question unavailable returns409; direct DELETE requires the cascade preview protocol. Python samples+hidden cases total<=20 with validated field shapes and bounded text.
- DELETE /teacher/courses/{course_id}/activities/{id} and chapter/material/question DELETE routes authorize scope and ownership, then return409 requiring cascade preview and second confirmation. They cannot bypass the preview protocol.
- PUT /teacher/courses/{course_id}/activities/{id}/questions {question_ids:[string]} replaces the ordered selection atomically. Only owned/admin editable fixed-list practice/assessment activities, available questions in the same instance and matching chapter associations are accepted. Question capabilities (`code_order` and `code_compare` are practice-only), `source.usage` (`assessment` excluded from practice) and same-chapter assessment↔practice mutual exclusion are enforced server-side across fixed lists, knowledge-point `candidate_pool`, course package validation and activity assembly; adding a question to an assessment also checks that no active same-chapter `PracticeSession` uses it and no published same-chapter knowledge-point practice drops below quota (409). Duplicate/unknown IDs are rejected; an assessment may select at most100 questions, matching draft/hand-in limits. Assessment changes retain unaffected answers and return an amendment summary when attempts are affected. Changing a question kind with submitted/locked evidence also returns409 and requires a new ID. ActivityQuestion is the only stored selection source; GET /teacher/courses/{course_id}/catalog activity summaries expose computed question_ids for management. Reusing a question across chapters or same-kind activities does not reuse another activity's submissions, grades or sheet locks.
- PUT /teacher/classrooms/{id}/releases/{chapter_id} {status:published|paused,opens_at:ISO8601|null}. GET /teacher/classrooms/{id}/releases. Server-time evaluation is immediate. Classroom releases control visibility and schedule; all students use current definitions.
- `GET /teacher/classrooms/{id}/progress` 汇总成员的章节任务进度。`GET /teacher/classrooms/{id}/students/{student_id}` 提供个人章节、资料、作答（含题目名称、题型与所属活动标题）及测验记录。已完成章节按当前开放章节的必读资料、必做练习和测验计算。
- POST /teacher/courses/{course_id}/materials/upload multipart {chapter_ids?:JSON-encoded integer array,title,material_id?,file} -> {id,status,title}; omitted chapter_ids creates an unclassified upload, or preserves existing links on replacement. PUT /teacher/courses/{course_id}/materials/{id} {title?,chapter_ids?} edits metadata and multiple chapter links. GET /teacher/courses/{course_id}/materials lists authorized metadata; GET /teacher/courses/{course_id}/materials/{id} and /file provide owner/admin preview, including unclassified material, without classroom publication. DELETE /teacher/courses/{course_id}/materials/{id} requires the cascade preview protocol (409). queued/processing/ready/failed processing states persist. Student access requires an association to a chapter open in the current classroom. Same material_id replaces the current file while preserving type; chapter links determine its presence in each chapter.

- `POST /teacher/courses/{course_id}/materials/upload-preview` 接收 multipart 的文件清单 `manifest`、可选单文件资料名 `title` 与 ZIP 文件 `archives`，返回预期章节、资料名与跳过项。预览仅读取清单，实际导入时校验文件内容。
- `POST /teacher/courses/{course_id}/materials/upload-batch` 支持多文件和课件 ZIP，接收 multipart 的 `files`、`chapter_ids?`，返回 `created,skipped`。含课程包清单的 ZIP 须经课程包导入流程。

## Active teaching assistant

- GET /assistant/status -> available, reason, model_calls. Missing credentials are explicit.
- `POST /assistant/sessions` 接收 `classroom_id` 及 `activity_id`、`material_id` 之一，返回会话标识与修订。资料、客观题和编程题分别绑定图书管理员、教授和教练。测验关闭答疑。`GET /assistant/sessions/{id}` 默认返回本人最近 16 条可读消息、修订、标题、角色变更标记、窗口起点 `start` 和消息数 `total`。可指定从 0 开始的 `start` 和 1 至 48 的 `limit`。可重试的回答带 `answer_id`，多版本回答带 `versions` 和各自后续轮数。
- `GET /assistant/sessions` 使用与新建相同的范围参数，包括训练场的 `round_id` 和 `round_item_id`。支持 `query`、`pinned`、`page_no`、`question_id` 和 `offset`，按置顶、最近提问倒序返回最多 8 条标题及 `more`。用 `POST /assistant/sessions/{id}/pin` 传入 `pinned` 更新置顶状态。
- `POST /assistant/mentions` 接收新建会话的范围与 `state`，返回当前可引用的页、知识点、公开题目及摘录，不创建会话。消息可增加 `parts` 数组，字符串与最多 12 个引用交错，总共最多 25 项。类型包括 `page/topic/question/answer/quote/excerpt/reply/code/error`。服务端核对来源、选区和回答版本，按顺序生成显示标签与本轮编号。`answer`、`code` 绑定当前题，`error` 另传 `submission_id`，限本人当前题位最近一次失败提交的公开反馈。`excerpt` 默认校验题面原文，带 `submission_id` 时只校验该次已公开解析中的选中片段。推荐问法与撤销状态仅在本地保存。
- 重试沿用消息接口，传原回答的 `retry_of`、当前 `expected_revision` 和新的请求编号。服务端从原记录还原提问，忽略请求里的草稿和学习状态。成功后才能切换分支。用 `POST /assistant/sessions/{id}/version` 传 `current`、`selected`、`expected_revision` 及可选的 `start` 切换同一提问下的版本，返回所选分支的消息窗口。
- POST /assistant/sessions/{id}/messages accepts {message,state,client_request_id,expected_revision}. State contains page_no/video_time for reading, or question_id/answer/code/local_run/displayed/selected_case for practice. For knowledge-point practice, the server freezes the learner’s assigned question list, goal and type counts, and outstanding corrections. Question membership, page authorization and submission ownership are checked server-side. LocalRun contains question_id/run_id/code/completed_at/duration_ms/cases(stdout,error,status)/error/stopped; it is client-reported public-sample feedback, never grading evidence. The server resolves expected outputs from public samples. Old page_no/video_time/code fields remain accepted during frontend rollout; practice still requires a valid current question.
- SSE emits meta(request_id/session_id/revision/role_changed), status(text,phase,name?) for compression, public progress messages and tool names, token(text), references(items), done(status/tokens/revision), error(detail). Duplicate completed client_request_id replays its receipt without a model call; mismatched payload, stale revision or an in-flight duplicate returns409. Cancelled/failed receipts do not silently retry. The frontend retains failed input.
- POST /assistant/requests/{id}/cancel; owner validation and thread-safe cancellation. Sessions isolate user/class/activity or user/class/material and reauthorize on history access and every message. Material sessions have nullable activity_id, reference only the current material, and expose no question answers, submissions or synthetic teaching activity. References contain material_id/page_id/page_no with no content version. Assessment sessions reject assistant access.
- One create_agent runtime: learning exposes list_material_pages/search_material_pages/read_material_page/get_reading_progress; practice exposes list_activity_questions/read_activity_question/read_current_attempt/get_current_question_feedback/search_practice_materials/read_practice_material. Feedback source is displayed/local_run/submission and is bound to the current turn's question. Text readers accept offset/limit (default2000,max4000) and return total_chars/next_offset. Search examines complete authorized text and returns bounded excerpts. No execution, hidden answers, grading or unlock tools.
- 管理员通过 `GET/PUT /teacher/assistant/model` 统一管理全站开关、模型和预算。`PUT` 使用 `expected_revision`，`enabled` 默认开启。`user_daily_requests` 为每名学生跨班累计的每日提问上限，接受非负整数，`0` 禁止提问。省略该字段时保留已保存上限，尚未保存则读取服务端默认值。新请求按最新上限和当日已用次数校验。响应只给出密钥配置状态和掩码。`POST /teacher/assistant/model/test` 显式测试已保存配置。

Pausing a chapter suspends learner access. Reopening it restores access to the current content and saved evidence.

### 全站讲稿与语音服务设置

创作模型的 `effort` 为讲稿与各任务的默认档位。`task_efforts` 是按任务覆盖档位的对象，可用键为 `plan`（智能配题）、`basic`（基础客观题）、`code_order`、`code_compare`、`code_input`、`coding`（编程题含盲解）、`knowledge`（知识点提取）、`review`（改题与解析）。档位为 `none/minimal/low/medium/high`，实际支持取决于模型。未指定的任务跟随默认值，空对象清除全部覆盖。按知识点补题时同任务最多并行请求四种题型，同一题型的批次依次生成，统一查重后写入草稿。

管理员 GET/PUT `/teacher/services/authoring` 与 `/teacher/services/speech`，普通教师/学生403。两者均含 expected_revision、base_url、api_key（空值保留）、clear_key、timeout；authoring 另含 model、vision_model、effort、task_efforts、max_tokens、daily_pages；speech 另含 protocol（openai/deepseek/dashscope）、model、voice、format、speed。DeepSeek 语音限制 wav/pcm 与合成速度1；DashScope 走原生 `/api/v1/services/audio/tts/SpeechSynthesizer`，只支持 mp3/wav/pcm/opus 与 0.5–2 语速，服务端从返回 JSON 的音频 URL 下载；原生地址含 `/compatible-mode` 时保存返回422，避免错误拼接兼容层。修订冲突409，验证失败422且不回显输入密钥。GET/PUT 响应含 revision、key_configured、source，无明文密钥。首次读取环境初始化，保存后独立覆盖；保存不产生外部调用，不影响学生模型与课程预算。

管理员通过 `GET /admin/model-catalog` 查看服务商、型号建议 `recommendations` 和功能分配。`POST /admin/model-catalog/discover` 获取模型列表，服务商报告的能力优先，已知型号补充缺项，无法确认的参数保留未知。`POST /admin/model-catalog/test` 仅接受 `provider`、`model`、`expected_revision`，向已登记的大语言模型发送固定测试内容，成功返回 `elapsed_ms`。读取和保存配置不会触发模型调用。

`PUT /admin/model-catalog/provider` 与 `DELETE /admin/model-catalog/provider/{pid}` 维护服务商，`PUT /admin/model-catalog/bindings` 保存分配。教师命题子项可传 `follow_model: true` 和 `effort`，仅覆盖思考等级，后续跟随命题组选择的模型。服务端按实际使用的模型校验等级。写入须核对目录版本。编辑内置连接同时核对 `connection_revision`。原学生与教师连接的地址、协议、默认型号、密钥一致且一方完整包含另一方的模型信息时，目录只返回一项。客户端编辑此项时一并回传 `peer_revision`，服务端核对两份版本并在同一事务内更新，冲突返回 409。沿用加密密钥须保持原协议和地址。移除模型前应先切换使用该模型的功能。

管理员通过 `GET/PUT /teacher/authoring-limits` 读取与设置命题并发、日额度和各服务商限制。同路径下的 `/assistant` 管理学生个人和班级限额，`GET /report` 按北京时间自然日统计，起止日期均含当日，跨度最长 366 天。`view` 支持 `features`、`models`、`classes`、`students`。学生明细以提问当时所属班级为准，不含教师体验账号。历史记录未存模型实报值时，预算占用和实报用量分列。限额仍在北京时间 08:00 刷新。

教师听写通过同源 WebSocket `/api/teacher/dictation` 连接，首条文本消息传递登录令牌。收到 `ready` 后发送单声道 16 kHz、16 位小端 PCM 二进制帧，单帧不超过 200 毫秒，单次至多两分钟。服务端的 `text` 事件替换本次临时文字。短语音跳过没有词的环境声，已有预览但缺少最终文字时，保留预览并提示核对。客户端发送 `stop` 后以 `done` 收尾，`error` 或断连不提交命题请求。

- GET `/teacher/services/speech/catalog`：用已保存地址与密钥拉取 TTS 模型，实时列表与内置列表合并；音色返回内置常用中文列表（复刻/设计音色仍可手填）。返回 `models`、`voices`、`model_source`；拉取失败回退内置列表，不阻断设置页。
- POST `/teacher/services/speech/test`：用已保存配置合成一句短文本，返回 `elapsed_ms`、`bytes`、`format`、`model`、`voice`，不保存音频。未保存配置409，未保存密钥503，语音配置不可用409，供应商失败502；仅管理员可调用。

## 资料逐页讲解与音频

课程目录交换现包含逐页讲稿与有效配音，文件契约见[讲稿与配音交换](content-authoring.md#课程包中的讲稿与配音)。导入预览diff新增narrations分类，摘要含服务端narration_revision；apply再次校验，预览后讲稿或配音变化返回409，生成任务进行中返回422。缺省讲稿不清空目标讲稿，已有未应用的旧预览需重新预览，成功回执继续幂等复用。学生接口仍只返回已审校且当前有效的正文和音频。

教师接口仅支持 PDF/演示文稿（其他类型422），由路径中的 `course_id` 指定课程；学生接口按资料授权与班级开放范围鉴权，未授权一律404/403，不泄露资料存在性。以下路径均在 `/api` 下。

- GET /teacher/courses/{course_id}/materials/{id}/narrations -> {pages:[{page_no,title,has_text,source_chars,source_text,raw_text,digest:{title,topic,tags,text,status,source,image_state,model}|null,narration:{text,target_seconds,status,source,model,image_used,anchors,edited_by_teacher,reviewed_at,stale_reason}|null}],coverage:{pages,covered,missing,draft,accepted,rejected,unavailable,stale}}。`raw_text` 为原始解析文本前2000字，`digest` 为整理稿；两者都不返回学生。`bridge_in` 已取消，旧数据保留列但不再生成或下发。
- PUT /teacher/courses/{course_id}/materials/{id}/narrations/{page_no} {text,target_seconds?} 写入或改写讲解正文，结果为 draft；整理稿已变时旧 accepted 记录在读取时被判 stale。DELETE 删除该页讲解。
- POST /teacher/courses/{course_id}/materials/{id}/narrations/{page_no}/accept；POST .../reject。只有 accepted 能进入学生端并合成音频。课程包保留各讲稿状态，草稿和过期内容不会因导入变成可见。未保存修改不得接受（后台层面阻断，服务端以提交正文为准）。
- POST /teacher/courses/{course_id}/materials/{id}/narrations/{page_no}/generate 按单页生成（同步返回结果），POST .../narrations/generate {first_page,last_page} **只入队并返回 202 `{job}`**，由后台 worker 执行。批量入口没有 `mode`：一律 4 页一窗，从整理稿生成，一次调用写 4 页，页号必须与输入一致，缺页/多页整窗失败并记入 `retry_pages`，已完成窗口保留；未配置作者期模型或无整理稿时当场 409，不会留一个必定失败的任务。单页入口用同一套窗口提示词与幂等键，可单独补写一页。
- POST .../narrations/pipeline **只入队并返回 202 `{job}`**：一键跑完整条链「梳理原文 → 整册校准 → 应用修正 → 生成讲解稿」。每段完成后把剩余阶段写进 `progress.chain`，`GET .../narrations/job` 的 `stage`/`chain` 供进度条显示；失败停在当前段并记 `failed_stage`，已完成段不重复计费，重试从该段继续。校准报告由链自动应用（整理稿保持 draft，原始文本不动）；没有可整理页面或未配置模型时当场 409。
- `PUT .../narrations/{page_no}/content {title?,topic?,tags?}` 让老师手工修正整理稿元数据（`source` 记为 teacher）。标题或标签变化按整理稿变化处理，旧讲解失效待重生成；正文编辑仍走讲解稿接口。
- POST .../narrations/digest **只入队并返回 202 `{job}`**：整理原文（4 页一窗），结果写 `page_contents`（title/topic/tags/整理稿），原始解析文本保持不动。未配置作者期模型或资料没有页面时当场 409；按页幂等，原文未变的页不重复调用模型，已整理的页再次触发只处理变化的页；页号与输入不一致的窗口失败并记入 `failed`，不写半截。缺页图按该页失败处理，页级 `image_state` 记录本页整理时是否带图。
- GET .../narrations/job -> {id,material_id,running,queued,kind,status,stage,chain,done,total,message,failed:[{page_no,error}],started_at}：前端轮询用；`stage`/`chain` 是一键链的当前段与剩余段；`running=false` 且 `queued=false` 表示这一轮已结束（`status` 为 done|failed|interrupted）。
- 生成／校准／音频端点共用一份资料锁：已有任务在跑时返回 409「这份资料正在处理中」；心跳超过 5 分钟的旧任务视为过期，允许接管。批量生成、全篇校准与音频批量都在后台 worker 线程里执行，请求只负责入队，关闭页面不会中止任务。
- POST .../narrations/accept-batch {first_page?,last_page?} 一次接受范围内全部可审草稿，返回 {accepted:[页码],count,skipped:[{page_no,reason}]}；空文本、非 draft 页跳过。
- POST .../narrations/audio-batch {first_page?,last_page?} 为范围内已接受的页批量合成音频，**只入队并返回 202 `{job}`**，结果从 `GET .../narrations/job` 的 `done`/`failed` 与 `GET .../narrations/audio` 的就绪状态读取；单页失败不中断。；两者幂等，输入未变不重复请求模型。余额/额度不足、无凭据、供应商失败分别返回429/409/502，单页失败不阻断其余页。
- GET /teacher/courses/{course_id}/materials/{id}/narrations/quota 返回当日额度使用；POST .../narrations/calibrate 排队全篇校准，**返回 202 `{job}`**，后台 worker 逐窗执行直到完成。进度看 `GET .../narrations/job`（done/total 为窗口数），报告看 `GET .../calibrate?partial=1`；`next_index`/`windows_done` 是游标，进程重启后游标与合并结果仍在，再触发只跑剩余窗口，已完成窗口不重复调用模型。整册输入（提示词前缀、视觉模型、窗口参数、参与页 revision、发图策略）未变时直接复用上次完整报告，零模型调用，报告里 `reused=true`。校准校对的是**整理稿与原文**：每窗附整理稿、原文、前后页，碎片页附页图；报告字段为 `fixes:[{page_no,before,after,reason,status}]`（修正后的完整整理稿）、`issues:[{page_no,kind,detail,status}]`（只报告不改）、`tag_map`（整册「别名→标准名」）与 `tag_stats{before,after,merged}`。改动过大的 fix 会降级为 issue，不替模型重写。没有整理稿时立即 404。GET .../calibrate 取最近一份**完整**报告，`?partial=1` 也返回进行中的报告；POST .../calibrate/apply 只接受完整报告（未完成409），把 fixes 写回 `page_contents`（保持 draft、原文不动）并把 `tag_map` 写入课程级字典，返回 `{applied_fixes,rejected_fixes,tags}`；整理稿在报告之后被改过的 fix 会被拒绝。报告另含 `usage{prompt_tokens,completion_tokens,cache_hit_tokens,cache_miss_tokens}`、`shrunk_windows`（按缩减预算完成的窗口）、`output_retries`（因输出截断而加大预算重试的窗口数）、`render_errors`（无法渲染页图的页）与 `lost_images`（需要图但因预算没带上的页）。
- GET /teacher/courses/{course_id}/materials/{id}/narrations/{page_no}/page-image -> image/jpeg，返回审校用页图（与生成时送模型的页图同一份、同一尺寸）；文本资料或没有可读来源时404。页面图像不返回给学生，学生端仍只看课件本身。
- POST /teacher/courses/{course_id}/materials/{id}/narrations/{page_no}/audio 合成单页语音：仅 accepted 可合成（draft/未就绪409），无TTS引擎409且不伪造音频，引擎失败502。GET .../narrations/audio 返回逐页就绪状态与音色/模型；GET .../{page_no}/audio/file 为教师试听流（audio/mpeg）。
- GET /materials/{id}/narrations/{page_no}/page-image?classroom_id -> image/jpeg：学生播放讲解用的大页面，鉴权与讲解列表一致；没有可读来源时404。
- GET /materials/{id}/narrations?classroom_id 学生只读到 accepted 且未 stale 的页，字段仅 page_no/text/target_seconds/audio/audio_seconds。GET /materials/{id}/narrations/{page_no}/audio?classroom_id 为 audio/mpeg 流，未接受或无录音404。
- 阅读引用使用 `parts` 中的 `{type:"quote", page_no, quote}`，一条消息可含多段。`quote` 包含 `source`（`transcript`、`outline`、`subtitle`）、`page_no`、`text`（非空，最多 1200 字）、`start_offset`、`end_offset` 和可选 `narration_time`（页内秒数，用于回放）。偏移按本页完整已发布讲稿的 Unicode 码点从 0 计数，左闭右开。服务端逐段核对本轮授权页与原文，校验失败不调用模型。兼容旧客户端单段 `state.reading_quote` 和历史消息的 `reading_quote`，旧协议须同时指定 `state.material_id` 与匹配的 `state.page_no`，不能与练习会话、视频位置或 `inline_exercise` 混用。
- 逐页提问复用 `/assistant/sessions` 与现有消息/SSE接口，state.page_no 指定当前页；独立讲解 `/ask` 已移除（404），历史问答表保留。阅读助教另接受可选 `state.inline_exercise: {chapter_id, inserted_page_id, question_id}`（仅限当前授权章节资料的就绪随堂练习页，校验归属后提供公开题面和本人最近作答状态。只有显式引用 `answer` 且 `attempt_id` 与本人本题最新作答匹配时才附上该次作答，不提供标准答案或私有用例）。授权、课程开关、全站模型配置、额度、幂等和会话修订均沿用学习助教。工具可读取当前资料的有效已审校讲解，长内容分段读取，草稿不外泄。

讲解、审校、音频与提问均不改变成绩、解锁、任务进度或阅读完成；翻页、播放与浏览不产生模型调用。课程包携带讲稿状态及有效配音，详见内容规范的交换契约。

### 课件插入页与随堂练习

课件插入页不改写原 PDF/PPT 文件，模型结构为 `material_inserted_pages`（本期实现 `block_type="exercise"` 随堂客观练习页，预留 `code_playground` 扩展位），仅允许绑定同课程未删除且 `status="ready"` 的客观题（`single_choice`/`multiple_choice`/`boolean`/`fill`，每页 1–5 题，含 `QuestionSecret`）。学生随堂作答持久化于 `material_exercise_attempts`（区分 `attempt_no`/`is_first_attempt` 首次作答与重做；课程包替换、题型修改与知识点硬删均保护已有随堂历史；删号、删课与进度重置按范围清理）。

- 教师编排（前缀 `/api/teacher/courses/{course_id}/materials/{material_id}/inserted-pages`，`require_teacher` + 课程/资料所有权校验）：
  - `GET ""` 列出全部插页与已解析题目；`POST ""`（201）、`PUT "/{page_id}"`、`DELETE "/{page_id}"`（204）增改删插页（`after_page_no`、`sort_order`、`title`、`knowledge_point_id`、`review_page_no` 默认取知识点起始页、`required`、`config.question_ids`）；`PUT "/reorder"` 批量调整位置与顺序；`PATCH "/required"` 批量切换单页或全课件必答开关。
  - `GET "/candidate-questions"` 检索同课程就绪客观题（支持按 `knowledge_point_id`、`kind`、`search` 筛选）。
  - `POST "/recommend"` 接收 `{questions_per_page?:1..5, required?, randomize?}`，按知识点分段预览。候选池 `candidate_questions` 排除超出当前分段和涉及后续章节知识点的题目。推荐列表优先选用未使用的题目，`randomize=true` 时在同优先级内随机抽取。唯一匹配的旧页返回 `existing_page_id`、`existing_title`、`existing_after_page_no`、`existing_review_page_no`、`existing_required` 和 `existing_questions`。同一知识点已绑定多张插页时返回 `ambiguous_existing_pages=true` 和 `existing_page_id=null`。
  - `POST "/apply-recommendations"` 与 `POST "/approve-and-insert-batch"`（201）按 `inserted_page_id` 或知识点匹配目标，原位更新保留排序。同一知识点有多张插页时，需要明确指定 ID 或由页尾和标题唯一定位。没有绑定页时，仅匹配同页尾、同标题的未绑定插页。目标有歧义或批内重复指向同一张插页时返回 409，整批回滚。
  - `POST "/ai-draft"` 按知识点或指定页码生成 1–5 道待审客观题草稿，未配置模型返回 409。`POST "/ai-draft-batch"` 保留同步兼容入口。教师工作台使用 `POST "/ai-draft-batch/jobs"`，提交 1–100 个知识点、难度和原方案 `selection`，返回 202 与 `{job,plan,groups}`。同一教师同一课件同时只有一个活跃任务，相同请求复用，其他请求返回 409。每批最多并行 4 个知识点，同一知识点内不同题型并行。每完成一个知识点即保存结果，按原顺序返回。任务类型为 `inserted_pages_generate`，通用任务接口只返回进度与汇总，取消沿用课程创作任务接口。
  - `POST "/recommend"` 的 `batch_job_id` 指向本人在当前课件最近一次未提交的任务。`GET "/ai-draft-batch/jobs/{job_id}"` 限发起教师读取方案与草稿。`POST "/ai-draft-batch/jobs/{job_id}/retry"` 仅重试缺少的题型和数量，可指定 `knowledge_point_id`。重试保留已有草稿。任务结果不写入题库或课件。
  - 批量审核可传 `draft_job_id`，成功后关闭对应恢复入口。携带该标识的相同审核请求重放只读取原结果，同一任务再次以不同请求审核返回 409。`POST "/approve-and-insert"` 与批量审核接口在课程排他锁内校验知识点和题型，将通过审核的题目标记为 `ready`，并保存对应插页。批量审核接受 1–100 个条目，可传 8–64 个字符的 `request_id`。原请求重试时复用已入库的题目。
- 教师错点统计：`GET /api/teacher/classrooms/{classroom_id}/materials/{material_id}/inserted-page-stats` 支持在教与已归档班级只读查阅，排除教师体验账号（`TownPreviewStudent`），汇总参与率（分母为在籍与历史作答正式学生并集）、首次与最新正确率、按首次错误率降序排列的高频易错知识点及对应 PPT 页码与逐题明细。
- 学生阅读与作答（前缀 `/api/materials/{material_id}/inserted-pages`，经 `authorize_material` 鉴权并校验 `material.status == "ready"` 且 `after_page_no` 有效）：
  - `GET ""?classroom_id=…` 返回本课件知识点分段 `knowledge_segments` 及可见插页列表（仅返回脱敏 `PublicQuestion` 含 `hints` 及学生本人历史 `latest_attempt`/`attempt_count`/`ever_correct`/`first_attempt_correct`/`had_wrong_attempt` 与页级 `progress`，绝不返回标准答案）。
  - `POST "/{page_id}/submit"`（201）仅限学生账号，接收 `{classroom_id, question_id, answer, idempotency_key}`，服务端经 `grade_answer` 判题并按 `(user_id, classroom_id, idempotency_key)` 幂等回放（异参 409），返回本人作答状态、反馈与解析（不返回 `correct_answer`）、回溯页码 `review_page_no` 及最新页级进度。

### 教师命题任务

前缀 `/api/teacher/courses/{course_id}/authoring`。要求教师身份、课程权限和任务归属。同一课程的个人任务、模板按教师隔离。

- `GET /jobs` 列出尚待处理或回填的任务，单章任务带 chapter_id。retrying 为重试中题数，旧任务可能没有此字段。后台的配题请求不作为命题草稿出现。`GET /jobs/{job_id}` 返回计划、各题状态与版本、实际取材位置 `evidence_pages`、结果、重复提示、失败原因和用量。每页的 `focus` 表示指定出题页，`excerpt` 表示正文有节选。`blocked_reason` 表示已发现无法通过的具体冲突。`plan_revision` 是命题要求和编辑上下文的版本。已提交的题若沿用早先的要求，`earlier_requirements` 按相同的要求、难度和引用分组列出对应的 `slot_ids`。响应剔除隐藏用例和内部验题凭证。
  - `verification` 的 `computed` 表示直接算出答案，`sandbox` 表示通过对应题型的隔离验证，`manual` 表示未直接验算。`ai_review` 独立记录复审结论，`status=matched` 表示独立作答与标答一致，`status=attention` 时 `reason` 说明具体分歧。无记录时不可推断已经复审。原题和 `suggestion_checks` 分别返回验题结论、警告和阻止通过的原因。
- `POST /jobs` 返回 202。提交 `request_id`、标题、入口 `origin`、来源 `source`、难度、整批要求与引用以及最多 120 个题位。每题有独立 `id`、章节、可空知识点、题型、补充要求和引用。按知识点抽题必须给出知识点。随堂还要有课件和各题的插入位置。`generate_ids` 为空数组时保存草稿，省略时生成全部，指定子集只启动这些题位。
- `POST /jobs/{job_id}/actions` 使用独立 `request_id` 和题位的 `id`、`version`。`expected_revision` 校验整个任务。边生成边编辑时，保存计划和增量提交使用 `expected_plan_revision` 防止覆盖另一窗口的修改，其他题的进度和审核不使该版本失效。支持 `save`、`generate`、`retry`、`stop`、`cancel`、`regenerate`、`replace`、`ai_review`、`revise`、`accept`、`discard`、`edit`、`check`、`uncheck`、`skip`、`unskip`、`keep`、`approve`。通过本题只记审核进度，明确执行 `approve` 才将所选题写入题库。相同请求可安全重放，相同编号的不同请求或版本冲突返回 409。停止生成保留已有结果，放弃整批保留已入库题目。
  - 同一任务可多次提交 `generate`，另一次请求的题位独立调度，并发受现有配额限制。命题要求只更新未发出、已失败或已停止的题。已发出的题按提交时的要求继续生成和改题。`cancel` 携带题位时只停止指定题，空列表放弃整批。`stop` 停止全部正在处理的题。
  - `revise` 可在上一稿上继续，`omit_rounds` 指定不再沿用的要求。`replace` 根据单题要求另出一道。两者都须确认采纳，放弃或失败保留原题。
  - `ai_review` 一次只接受一道待审的基础题（`manual`）或辨析题（`sandbox`）。已有修改建议时须先处理建议。复审期间 `reviewing=true`，保留原题。对有复审分歧的题执行 `approve` 前须先单独 `check`，明确被 `blocked_reason` 拦截的题须先修正。手工改题后原复审记录失效。
- `GET /materials/{material_id}/pages` 返回授权课件页的正文与版本，用于定位和摘引。图片与单页 PDF 复用资料预览鉴权。`GET /templates` 与 `POST /templates` 读取和保存个人模板，修改已有模板须匹配版本。客户端草稿不能代替服务端校验课件、题目、章节或插页权限。

### 课程工作室（知识图谱、智能出题与组卷）

智能配题将课件正文的 24,000 字符额度按页共享，短页用不完的额度留给长页。规划时结合知识点所在小节、简介、关联页与库存。题量超出预算时从全章候选中选取，兼顾小节覆盖、知识点重要性与题型多样性，最后恢复教学顺序。客观练习按课件操作选择题型，构造输入适合寻找错误、倒推结果或触发异常，代码排序考查步骤依赖，代码辨析考查相近写法的差异。库存用于抵扣待补数量，不规定题型比例。固定客观练习优先保留模型推荐的代码排序、代码辨析和输入构造，每种优先一次。动手题结合知识点关联页的代码、算式或操作依据筛选，缺少依据时回到基础题。纯编程练习没有合适任务时返回空 `rows`、零估时与改用客观练习的建议。

以下路径位于 `/api/teacher/courses/{course_id}/course-studio`，课程负责人及管理员可在未开班时使用（学生 403，未配置作者期模型触发 AI 任务返回 409）。

- 教师主动调用 `POST /activity-assembly/plan`，提交 `chapter_id`、`category`、`mode`、`minutes`（10、20、30）、`difficulty`（易、中、难）和测验专用题开关 `assessment_only`。按本章可见课件、知识点和可用题型库存生成建议，返回 `strategy`、按教学顺序的 `rows`（知识点 ID、题型序列、备用数、课件上下文页码）、`estimated_seconds` 和因预算或编程批次上限裁去的题数 `trimmed`。仅客观练习支持 goals。该模式逐点返回每轮抽取数 `draw` 和目标题池 `pool_by_kind`，`slots` 为空，备用数为题池总数减抽取数。智能配题每点最多规划 20 道，按各知识点难度分别选择每轮抽取数的 3、4 或 5 倍作为该点题池目标（含本轮），按实际抽取数调整题型数量。每点上限为 20 道，必要时减少抽取数以保留至少三轮。估时按题池加权平均耗时乘每轮抽取数计算。练习规则可保存 `target_seconds` 为整轮时间目标，目标项 `total` 表示每轮抽取数，`by_kind` 只保存教师指定的每轮最低数，`pool_by_kind` 表示各题型题池目标。题池分布可随库存调整，固定题单、编程练习和测验的备用数为 0。库存接口的 `seconds_by_slot` 按易、中、难给出每题估时，备用题不计入每轮时长。无课件或模型不可用返回 409，知识点需 1 至 65 个，模型响应无效返回 502。配题不会生成题目、改写草稿或发布。
  - 输出被截断、JSON 格式错误或题量、题型、知识点校验失败时，共用一次重新生成完整方案的机会。截断后在命题输出上限内扩大预算，对支持关闭思考的官方 DeepSeek 型号临时关闭思考。格式或内容校验失败时只补充校验要求、本章 ID 和题型范围。两次分别限流计量，不修改功能用模设置。校验仍未通过时保留原方案。
  - 短暂排队或模型暂时限流时，429 带 `Retry-After` 秒数。配题页显示倒计时，最多自动重试三次。手动修改题单或关闭工作区即停止等待，迟到的结果不覆盖手动配置。日额度不足时不自动重试。

- 讲稿节奏与导出：`GET /materials/{material_id}/pacing?section_minutes=10&chapter_minutes=90` 测算页级与小节口播字数/时长；`GET /materials/{material_id}/export?kind=source|script&fmt=docx|md` 导出整理稿或口播讲稿。
- 知识点抽取与图谱导出：`GET /knowledge` 返回按章分组的课件与知识点结构（含课件来源页码）；`POST /chapters/{chapter_id}/knowledge/extract` 提交后台抽取任务（202 `JobSnapshot`）；`GET /knowledge/export?fmt=xmind|xlsx|docx&chapter_id?` 导出思维导图、Excel 清单或 Word 大纲。
- `POST /chapters/{chapter_id}/exercises/generate` 返回 202 和 `JobSnapshot`。章节题量 `counts` 与知识点配额 `point_quotas` 支持 `single`、`multiple`、`true_false`、`fill_blank`、`code_order`、`code_compare`、`code_input`。章节每种最多 30 题，知识点配额最多 60 行，每个知识点每种最多 20 题。测验专用请求含任一练习专用题型的正数配额时返回 422。有效生成结果以 `status="draft"` 和 `source_type="ai_generated"` 写入，教师审核后方可使用。
- 排序题、辨析题和输入构造题每批仅发起一次出题请求。任务结果的 `generation_stats` 记录题型 `kind`、请求数 `requested`、批内通过数 `accepted`、逻辑调用数 `calls` 和用时 `elapsed_ms`。知识点批次另含序号 `batch`。缺题原因见 `notes`，跨题型查重后的实际新增草稿数以 `created` 为准。
- `POST /chapters/{chapter_id}/coding-exercises/generate`（202 `JobSnapshot`，`kind="coding_exercises_generate"`）基于章节资料生成 Python 编程题（`fill_code`/`debug`/`design`，单次 1–12 题，支持正交难度、用途、聚焦知识点、语法边界约束与独立盲解复验），经沙箱权威输出回填与初始代码反送分检验后以草稿入库（生产环境未配置 `go-judge` 返回 409）。可选 `slot_point_ids` 按编程子类传入题位知识点 ID 数组，长度与对应的 `counts` 一致。ID 须在 `knowledge_point_ids` 中，`null` 表示该位不指定知识点。教师审校改为 `ready` 后可用于小镇练习与组卷（`usage="assessment"` 仅用于测验、不进入练习抽题池）。`GET /exercises/validate` 与 `GET /exercises/export?fmt=xuexitong_xlsx|xuexitong_txt|xlsx` 执行学习通模板校验并导出单选、多选、判断和填空，跳过代码理解题和编程题。
- 智能组卷：`GET /exams` 列出课程备课试卷；`POST /exams/gaps` 核查蓝图四类客观题及 A/B 卷重复率上限下的缺口；`POST /exams/fill-gaps`（202 `JobSnapshot`）按章节补齐客观题草稿；`POST /exams/generate`（201）抽题生成并持久化试卷快照；`GET/PATCH/DELETE /exams/{exam_id}` 与 `GET /exams/{exam_id}/candidates` 支持元信息编辑、调分、上下移、换题与移出；`GET /exams/{exam_id}/export?kind=student_docx|teacher_docx|blueprint_xlsx|xuexitong_xlsx|xuexitong_txt|zip&variant=A|B` 导出学生卷、解析卷、双向细目表、学习通导入或整包 ZIP。组卷草稿独立于学生在小镇作答的章节测验。
- `GET /activity-assembly/paper?chapter_id=…&activity_id=…` 读取当前教师在该课程、本章、本次测验的工作草稿。省略 `activity_id` 时使用本章新建测验的独立草稿。返回 `{revision,paper,jobs,questions}`，初始为 `{revision:0,paper:null,jobs:[],questions:[]}`。题目包含有序题单与生成结果中当前可用的题目摘要、`status`（`ready` 或 `draft`）和 `can_approve`，剔除已失效或被练习、随堂小测占用的题目。
- 同地址 `PUT` 接收 `{revision,paper:{question_ids,job_ids,state}}`，两组 ID 各最多 100 个且各自不得重复。`state` 保存标题、配额、选项及本轮生成计划等界面状态，最多 64 KiB。成功返回新 `{revision}`，并发覆盖返回 409，题目不符合本次活动选题条件返回 422。`paper:null` 清除本人当前工作草稿并保留并发标记。保存和清除均不修改正式活动或学生记录，待审题仅占位，审核通过后才能用于活动。
- `POST /activity-assembly/paper/jobs?chapter_id=…&activity_id=…` 接收 `{job_ids}`，按请求顺序返回 `{jobs,questions}`，含失败任务已产出的有效题目。测验仅允许本人在本章发起的测验用途客观题和编程题任务，任务不存在或越权返回 404。轮询不会触发生题。
- 上述三项接口支持 `category=objective_practice`。固定题单使用 `mode=fixed`，按知识点刷题使用 `mode=goals`。读取工作稿和轮询任务时，待审辨析题摘要中的 `needs_example_run` 标明审核时是否需要浏览器补验，摘要不包含私有示例。每种模式的工作稿和版本号独立，按课程、章节、教师和已有活动 ID 隔离，未指定活动 ID 时使用新建练习的草稿。首次 `GET` 可省略 `mode`，优先恢复有待审题或未完成生成任务的模式，其次取最近保存的非空工作稿，通过 `mode` 返回。保存与查询任务时指定当前模式。
- 为客观练习补题时使用 `usage=both`，传入 `paper_batch_id`、`paper_mode` 和已有练习的 `paper_activity_id`。只接受属于本次客观练习和当前模式的任务。练习排除测验专用题及已被测验、随堂小测占用的题目。知识点练习的待审题仅用于本次补题计数，审核后才参与抽题。
- `GET /jobs?limit=20` 读取任务列表，`GET /jobs/{job_id}` 读取单次执行的状态、进度、结果与错误。详情中的 `output_questions` 按生成顺序列出该任务记录且当前可见的题目 ID 和标题。`POST /jobs/{job_id}/cancel` 请求取消任务。

## 班级课程与包交换

课程接口在路径中指定 `course_id`。班级开放与学生数据另按 `classroom_id` 鉴权。包内使用稳定标识，导入后以服务端返回的标识访问课程实体。

- `GET /teacher/courses/{course_id}` 返回课程名称、负责人、包标识和修订。`GET /teacher/courses/{course_id}/ids` 查询稳定标识与运行标识的映射。
- 格式 5 或 6 导入章节、资料任务条件、知识点、题库、两类练习、测验及媒体。可选的 `content/exams.jsonl` 保存组卷草稿，预览在 `diff.exams` 展示差异。含多用例题须用格式 6。预检拒绝格式 4 及更早的包。固定地图、平台角色和答疑配置由部署提供。
- `POST /teacher/courses/{course_id}/imports/available/preview` 接收 `package_key`，校验私有目录副本并返回差异、阻断项、学习记录影响和过期时间。
- `POST /teacher/courses/{course_id}/imports/{preview_id}/apply` 接收 `request_id,expected_revision`，提交前复核内容指纹、课程修订与影响，重复请求返回原回执。
- `GET /teacher/courses/{course_id}/export` 在私有交换目录生成完整课程包，返回 `directory,path`。题目答案与课件媒体只供授权教师交换。账号、成员关系、学习记录及部署密钥均属于当前平台。
原始包、预览和答案只供授权教师。学生只获得过滤后的运行DTO；secrets目录名本身不构成权限边界。课程文件保存在REBORN_COURSE_EXCHANGE_ROOT，运行媒体保存在原私有存储，两者不是公开静态路径。

## 章节任务点

教师可用 `PUT /teacher/courses/{course_id}/chapters/{chapter_id}/activities/order` 调整本章练习和测验的顺序。请求传入原顺序 `previous` 与新顺序 `ordered`，两者均为本章可见的全部活动 ID。服务器在同一事务中保存并接受重复提交，活动列表变化时返回 409。候选题接口提供 `difficulty` 和最多 160 字符的 `prompt_preview`，完整题目按需读取教师题目详情接口。

学生通过 `GET /chapter-tasks?classroom_id=…` 获取全部已开放章节和本人的 `player_position`（`map_key`、`tile_x`、`tile_y`、`direction`、`chapter_id`）。尚无位置记录时返回默认出生点，`chapter_id` 为 `null`。每章的 `tasks` 包含资料、客观题、编程题和测验的必做标记、`completed`、`locked`、`lock_reason`、进度单位及分页资料的服务端已读页码列表 `visited_pages`/`visited_page_ids`。学生端刷新任务时同步已重置的位置，关闭重新锁定或已移除的活动。正文阅读通过 `POST /chapters/{chapter_id}/materials/{material_id}/participation?classroom_id=…` 上报 `session_id,sequence,visible,page_id?,discard_previous?`，视频另传 `position,playing,playback_rate`。服务端按学生、班级、章节和资料维护同页连续可见起点（`page_since`）并累计不同页面、有效前台时间或有效观看片段，`discard_previous=true` 用于快翻不足 1 秒离页时避免因网络延迟误记上一页。

教师通过 `GET /teacher/courses/{course_id}/chapters/{chapter_id}/material-tasks` 获取 `items`，其中 `inline_question_count` 是本章阅读范围内参与计星的随堂小测题位数。更新单项使用 `PUT /teacher/chapters/{chapter_id}/material-tasks/{material_id}`，提交 `task_role,rule,order_index?`。课件默认必做并要求整份阅读，可设页范围、页数和最低时长；视频与文本作为参考资料。排序使用课程范围内的 `PUT /teacher/courses/{course_id}/chapters/{chapter_id}/material-tasks/order`，提交本章全部资料 ID 的原顺序 `previous` 与新顺序 `ordered`，冲突返回 409。阅读与练习星级共同计入章节测验门槛。

管理员通过 `GET /admin/teaching-roles` 查看全站角色与可用素材。`POST /admin/teaching-roles/{key}` 接收带 `expected_revision` 的 multipart 元数据和可选图片，保存名称、人设、立绘及像素形象。`GET /teaching-roles/{key}/image/{kind}` 为已登录用户提供角色自定义图片。

## 目录课程包接口

`GET /teacher/courses/{course_id}/packages` 列出可访问的目录，mine 标记本人导出，shared 标记共享包。`POST .../imports/available/preview` 对目录创建私有副本，生成内容指纹并执行完整校验与影响分析；确认应用时再次核对指纹、课程修订和授权。教师可将任意共享包导入本人管理的班级，不能借共享包修改其他教师的班级。

`package_key` 仅接受 `mounted-` 加64位十六进制摘要，不接受旧 `uploaded-` 标识。`GET .../export` 返回JSON，包含 `directory` 和 `path`，完整课程已写入服务器 `data/course/` 下的目录。旧ZIP上传、下载及预览应用分支均已退出。旧待应用的非目录预览返回422并要求重新选择目录；已完成导入的幂等回执仍按原请求返回，不重新执行导入，也不删除课程或学习记录。

课程包列表增加 directory、created_at、chapter_count 和 question_count。created_at 表示该包的 exported_at 或原始 created_at。列表仅读取章节定义和题目索引生成摘要，正式预览及应用仍执行完整校验。新导出目录为 export-<课程ID>-<安全课程名>-<北京时间YYYYMMDD-HHMMSS>-<8位随机串>，预检校验所选目录的格式版本。

GET /teacher/course/packages 返回个人导出及历史共享目录。DELETE /teacher/course/packages/{package_key} 允许导出者或管理员删除导出包，默认包受保护。原课程级接口仍校验目标课程权限。POST /teacher/course/packages/create-course 接收 package_key、name 和 request_id，完整校验并在同一事务中创建独立课程，重复请求返回同一课程。

导入预览的暂存副本在已应用或24小时过期后由后台周期清理。预览与应用接口继续使用既有有效期和幂等规则，成功回执独立于文件保留；同请求重试仍返回duplicate结果。清理忙碌跳过，处理中的预览、应用和导出持有交换目录锁。

## 评测管理

所有路径以 `/api/teacher/judge` 为前缀，需教师或管理员身份；带 classroom_id 的读取再校验班级所有权；省略 classroom_id 的读取仅管理员可用，覆盖全站。学生403，越权班级403，不存在的班级/该班提交404。

- `GET /service?classroom_id=…`：返回全局paused、受限health快照、checked_at、worker_seen_at、worker_alive与本班counts。只有管理员收到global_counts与最近50条events，不泄露其他班提交。
- `PUT /service`：仅管理员；严格DTO `{paused:boolean,reason:string}`，原因去空白后非空、最多200字符。全站控制持久化并记录操作者与原因；不修改成绩或停止正在执行的请求。
- `POST /service/probe`：仅管理员；即时连接、认证、隔离检查，保存受限结果，不执行学生代码。不返回执行服务地址、文件列表或密钥。
- `GET /submissions?classroom_id=…&q=…&status=…&page=1&size=25`：本班服务器Python评测提交（排除browser_practice练习回执），返回items/total；q最多100字符，匹配姓名/学号/当前题目名或完整提交编号；size为1–100，按提交时间倒序，列表无代码、输入和输出。
- `GET /submissions/{id}?classroom_id=…`：教师私有代码、feedback、提交时cases快照与diagnostic。每例附public标记、input、expected_output和可空result；result包含status/stdout/stderr/time_ns/memory_bytes/output_truncated。历史无诊断返回null，缺少某例结果也为null，不借用当前题目数据或伪造历史输出。题目/活动名称为当前名称。浏览器试运行和练习正式提交均不产生此处记录；其回执也不计入本班counts或global_counts。

原有学生提交DTO不增加教师诊断字段；教师查询、检测与管理均不触发模型调用。

评测详情的旧记录若已保存公开samples回执，可返回result.source=public_receipt并仅展示该公开证据，CPU/内存为空；隐藏结果仍为空。新私有诊断与历史公开回执在界面明确区分。

评测日期过滤：`GET /teacher/judge/service`与`GET /teacher/judge/submissions`共同接受可选`since`/`until`（必须成对、带时区的ISO时间，且since<until，否则422），采用左闭右开`[since,until)`。列表及本班counts按Submission.created_at过滤，在过滤后计算total和分页；events按发生时间过滤（仍只保留最近50条），health/heartbeat及管理员global_counts保持实时、全部日期。省略两者表示全部时间。页面默认近七天，按VITE_TIME_ZONE（默认Asia/Shanghai）把首日00:00与结束日下一天00:00转为UTC，日期首尾均包含；跨夏令时使用当地午夜而非固定增加24小时。查询日期不删除、重评或修改历史提交。

## Content deletion preview and confirmation

- `POST /teacher/courses/{course_id}/content-deletions/preview` 接收 1 至 100 项 `targets`，每项含 `kind`（`chapter|material|question|activity|knowledge_point`）和 `id`。可用 `include_related_questions` 将符合条件的关联题纳入删除范围。学生题仅可显式选中，预览绑定作品版本。确认后同步下架作品、撤展并关闭待处理反馈，已归档作品保持归档。返回 `id,revision,confirmation,expires_at,remove,detach,preserve,blockers,affected_students,ending_sessions,history_policy,related_question_count`，预览绑定发起人和课程，有效期 15 分钟。
- `POST /teacher/courses/{course_id}/content-deletions/{preview_id}/confirm` 接收 `confirmation` 和 `confirmed:true`。提交时复查权限、课程修订和影响范围，在同一事务中撤下内容并解除关联。成功返回 `{ok:true,removed,detached,history_preserved:true}`，重复确认返回原回执。过期、变更或受阻返回 409，确认文字不匹配返回 422，预览不属于当前课程或发起人时返回 404。
- Retired content is excluded from current teaching and export. Learner evidence and required private files remain. Judge history queries explicitly include retired question/activity metadata; student GET /submissions/{id} can read only their own retained receipt in an authorized class, with existing hidden-case redaction. A still-current submitted assessment retains its original questions, even if those questions were retired from the bank. No restore, purge, regrade or arbitrary force-delete endpoint is introduced.


### 任务管理

课程和管理员的 synthesis 列表按同一时间顺序对课件执行与 AI 创作任务筛选、计数和分页。课件行沿用执行记录格式，AI 创作行使用 `source=studio` 并包含 `job` 快照。课程的 `course-studio/jobs?workspace=true` 返回待处理任务和最近的执行情况。AI 任务使用 `POST /api/teacher/courses/{course_id}/course-studio/jobs/{job_id}/cancel` 取消，历史失败课件任务使用 `POST /api/teacher/courses/{course_id}/synthesis/runs/{run_id}/cancel`。取消后，该次执行退出待处理队列，在历史记录及状态筛选中归为 `cancelled`。旧版已忽略记录按相同状态展示。重试使用 `/retry` 按原配置重新校验并创建新的执行记录。

`view=history&status=all` 保留已重试或被同资料新任务接替的失败和中断记录，以及原执行状态和诊断。课件行用 `retried` 标记显式重试，用 `superseded` 标记已重试或被接替的失败和中断。已重试的 AI 创作行带 `job.retried=true`。这些记录退出 `status=failed|interrupted` 筛选及异常横幅使用的待处理计数，课件记录也退出全局概览的 `synthesis_counts` 对应计数。界面隐藏这些记录的重试和取消入口。已标记取消的记录仍归为 `cancelled`。

- `GET /api/teacher/courses/{course_id}/synthesis`：教师本班/管理员可读，学生403。参数 `query/view/status/page/size`；view为all/running/history，status为all/running/done/failed/interrupted/cancelled，页大小1–100。按执行记录分页，不列未执行资料。返回items、筛选total和搜索范围counts。每项包含执行记录id、资料ID/标题/类型、kind/status、done/total、message、failed、started_at/finished_at、requested_by显示名、scope、material_available、retryable/retry_note；不返回凭据、正文或文件地址。已删除资料仍保留执行记录，关闭查看和重试。
- `GET /api/teacher/courses/{course_id}/synthesis/runs/{run_id}` 按执行编号读取详情。全站管理员可用 `GET /api/admin/synthesis/runs/{run_id}`。进度包含本次请求的阶段、当前阶段及其百分比和单位；定位信息使用已记录的批次和页码，旧记录只在能核对时补充页码。
- `POST /api/teacher/courses/{course_id}/synthesis/{material_id}/cancel` 接收 `expected_started_at`。排队中的批量任务立即取消，已认领的任务记录取消请求并返回 cancelling，执行器在步骤边界停止后返回 cancelled。取消当前失败任务后返回 `cancelled` 状态，重复取消保持同一结果，已记录的失败原因和生成内容保留。
- `POST /api/teacher/courses/{course_id}/synthesis/{material_id}/retry`：正文 `expected_started_at`，可重试有保存参数及指纹的明确失败、已取消或确定尚未执行即中断的任务。资料行锁内再次核对最新任务及失败时的资料/讲稿指纹；重复、内容变化、参数损坏或不兼容，以及不支持的旧任务返回409。批次按原配置处理已记录的失败页，执行记录的 `scope` 显示重试页码。流水线保留上次剩余阶段，包括续跑时在队列中取消的任务。接口返回新的任务状态，上游失败仍明确返回错误并保留已成功页。查询、筛选及打开页面零外部生成调用。

`narration_jobs`继续作为资料级执行锁；`narration_runs`每次执行新增一行，心跳进度和最终结果同步到该次记录，重试不覆盖历史。b72c49e018a3只回填实际存在的最近任务，不能恢复已覆盖记录。已认领任务的心跳过期显示interrupted，执行结果待核查；新任务接管时旧次记录保留待核查，不捏造结束时间。

### 体验开发工具

接口前缀为 /api/dev/experience（仅development且REBORN_DEV_TOOLS=1注册）与 /api/teacher-town/experience（仅教师本人当前班级体验学生）。每次校验classroom_id和认证归属，教师原身份/其他学生/其他班级不能借用；不存在或非本人检查点404，非法选择422，状态过期/待判题/助教进行中409。所有操作不调用模型。章节须在本班已发布且已到开放时间，演示通行也受此限制。教师体验开启演示通行后，`/world` 与 `/chapter-tasks` 返回 `demo_pass: true`。活动条目通过 `draft_preview` 标识草稿，通过 `demo_bypassed` 标识已放行的任务锁。

| 方法与路径 | 契约 |
| --- | --- |
| GET 空路径 | 传入 `classroom_id`，返回当前所在章节、角色位置、快捷地标、章节开放/解锁与必做进度摘要、资料与活动定位信息、演示通行状态和检查点摘要。教师体验目录显示未开放章的标题与发布状态，其 `available` 和 `accessible` 均为 `false`。资料和活动仅列出已开放章的内容，教师体验可查看章内草稿活动。普通开发目录只列出已开放章。 |
| POST /chapter | 传入 `classroom_id,chapter_id,landmark?`，普通开发账号与教师体验均可跨前置锁直达已开放章，未开放章返回 403。成功时返回最新 `world`。 |
| POST /warp | 传入 `classroom_id,landmark(south_gate\|crystal_pillar\|east_gate\|library\|workshop\|arena\|mayor_hall),chapter_id?`，在可定位的章节内瞬移至地标或建筑入口，返回最新 `world`。 |
| POST /demo-pass | 教师体验专用。传入 `classroom_id,enabled`，返回 `demo_pass,world`。通行标志绑定教师后台登录会话，刷新后保留，教师退登后失效。关闭时清除章节直达标志，将处于未开放或未解锁章的角色送回可进入的章节。 |
| POST /reset-activity | 教师体验专用。传入 `classroom_id,activity_id`，重置已开放章的指定练习或测验（同步清除该活动关联题池/已抽题的 `question_exposures` 已见记录），保留资料阅读、其他活动及通行状态。返回 `deleted,cleared_scope,world`，其中 `world` 包含重置后的章节解锁状态。 |
| POST /reset-chapters | 传入 `classroom_id` 与非空 `chapter_ids`，按指定章节重置本人进度并校对落点，同时清除所选章节关联题目的 `question_exposures` 已见记录（教师后台批量重置真实学生不清理曝光记录）。返回最新 `world`、`deleted`，并在 `cleared_scope` 中返回章节、活动、独占资料和可清理的旧题目草稿 ID。待判题或助教进行中返回 409。 |
| POST /open | 传入 `classroom_id,kind,target` 与可选 `chapter_id,page_no,question_no,video_time`。在同一事务中校验目标、同步角色所在章，返回 `workspace,world`。普通开发账号打开已开放但尚未解锁的章节资料时，若无该章直达标志，保留原落点。 |
| POST /checkpoints | classroom_id、name（1–80字）、client_state（最多256KB）、可选UUID request_id；每班每人20个上限，同request_id重试返回同id。服务端生成体验快照，不接受客户端任务/成绩状态。 |
| GET /checkpoints/{id}/preview | 核对本人班级和定义指纹，返回 `name,expected`。 |
| POST /checkpoints/{id}/restore | classroom_id、expected；状态/定义变化409，校验地图合法点，恢复本人体验记录并返回client_state。客户端只恢复本人班级的read/draft缓存键。 |
| DELETE /checkpoints/{id} | classroom_id查询；仅删除本人检查点。 |
| POST /spawn | 回到本人当前班级的出生点，返回最新 `world`。客户端在当前游戏实例中应用新落点，成功后关闭工具面板。 |

检查点保存角色位置和客户端阅读位置、草稿。恢复前须核对地图与定义指纹和本人当前体验状态。服务器保存的学习参与、提交、试卷、成绩和助教历史独立保留。

### 多选题答案契约

`kind: multiple_choice` 使用公开选项字符串与私有正确答案字符串数组；练习 `/submissions`、测验草稿/交卷的 `answer` 均为字符串数组，不接受逗号拼接文本代替数组。交卷要求至少选一个有效且不重复的选项，少选可以交卷但判错；评分为集合完全相等，不受选择顺序影响、不设部分分。草稿及锁定答案保留数组；学生响应不含正确答案。助教状态可携带学生当前选择的数组，仍只在明确提问时调用且不接收私有答案。

## 统一题目定义与历史回执

完整题目附带 `definition`，兼容已有平面字段。教师题库分页摘要附带 `origin,definition_revision`。智能题库列表和详情使用 `bank=true`，该列表按 `origin` 筛选来源，学生题摘要附带 `student_work` 的班级、作者昵称和状态，仅返回已发表题面。普通选题接口仍排除学生题。筛选候选和离线交换文件继续使用各自的轻量形式。`schema_version: 1` 标识定义格式，`revision` 标识本题不可变版本，`content_revision` 用于判分内容及测验增量重发。排序、辨析与输入构造题自身的 `structure.version` 仍标识代码用例格式。

- 共同字段包括 `kind,origin,usage,difficulty,body`。来源标记教师手工、AI 生成、导入或学生创作。难度规范为 `easy,medium,hard` 或空。`body` 按题型区分稳定选项 ID、判断、填空位、代码块与程序、公开用例及编程子类型。
- 教师详情额外包含章节、知识点和资料页引用，`answer_key` 承载私有答案、隐藏用例与解析。学生题面只给公开字段。浏览器练习使用现行公开样例，正式测验继续走原有提交与判题通道。
- 客观练习和训练场在原 `answer` 字段提交 `{schema_version:1, revision, kind, response}`。单选提交 `{choice_id}`，多选提交 `{choice_ids}`，判断提交 `{value}`，填空提交 `{blanks:{b1:内容}}`。排序与辨析的 `response` 使用该题原有作答或多用例回执。服务端按所领题位版本解析，版本冲突返回 409，格式不符返回 422。旧作答格式仍可用。
- 新提交记录 `question_revision`。`grading` 包含版本、题目 ID、状态和旧记录标记。`GET /submissions/{submission_id}?classroom_id=…&include_question=true` 在原有授权范围内附加该次提交的公开题面。旧记录版本为空时使用升级时留存的首版作为回看基线，真实历史版本未知。旧回执不强制补写字段。

## 学生创作与反馈

以下接口以 `/api/creation/{cid}` 为前缀。学生经 `GET /studio` 查看解锁章节和课件资源，知识点的 `locations` 包含本章已授权课件的 `material_id` 与 `page`，兼容课程包页面标识和备课抽取的课件页码。学生经 `GET /works` 按状态、章节、标题和排序查询自己的作品及退回意见，每页 12 件，`wid` 定位单件作品。`GET /ledger` 按作品汇总本班个人创作奖励，支持标题、奖励类型和起止日期筛选，指定 `wid` 后按时间倒序返回到账记录，均每页 10 条，不返回评价人标识。学生经 `PUT /draft/{wid}` 保存草稿，主动 `POST /submit/{wid}` 投稿。课件页图 `GET /page/{chapter}/{mid}/{page}` 不产生阅读证据。作品展 `GET /gallery` 按分类、章节和作品名、作者昵称或知识点筛选，每页 24 件，返回 `items`、`page`、`total`、`counts` 和可选章节 `chapters`。仅返回本班可见作品，含所属章节编号 `chapter`、标题 `chapter_title` 和顺序 `chapter_order`，不携带题干与答案，`POST /trial/{wid}` 首次打开即标记已看过，试答后返回解析。

学生题作答后，提交回执和已答题位的 `feedback.author_nickname` 返回出题人昵称，`feedback.explanation` 只返回解析。学生可经 `GET /feedback/mine/{sid}` 和 `PUT /feedback/{sid}` 读取和修改已有作答的评价，问题报告另存原因及说明。教师经 `GET /inbox` 按班级、页签、来源、事项和关键词查询摘要，每页 20 条。用 `GET /record/{wid}` 查看投稿，`history` 指定该作品的处理快照。用 `GET /feedback?qid=…&version=…` 查看该题指定版本的反馈，每页 10 条。`GET /statistics` 返回本班正式学生的汇总、匹配人数与分页结果，`student` 按学号查看投稿，`export=true` 取全部匹配学生。列表页码 `page` 从 1 开始。`GET /reviews` 的 `audit` 提供审核摘要，`findings` 仅在有详细复核记录时返回盲答、存疑项说明及可核验的引用页文字，学生接口不返回这些字段。教师页图 `GET /review-page/{mid}/{page}` 校验班级和课程归属。`POST /review/{wid}?action=return` 要求非空的 `note`，退回后教师仅能查看该次投稿快照。已采纳或暂停的作品退回后保留作品与原题关联，重投为待审，教师通过 `POST /review/{wid}?action=accept` 发布新版本。`expected_review` 对应投稿列表的 `order`，从反馈退回时 `expected_revision` 对应当前题目版本。校验失败返回 409。学生题暂停或确认错误时，只有教师明确提交 `share_reason=true` 的当次意见才作为暂停说明展示给作者，旧备注默认不公开。`POST /moderate` 按题号及指定版本处理反馈，不能直接恢复已退回或待审的作品。展区试答提交携带打开题目时的 `revision`，版本不匹配时须重新打开。

作者通过 `POST /works/{wid}` 提交 `action`、`version` 和可选的 `note`。动作包括删除草稿、恢复、彻底删除（`delete/restore/purge`）、撤回投稿（`withdraw`）、申请下架或放弃修订（`remove/abandon`）、取消申请（`cancel`）、补充说明（`explain`）、归档和取消归档（`archive/unarchive`）。`GET /studio` 同时返回已领取采纳奖的章节编号 `awarded`。作品版本过期返回 409。教师经 `POST /review/{wid}` 使用 `approve_removal/decline_removal/respond` 处理申请或回复说明。退回后的私有编辑不会进入教师列表和统计。

教师通过 `GET /api/creation/notices/{course_id}` 获取有权限的在教班级待审作品数与待处理问题数。问题按班级、题目和版本合并，仅统计正式学生未处理的负评或问题报告。
