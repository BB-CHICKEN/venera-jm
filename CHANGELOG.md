# 更新说明

### v1.9.6 (2026-12-31)

**修复**
- 自动签到失败后不重登导致持续漏签：登录保活检测到登录过期时，此前仅抛出 `Login expired` 错误但无人接管，导致自动签到在会话失效后持续失败且不会恢复。现已改为在检测到过期时，使用已保存的账号密码主动重新登录，再继续执行签到流程，避免因会话过期而连续漏签。
- 兼容 venera-prime 结构化评论回退（close [#9](https://github.com/BB-CHICKEN/venera-jm/issues/9)）：venera-prime 部分版本不支持宿主的结构化评论块，导致评论区无法加载。现调整为：当宿主不支持结构化评论块时，自动回退为 HTML 字符串形式传递评论内容，使 prime 端也能正常渲染评论。

**改进**
- 工具页等级 / 经验 / JCoin 展示：在工具页新增账号等级、经验值、JCoin 三项信息的展示，便于直接查看当前账号状态。
- 签到判断改用本地日期匹配：签到逻辑不再依赖服务端时间或 UTC 日期，改为使用本地日期匹配，避免因时区差异导致签到判断偏差或误判。
- 测速超时从 10s 调整为 5s：将节点/图片测速的超时阈值由 10 秒缩短为 5 秒，减少长时间等待，提升测速反馈的及时性。

---

### v1.9.5 (2026-12-19)

**新功能**
- 原生源工具页：当宿主 `APP.supportsSourceTools === true` 时，自动启用「签到与账号」（用户 ID、今日签到状态、当月签到日历、一键签到）与「线路测速」（节点延迟测速 / 图片分流测速）两个工具页；宿主不支持时回退为原有的「节点优选 / 图片分流测速 / 手动签到」按钮
- 登录状态检查：新增「启动时检查登录状态」开关（默认开启，位于「启动时刷新域名列表」下方）；后台初始化与手动刷新域名时通过 `/favorite` 接口探测登录状态并记录日志，手动刷新域名时若已过期则抛出 `Login expired` 交由上层处理
- 评论内容改为结构化解析：HTML 实体解码后解析为文字 / 换行 / 图片 / 链接内容块，剧透评论包裹为剧透块；二级回复改用主评论内嵌的 `replys` 缓存展示，不再发起无效的分页请求；评论单页数量由 6 条调整为 10 条

**Bug 修复**
- 修复签到状态误判「未签到却显示已签到」：签到状态改为以服务端 `/daily` 接口的 `record` 记录为唯一可信源，不再依赖本地 `lastCheckInDate` 缓存；工具页「签到与账号」改为异步拉取真实签到记录生成今日状态与日历
- 修复 `daily_chk` 固定返回 `{"code":200,"data":[]}` 被误判为签到成功的问题：签到后重新拉取 `/daily` 校验「今天」是否真正翻转为已签到，未翻转则提示签到失败
- 修复节点延迟测速误判：单节点超时由 4 秒放宽为 10 秒，避免慢节点被误杀；同时校验响应体必须为 HTTP 200、JSON `code === 200` 且 `data` 为字符串，避免停放域名的 HTML 页面被当作可用节点
- 修复设置项线路数量与实际不一致：API 域名下拉选项由域名池动态生成、图片分流下拉选项由服务端 `app_shunts` 动态生成，不再硬编码 5 条（原图片测速只有 4 条却可选 5 条、域名多于 5 条时无法手动选择后续线路）
- 修复图片域名池与备用池偏小：图片兜底 CDN 由 5 条扩充到 8 条；退出登录时改为清除完整域名池（含补充池）的 Cookie

**优化**
- 域名池：三个官方发布源并发竞速拉取并解密，取首个成功结果并清理前导非 ASCII 字符；内置主池 5 条 + 补充池 1 条，与远端结果合并去重并固定顺序，刷新后备用域名不丢失、线路编号稳定
- 请求稳定性：API 与图片域名各自维护健康度（成功 +1、失败 -1，范围 -10 ~ +10），失败后退避 30 秒；API 请求逐候选域名尝试（单候选 10 秒超时），网络错误或 5xx 自动切换下一候选，其他 4xx 直接报错；用户设置的线路退避期间临时切到健康度最高的可用域名
- 图片加载失败重试：候选 CDN 由固定顺序改为「未退避优先、健康度降序」，并排除当前失败的域名；图片分流测速结果同时更新对应域名健康度
- 鉴权适配：普通 API 与章节模板接口分别使用各自的协议密钥签名；从 `/setting` 返回的版本字段读取服务端协议版本，仅在服务端更新时同步请求签名中的版本号
- `/setting` 请求优化：附加秒级时间戳参数防中间层缓存，增加 30 秒内存缓存；按 `app_shunts` 的分流 key 去重后逐条请求对应图片主机，刷新分流与图片测速共用该来源

---

### v1.9.4 (2026-11-29)

**Bug 修复**
- 修复签到成功被误判为失败：`daily_chk` 接口成功时返回的是数组，原逻辑读取 `checkResult.msg` 得到 `undefined` 导致误报「签到失败：服务器返回异常」；现兼容数组响应，成功时正确提示「签到成功」
- 修复收藏夹加载吞错：`loadFolders` 捕获到 `Login expired` 时原逻辑仅打印日志并返回 `null`，导致登录过期无法被框架感知自动重登；现遇到 `Login expired` 直接重新抛出

**稳定性**
- 登录过期错误统一为 `Login expired`：`get`/`post` 中 401 分支由 `throw new Error("登录已过期")` 改为 `throw new Error("Login expired")`，与框架约定异常标识一致，确保宿主能正确识别并触发自动重登
- `post` 增加 `_allowNonString` 参数：允许 `data` 非字符串（如数组）时直接返回 `JSON.stringify(data)`，避免有效数据被 `无效数据` 异常误拦截

---

### v1.9.3 (2026-11-08)

**性能优化**
- 后台初始化延迟至 10 秒，新增 `_userActive` 标记：用户打开详情页时自动跳过后台网络任务，解决 /album 被后台 /setting 请求排队阻塞 8+ 秒的问题
- `refreshImgUrl` 启动时不再调用 `_buildShuntMapping` 并发 10 个 /setting；改为直接请求单线路并加 6 小时 TTL 缓存（键 `imgUrlCache`），仅一次 /setting 即可
- `_buildShuntMapping` 从 `Promise.all` 10 并发改为串行，单请求 3s 超时，整体 30s 硬上限，中间 yield 100ms 让出事件循环
- `favorites.loadFolders` 增加 5 分钟 TTL 缓存（`_folderCache`），详情页收藏夹状态不再每次同步阻塞

**稳定性**
- 统一 401 处理：`_reloginLock` 确保同一时间只有一个重登流程，其他并发请求等待后统一重试一次，避免多个请求各自重登叠加 10+ 秒
- `convertData` 增加格式校验：`indexOf/lastIndexOf` 提取 `{}`/`[]`，乱码/HTML 直接抛错，避免脏数据进入 `JSON.parse` 导致 `SyntaxError` 无限重试
- `get()` 的 `JSON.parse(res.body)` 加 try-catch 保护；`loadInfo` 拆段防御（`get` 失败 + `JSON.parse` 失败分别友好提示），补 `_cleanError` 剥离调用栈
- `dailyCheckIn` 不再 throw，改为 `UI.showMessage` + `return`，消除 Unhandled promise rejection
- `settings.dailyCheckIn.callback` 包装 `.catch(() => {})`
- `_verifyLogin` 遇到 401 返回 `false` 不抛异常

**体验改进**
- 错误堆栈精简：业务错误（无效漫画码、获取详情失败等）用 `_cleanError` 覆盖 `stack`，日志不再暴露 `at loadInfo` / `at get` 路径
- 简体中文化：章节「第 X 話」→「第 X 话」、分类「每週必看」→「每周必看」、排序「總排行」→「总排行」、设置「節點優選」→「节点优选」
- `loadInfo` 中 `get()` 传递自定义错误消息：无效 ID → "不存在的漫画码"，脏数据 → "获取漫画详情失败，该漫画可能被服务器限制或下架"

---

### v1.9.2 (2026-10-10)

**Bug 修复**
- 修复旧版收藏数据 id 未去混淆导致的 aid 错误（接口返回 400「漫畫ID錯誤.」，收藏未写入）：`addOrDelFavorite` 发送前统一走 `_normalizeComicId()` 校验，非纯数字 id 直接忽略并打印日志，避免脏数据进入接口（关闭 #4）
- `parseComic` 读取列表时对 `comic.id` 做归一化，避免脏 id 进入详情与收藏逻辑
- `_findComicFavoriteFolders` 匹配收藏夹前先规范化 `target`，非数字 id 直接返回空，省去多余查询

**变更**
- 显示名由「禁漫天堂(重构)」改为「禁漫天堂」，去除「重构」字样（README、源脚本、index.json 内 `name` 保持一致）

**文档**
- v1.9.2 提交统一升级 `recode-jm.js` / `index.json` / `version.json` / `README.md` 版本号至 `1.9.2`

---

### v1.9.1 (2026-10-02)

**Bug 修复**
- 评论加载/发送统一走 ID 归一化：从搜索建议或搜索框直接粘贴打开时，`comicId`/`epId` 收到的可能是整段搜索文本（含中文标题），现通过 `_normalizeComicId()` 清洗成纯数字再拼接口，修复搜索打开漫画后**评论看不了**的问题
- `loadInfo` 返回的 `ComicDetails` 补上 `id` 字段，宿主改用清洗后的数字 id 而非原始搜索文本

**重构**
- 将 `loadInfo` 中分散的 ID 提取逻辑抽成公共方法 `_normalizeComicId()`，兼容 `JM` 前缀、中英文冒号、分散数字（≥5 位）、`ep_` 章节号前缀等格式，`loadInfo`/`loadComments`/`sendComment`/`loadChapterComments`/`sendChapterComment` 统一复用

---

### v1.9.0 (2026-09-30)

**架构重构**
- 改用框架原生登录机制，移除自定义重登逻辑（`handleLoginExpired`、`_handleAutoRenew` 等）
- 401 时抛出 `Login expired`，由框架自动重登并重试
- 移除 `jm_account`/`jm_pwd`/`autoReLogin` 设置项
- `init()` 精简：网络请求移至 `_initBackground()` 异步执行，避免安装/重载超时
- 签到逻辑从 `getApiHeaders()` 中移出，改为登录验证后后台触发，不再污染每次 API 请求
- 所有 `throw` 统一使用 `new Error()`，确保宿主可通过 `instanceof Error` 识别异常类型

**新功能**
- 恢复网络收藏功能（多收藏夹、添加/删除/移动收藏、排序）

**Bug 修复**
- 章节数据由 `Map` 改为普通对象，符合框架跨桥接约束
- 5xx 服务器错误（如 Cloudflare 520）不再触发 `"Login expired"` 重登录流程，避免级联崩溃
- `loadInfo` 详情字段 null 防御：`related_list`/`name`/`description`/`likes`/`addtime` 全部加 `??` 兜底，修复宿主 `Null check operator` 崩溃
- `loadEp` 处理 `epId == null`（无分章作品回退到 `comicId`）及 `data.images` 为 null 的情况
- `account.logout` 给 `deleteCookies` 补 `https://` 协议前缀，确保 Cookie 正确清除
- 签到日期改用手动 `YYYY-MM-DD` 格式化，不依赖 `toLocaleDateString('zh-CN')`（QuickJS 不支持 locale 参数）
- 评论 `id` 映射修正：`e.id`（API 不存在）→ `e.CID`，评论点赞/回复引用恢复正常
- 评论 `isLiked` 映射补充：`e.is_liked ?? false`

**文档合规**
- `index.json` 补充 `minAppVersion` 字段
- 源脚本 `minAppVersion` 更新为 `1.16.0`（实际验证过的 Venera-Next 最低版本）
- 章节 ID 加 `ep_` 前缀，避免 JavaScript 整数键重排序导致章节顺序错乱，`loadEp`/`onImageLoad` 中 `slice(3)` 还原
- `explore` 的 `viewMore` 从字符串改为跳转目标对象 `{page, attributes}`，符合框架规范
- `subTitle` 统一为 `subtitle`，避免旧别名在普通对象返回时不转换
- 日期 `updateTime` 补零格式化（`padStart(2,'0')`），保证 `YYYY-MM-DD` 格式，追更判断不再因个位月/日出错
- 评论 HTML 提取从 `substring + indexOf` 硬切改为 `_sanitizeHtml()`，只保留文档允许的富文本标签

**数据健壮性**
- `parseComic` 中 `title`/`author` 加 `?? ""` 兜底
- `search.load` 和 `categoryComics.load` 的 `options[0]`/`options[1]` 加 `??` 默认值，避免 URL 出现 `undefined`
- 分类分区第二个 `"特殊PLAY"` 改名为 `"其他標籤"`，消除同名重复

**移除**
- 自定义版本检查逻辑（`checkVersion`/`compareVersions`），框架通过 `index.json` 自动管理更新
- `checkUpdateOnStart` 设置项

---

### v1.8.6 (2026-08-31)

**项目重构**
- 版本校验改为 `index.json`，新增 `url` 字段确保第三方维护版本（Venera-Next 等）可正常获取更新
- 更新链接改为 GitHub Release 最新下载链接
- `release.yml`：`index.json` 变更时自动发布 Release 并上传 `recode-jm.js`
- README 标明后续基于 [Venera-Next](https://github.com/CyrilPeng/Venera-Next) 开发

**搜索匹配增强**
- 无冒号时检测文字中分散数字 ≥ 5 位自动组合传入（如 `花35块吃了6份鲍鱼4份龙虾40份` → `356440`）
- JM 大写适配：`JM`/`Jm`/`jM` 前缀均可识别

---

### v1.8.5 (2026-08-30)

**Bug 修复**
- 修复 `_makeImageRetry` 箭头函数 `this` 上下文错误，导致图片加载时抛出 `TypeError` (https://github.com/BB-CHICKEN/venera-jm/issues/2)

---

### v1.8.4 (2026-08-29)

**Bug 修复**
- 修复图片加载失败 `TypeError: not a function`，`_makeImageRetry` 从 IIFE 改为普通方法
- 修复 `idMatch` 匹配后传入整个搜索框文本而非数字的问题，`loadInfo` 中增加 ID 提取逻辑
- 修复 `handleLoginExpired` 登录弹窗挂起死锁（空 `Promise` 改为 `Promise.reject`）
- 修复分类字段空值崩溃（`category` / `category_sub` 增加可选链 `?.`）
- 修复图片加载失败兜底缺少 `headers` 和 `onLoadFailed` 回调

**新增功能**
- 新增 `loadChapterComments` / `sendChapterComment` 章节评论加载与发送
- 支持中文/英文冒号后分散数字自动组合（如 `花35块吃了6份鲍鱼4份龙虾40份` → `356440`），适配隐写分享格式
- 支持 `jm` 前缀漫画 ID 输入（如 `jm12345`）
- 新增 `_makeImageRetry` 图片加载失败自动切换分流重试
- 启用标签翻译 `enableTagsTranslate`

---

### v1.8.3 (2026-07-28)

**新增功能**
- 版本检查改为请求 `version.json` 校验文件，大幅减少流量消耗
- 新增 GitHub Actions：Issue 自动校验（检查必填字段）+ 自动关闭（超时未补充信息 / 长期无活动）

**改进**
- 更新全部 API 域名（fallbackServers）和图片 CDN 域名
- 图片分流测速优化：仅测 5 个选项对应的去重线路，复用 `_buildShuntMapping` 缓存
- 图片分流映射改为动态去重，选项 N 自动映射到第 N 个唯一分流线路

---

### v1.8.2 (2026-07-28)

**新增功能**
- 启动时版本检查：启动时自动从 GitHub 获取最新版本号，发现新版本弹窗提醒用户
- 新增 `checkUpdateOnStart` 设置项（开关，默认开启），可关闭启动时检查更新
- 支持 `ghfast.top` 代理与 `raw.githubusercontent.com` 直连双路回退，5秒超时保护

---

### v1.8.1 (2026-07-27)

**Bug 修复**
- 修复图片分流测速中重复线路显示"与上相同"不准确的问题，改为显示"与线路X相同"明确标注来源

---

### v1.8.0 (2026-07-26)

**新增功能**
- 节点延迟测试：一键并行测试所有 API 节点响应延迟，按延迟排序，标注最快节点
- 图片分流测速：一键测试 5 条图片 CDN 线路下载速度，自动去重，标注最快线路

**性能优化**
- 节点延迟测试改用 `Network.get` 替代原生 `fetch`，实现真正的并发请求
- 单节点超时设为 4 秒，避免慢节点拖慢整体测试
- 图片分流测速采用两阶段流水线（并行取 CDN 域名 → 并行测速），CDN 域名自动去重

**Bug 修复**
- 修复评论发送失败：`status` 参数从 `undefined` 修正为 `'true'`
- 修复评论接口参数：`/album_comment` 端点适配 `video_id` 参数名