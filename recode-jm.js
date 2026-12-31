class JM extends ComicSource {
    name = "禁漫天堂"
    key = "jm"
    version = "1.9.6"
    minAppVersion = "1.16.0"

    static jmVersion = "2.0.16"
    static jmPkgName = "com.example.app"
    url = "https://github.com/BB-CHICKEN/venera-jm/releases/latest/download/recode-jm.js"

    // 禁漫协议密钥：普通 API 的 token 用 appTokenSecret，仅 /chapter_view_template 用 chapterTokenSecret
    static appTokenSecret = "185Hcomic3PAPP7R"
    static chapterTokenSecret = "18comicAPPContent"
    static dataSecret = "185Hcomic3PAPP7R"

    dailyCheckInInProgress = false
    _userActive = false
    _reloginLock = false
    _folderCache = null
    _replyCache = {}
    _apiHealth = {}
    _imageHealth = {}
    _settingCache = new Map()
    // 图片分流线路缓存：/setting 的 app_shunts 实际线路数，设置项据此动态生成选项
    // 启动默认 4 条，_getShuntIds 拉取到真实值后自动覆盖
    _shuntIdsCache = [1, 2, 3, 4]

    static fallbackServers = [
        "www.cdnhjk.net",
        "www.cdngwc.cc",
        "www.cdngwc.net",
        "www.cdngwc.club",
        "www.cdnutc.me",
    ];
    // 补充域名池（备用线路 6，固定顺序，刷新域名后仍保留）
    static extraServers = [
        "www.cdnutc.club",
    ];
    // 初始活跃域名池 = 主池 + 补充池（远端刷新成功后会被覆盖为最新域名）
    static apiDomains = [...JM.fallbackServers, ...JM.extraServers];
    static imageUrl = "https://cdn-msp.jmapiproxy1.cc"
    static fallbackImageUrls = [
        "https://cdn-msp.jmapiproxy1.cc",
        "https://cdn-msp.jmapiproxy2.cc",
        "https://cdn-msp.jmapiproxy3.cc",
        "https://cdn-msp.jmapinodeudzn.net",
        "https://cdn-msp.jmapinodeudzn.cc",
        "https://cdn-msp2.jmapiproxy2.cc",
        "https://cdn-msp3.jmapiproxy2.cc",
        "https://cdn-msp3.jmapinodeudzn.net",
    ]

    static ua = "Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36"

    get ua() {
        return JM.ua;
    }

    get baseUrl() {
        return `https://${this._pickApiDomain()}`;
    }

    /**
     * 完整域名列表（固定顺序）：内置主池 + 补充池 + 远端新增，去重
     * 固定顺序保证"线路 N"编号与域名稳定对应，测速编号不随远端刷新而乱序
     */
    _getAllTestDomains() {
        const seen = new Set()
        const result = []
        const push = (d) => { if (d && !seen.has(d)) { seen.add(d); result.push(d) } }
        for (let d of JM.fallbackServers) push(d)
        for (let d of JM.extraServers) push(d)
        for (let d of JM.apiDomains) push(d)
        return result
    }

    /**
     * 合并远端域名与内置池：主池 + 补充池固定在前，远端新增去重后追加
     * 防止刷新后备用域名丢失，同时保证线路编号稳定
     */
    _mergeDomainPools(remoteServers) {
        const seen = new Set()
        const result = []
        const push = (d) => { if (d && !seen.has(d)) { seen.add(d); result.push(d) } }
        for (let d of JM.fallbackServers) push(d)
        for (let d of JM.extraServers) push(d)
        for (let d of remoteServers) push(d)
        return result
    }

    // 用户设置线路优先，其余域名按健康度排序兜底；退避中的域名排到末尾
    _resolveBaseUrls() {
        const all = this._getAllTestDomains()
        let index = parseInt(this.loadSetting('apiDomain')) - 1;
        if (isNaN(index) || index < 0 || index >= JM.apiDomains.length) {
            index = 0;
        }
        const primary = JM.apiDomains[index];
        const rest = all.filter((d) => d !== primary);
        rest.sort((a, b) => {
            const ab = this._isApiBackedOff(a) ? 1 : 0;
            const bb = this._isApiBackedOff(b) ? 1 : 0;
            if (ab !== bb) return ab - bb;
            return this._apiHealthScore(b) - this._apiHealthScore(a);
        });
        return [primary, ...rest];
    }

    // 选一个 API 域名：手动线路健康时用主线路；退避中则临时切到健康度最高的可用域名
    _pickApiDomain() {
        const urls = this._resolveBaseUrls();
        const primary = urls[0];
        if (this._isApiBackedOff(primary)) {
            const healthy = urls.find((d) => !this._isApiBackedOff(d));
            if (healthy) return healthy;
        }
        return primary;
    }

    _markApiSuccess(domain) {
        const h = this._apiHealth[domain] || (this._apiHealth[domain] = { score: 0, backoffUntil: 0 });
        h.score = Math.min(h.score + 1, 10);
        h.backoffUntil = 0;
    }

    _markApiFailure(domain) {
        const h = this._apiHealth[domain] || (this._apiHealth[domain] = { score: 0, backoffUntil: 0 });
        h.score = Math.max(h.score - 1, -10);
        h.backoffUntil = Date.now() + 30 * 1000;
    }

    _isApiBackedOff(domain) {
        const h = this._apiHealth[domain];
        return !!h && h.backoffUntil > Date.now();
    }

    _apiHealthScore(domain) {
        const h = this._apiHealth[domain];
        return h ? h.score : 0;
    }

    _apiHostKey(url) {
        const m = String(url).match(/^https?:\/\/([^/]+)/);
        return m ? m[1] : String(url);
    }

    _imageHostKey(url) {
        const m = String(url).match(/^(https?:\/\/[^/]+)/);
        return m ? m[1] : String(url);
    }

    _markImageSuccess(host) {
        const h = this._imageHealth[host] || (this._imageHealth[host] = { score: 0, backoffUntil: 0 });
        h.score = Math.min(h.score + 1, 10);
        h.backoffUntil = 0;
    }

    _markImageFailure(host) {
        const h = this._imageHealth[host] || (this._imageHealth[host] = { score: 0, backoffUntil: 0 });
        h.score = Math.max(h.score - 1, -10);
        h.backoffUntil = Date.now() + 30 * 1000;
    }

    _isImageBackedOff(host) {
        const h = this._imageHealth[host];
        return !!h && h.backoffUntil > Date.now();
    }

    _imageHealthScore(host) {
        const h = this._imageHealth[host];
        return h ? h.score : 0;
    }

    get imageUrl() {
        return JM.imageUrl
    }

    overwriteApiDomains(domains) {
        if (domains.length != 0) JM.apiDomains = domains
    }

    overwriteImgUrl(url) {
        if (url.length != 0) JM.imageUrl = url
    }

    isNum(str) {
        return /^\d+$/.test(str)
    }

    get baseHeaders() {
        return {
            "Accept": "*/*",
            "Accept-Encoding": "gzip, deflate, br, zstd",
            "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
            "Connection": "keep-alive",
            "Origin": "https://localhost",
            "Referer": "https://localhost/",
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "cross-site",
            "X-Requested-With": JM.jmPkgName,
        }
    }

    getApiHeaders(time, secret = JM.appTokenSecret) {
        let token = Convert.md5(Convert.encodeUtf8(`${time}${secret}`))

        return {
            ...this.baseHeaders,
            "Authorization": "Bearer",
            "Sec-Fetch-Storage-Access": "active",
            "token": Convert.hexEncode(token),
            "tokenparam": `${time},${JM.jmVersion}`,
            "User-Agent": this.ua,
        }
    }

    // 仅 /chapter_view_template 用 chapterTokenSecret，其余 API 一律 appTokenSecret（对齐官方协议）
    _getTokenSecret(url) {
        try {
            const m = String(url).match(/^https?:\/\/[^/]+(\/[^?]*)/);
            const path = m ? m[1].replace(/\/+$/, '') : '';
            return path === '/chapter_view_template' ? JM.chapterTokenSecret : JM.appTokenSecret;
        } catch (e) {
            return JM.appTokenSecret;
        }
    }

    getImgHeaders() {
        return {
            "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
            "Accept-Encoding": "gzip, deflate, br, zstd",
            "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
            "Connection": "keep-alive",
            "Referer": "https://localhost/",
            "Sec-Fetch-Dest": "image",
            "Sec-Fetch-Mode": "no-cors",
            "Sec-Fetch-Site": "cross-site",
            "Sec-Fetch-Storage-Access": "active",
            "User-Agent": this.ua,
            "X-Requested-With": JM.jmPkgName,
        }
    }

    getCoverUrl(id) {
        return `${this.imageUrl}/media/albums/${id}_3x4.jpg`
    }

    getImageUrl(id, imageName) {
        return `${this.imageUrl}/media/photos/${id}/${imageName}`
    }

    getAvatarUrl(imageName) {
        return `${this.imageUrl}/media/users/${imageName}`
    }

    // 把用户输入的任意 id（含 JM 前缀、冒号、中文标题、章节号 ep_xxx 等）清洗成纯数字漫画 id
    _normalizeComicId(input) {
        if (input == null) return input
        let id = String(input).trim()
        if (/^[Jj][Mm]/.test(id)) {
            id = id.substring(2)
        }
        let colonIdx = Math.max(id.indexOf(':'), id.indexOf('：'));
        if (colonIdx !== -1) {
            let afterColon = id.substring(colonIdx + 1);
            let numbers = afterColon.match(/\d+/g);
            if (numbers) {
                let combined = numbers.join('');
                if (combined.length >= 5) {
                    return combined;
                }
            }
        } else if (!/^\d+$/.test(id)) {
            let numbers = id.match(/\d+/g);
            if (numbers) {
                let combined = numbers.join('');
                if (combined.length >= 5) {
                    return combined;
                }
            }
        }
        if (!/^\d+$/.test(id)) {
            let idMatch = id.match(/(\d{5,})/);
            if (idMatch) {
                return idMatch[1];
            }
        }
        return id;
    }

    _decodeHtmlEntities(text) {
        return text
            .replace(/&nbsp;/g, ' ')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;|&apos;/g, "'")
            .replace(/&amp;/g, '&')
    }

    // 把 /forum 返回的 HTML 评论解析为结构化内容块（text/image/break），
    // 适配新版结构化评论呈现；无法解析出块时回退为纯文本字符串。
    _parseCommentContent(html) {
        if (!html || typeof html !== 'string') return html || ''
        const blocks = []

        const pushText = (raw) => {
            const text = this._decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
            if (!text) return
            const parts = text.split(/\r?\n/)
            for (let i = 0; i < parts.length; i++) {
                if (i > 0) blocks.push({ type: 'break' })
                if (parts[i]) blocks.push({ type: 'text', text: parts[i] })
            }
        }

        // 依次识别 img / br / a 三种块级元素，其余按纯文本处理
        const tokenRe = /<img\b[^>]*>|<br\s*\/?>|<a\b[^>]*>[\s\S]*?<\/a>/gi
        let lastIndex = 0
        let m
        while ((m = tokenRe.exec(html)) !== null) {
            pushText(html.slice(lastIndex, m.index))
            const token = m[0]
            if (/^<img\b/i.test(token)) {
                const srcMatch = token.match(/src\s*=\s*["']([^"']*)["']/i) || token.match(/data-src\s*=\s*["']([^"']*)["']/i)
                const altMatch = token.match(/alt\s*=\s*["']([^"']*)["']/i)
                const src = srcMatch ? srcMatch[1] : ''
                if (src) {
                    const block = { type: 'image', url: src }
                    if (altMatch && altMatch[1]) block.alt = altMatch[1]
                    blocks.push(block)
                }
            } else if (/^<br/i.test(token)) {
                blocks.push({ type: 'break' })
            } else if (/^<a\b/i.test(token)) {
                const href = (token.match(/href\s*=\s*["']([^"']*)["']/i) || [])[1]
                const text = this._decodeHtmlEntities(token.replace(/<[^>]+>/g, ''))
                if (text || href) {
                    const block = { type: 'text', text: text || href }
                    if (href) block.link = href
                    blocks.push(block)
                }
            }
            lastIndex = tokenRe.lastIndex
        }
        pushText(html.slice(lastIndex))

        return blocks.length ? blocks : ''
    }

    // 判断宿主是否支持结构化评论块。
    // 结构化评论块由 Venera-Next 引入（Comment.content 可为块数组）；
    // venera-prime（venera）及旧版 Venera-Next 的 Comment.content 仅接受字符串，
    // 传入块数组会触发类型不匹配导致评论页崩溃，因此仅在明确支持时返回 true。
    // APP.supportsSourceTools 是 Venera-Next v1.21.0 起新增的新框架标志，
    // venera-prime 中不存在该字段（返回 undefined）。
    _supportsStructuredComments() {
        return typeof APP !== 'undefined' && APP.supportsSourceTools === true
    }

    // 把结构化评论块序列化回 HTML markup 字符串，
    // 供仅接受字符串评论内容的宿主（venera-prime / 旧版 Venera-Next）渲染。
    _serializeCommentBlocks(blocks) {
        if (typeof blocks === 'string') return blocks
        if (!Array.isArray(blocks)) return ''
        const escapeHtml = (s) => String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
        const out = []
        for (const block of blocks) {
            switch (block?.type) {
                case 'text': {
                    const text = escapeHtml(block.text)
                    out.push(block.link ? `<a href="${escapeHtml(block.link)}">${text}</a>` : text)
                    break
                }
                case 'image': {
                    const alt = block.alt ? ` alt="${escapeHtml(block.alt)}"` : ''
                    const img = `<img src="${escapeHtml(block.url)}"${alt}>`
                    out.push(block.link ? `<a href="${escapeHtml(block.link)}">${img}</a>` : img)
                    break
                }
                case 'break':
                    out.push('<br>')
                    break
                case 'spoiler':
                    out.push(this._serializeCommentBlocks(block.children))
                    break
                default:
                    break
            }
        }
        return out.join('')
    }

    // 把移动端 /forum 返回的评论/回复对象转成框架 Comment
    _buildComment(e, replyCount) {
        const parsed = this._parseCommentContent(e.content)
        let content = parsed
        // 移动端 /forum 的 spoiler 字段：'2' 才是剧透，'1' 为普通评论（实机验证 + JMComic-Crawler-Python 一致）
        if (String(e.spoiler) === '2' && Array.isArray(parsed)) {
            content = [{ type: 'spoiler', children: parsed }]
        }
        // 宿主不支持结构化评论块时，回退为 HTML markup 字符串，避免评论页崩溃
        if (!this._supportsStructuredComments()) {
            content = this._serializeCommentBlocks(content)
        }
        return new Comment({
            id: e.CID?.toString(),
            avatar: this.getAvatarUrl(e.photo),
            userName: e.username,
            time: e.addtime,
            content: content,
            replyCount: replyCount,
        })
    }

    // ---------- 初始化 ----------
    async init() {
        this._backgroundReady = false;
        this._userActive = false;
        setTimeout(() => this._initBackground(), 10000);
    }

    async _initBackground() {
        if (this._backgroundReady) return;
        try {
            // 自动签到是独立轻量任务，不应被 _userActive 阻塞：
            // 用户打开过任意漫画后该标志会永久为 true，否则签到将永远无法触发。
            if (this.loadSetting("dailyCheckInTask")) {
                this.dailyCheckIn(true).catch(() => {});
            }
            if (this._userActive) return;
            if (this.loadSetting('refreshDomainsOnStart')) await this.refreshApiDomains(false);
            if (this._userActive) return;
            await this.refreshImgUrl(false);
            if (this._userActive) return;
            if (this.loadSetting('checkLoginStatus')) {
                await this._keepLoginAlive().catch(() => {});
            }
            this._backgroundReady = true;
        } catch (e) {
            console.log("后台初始化失败:", e);
        }
    }

    // ---------- 登录保活检查 ----------
    // 发一个需登录的请求探测登录状态并续期；已过期时用保存的账号密码主动重登，
    // 把重登耗时提前到「打开软件 / 更新域名」时机，避免打开漫画时才被动重登卡顿。
    async _keepLoginAlive() {
        const valid = await this._verifyLogin();
        if (valid) {
            console.log("登录状态有效");
            return;
        }
        console.log("登录已过期，尝试自动重新登录");
        if (!(await this._reloginFromSavedAccount())) {
            throw new Error("Login expired");
        }
    }

    async _verifyLogin() {
        try {
            let time = Math.floor(Date.now() / 1000);
            let res = await Network.get(`${this.baseUrl}/favorite?page=1`, this.getApiHeaders(time));
            if (res.status === 401) return false
            if (res.status >= 500) {
                console.log("服务器临时不可用 (" + res.status + ")，跳过登录验证");
                return true;
            }
            return res.status === 200;
        } catch (e) {
            console.log("登录验证网络错误:", e);
            return true;
        }
    }

    // 判断异常是否为「登录失效」：覆盖 Login expired 及其中文翻译，兼容 get/post 与签到抛出的各种文案
    _isLoginExpiredError(e) {
        const msg = e && e.message != null ? String(e.message) : String(e);
        return msg.includes("Login expired") || msg.includes("登录已过期") || msg.includes("登入已過期");
    }

    // 用已保存的账号密码重新登录；成功返回 true，失败返回 false（不抛出，避免破坏调用方流程）
    async _reloginFromSavedAccount() {
        const account = this.loadData("account");
        if (!Array.isArray(account) || account.length < 2 || !account[0] || !account[1]) {
            console.log("自动重登失败：未找到已保存的账号");
            return false;
        }
        try {
            await this.account.login(account[0], account[1]);
            console.log("自动重新登录成功");
            return true;
        } catch (e) {
            console.log("自动重新登录失败:", e.message || e);
            return false;
        }
    }

    // ---------- 域名刷新 ----------
    // 官方 jmcomic 库 API_URL_DOMAIN_SERVER_LIST：三个发布源互为备份
    static domainServerUrls = [
        "https://rup4a04-c01.tos-ap-southeast-1.bytepluses.com/newsvr-2025.txt",
        "https://rup4a04-c02.tos-cn-hongkong.bytepluses.com/newsvr-2025.txt",
        "https://rup4a04-c03.tos-cn-beijing.bytepluses.com.cn/newsvr-2025.txt",
    ]

    async _fetchDomainServers() {
        let domainSecret = "diosfjckwpqpdfjkvnqQjsik"
        // 并发竞速：三个发布源同时请求，取第一个可解密的胜出（不再顺序等待超时）
        const tasks = JM.domainServerUrls.map(async (serverUrl) => {
            try {
                let res = await fetch(serverUrl, { headers: this.baseHeaders });
                if (res && res.status === 200) {
                    let data = this.convertData(this._trimLeadingNonAscii(await res.text()), domainSecret)
                    let json = JSON.parse(data)
                    if (json["Server"] && json["Server"].length > 0) {
                        return { servers: json["Server"], source: serverUrl }
                    }
                }
            } catch (error) {
                // 该源失败，等待其它源的结果
            }
            return null
        })
        const results = await Promise.all(tasks)
        for (let r of results) {
            if (r) return r
        }
        return { servers: null, source: null }
    }

    // 去掉前导非 ASCII 字符（如 BOM/乱码），保证 base64 可正常解码
    _trimLeadingNonAscii(text) {
        let index = 0;
        while (index < text.length && text.charCodeAt(index) > 127) index++;
        return text.substring(index).trim();
    }

    async refreshApiDomains(showConfirmDialog) {
        // 手动刷新域名时顺带保活：登录过期则抛 Login expired，由框架重登后重试
        if (showConfirmDialog && this.loadSetting('checkLoginStatus')) {
            await this._keepLoginAlive();
        }
        let title = ""
        let message = ""
        let servers = []
        let domains = []
        let { servers: fetchedServers } = await this._fetchDomainServers()
        if (fetchedServers) {
            servers = fetchedServers
            title = "更新成功"
            message = "已获取最新域名（自动合并内置备用池）：\n\n"
        }
        if (servers.length === 0) {
            title = "更新失败"
            message = "使用内置域名（主池 + 补充池）：\n\n"
            servers = [...JM.fallbackServers, ...JM.extraServers]
        }
        // 远端域名与内置池合并去重，防止刷新后备用域名丢失
        domains = this._mergeDomainPools(servers)
        for (let i = 0; i < domains.length; i++) {
            let isBackup = JM.extraServers.includes(domains[i])
            message = message + `线路${i + 1}:  ${domains[i]}${isBackup ? "  (备用)" : ""}\n\n`
        }
        if (showConfirmDialog) {
            UI.showDialog(
                title,
                message,
                [
                    {
                        text: "取消",
                        callback: () => { }
                    },
                    {
                        text: "应用",
                        callback: () => {
                            this.overwriteApiDomains(domains)
                            this.saveData('imgUrlCache', { ts: 0, url: null })
                            this.refreshImgUrl(true)
                        }
                    }
                ]
            )
        } else {
            this.overwriteApiDomains(domains)
        }
    }

    async refreshImgUrl(showMessage) {
        let option = parseInt(this.loadSetting('imageStream')) || 1

        if (!showMessage) {
            let cached = this.loadData('imgUrlCache')
            if (cached && cached.ts && (Date.now() - cached.ts) < 6 * 60 * 60 * 1000 && cached.url) {
                this.overwriteImgUrl(cached.url)
                return
            }
        }

        let setting = await this._fetchSetting()
        let imgHost = setting["img_host"] || null
        if (option > 1) {
            const ids = await this._getShuntIds(setting)
            const shuntId = ids[Math.min(option - 1, ids.length - 1)]
            if (shuntId != null) {
                const sub = await this._fetchSetting(shuntId)
                if (sub["img_host"]) imgHost = sub["img_host"]
            }
        }
        if (imgHost) {
            if (showMessage) {
                UI.showMessage(`图片分流 ${option}:\n${imgHost}`)
            }
            this.overwriteImgUrl(imgHost)
            this.saveData('imgUrlCache', {
                ts: Date.now(),
                url: imgHost
            })
        }
    }

    // 拉取 /setting：无参拿全量（img_host + app_shunts + 版本号），带分流参数拿指定线路的 img_host
    async _fetchSetting(shuntId) {
        // /setting 会被中间层（CDN/运营商）缓存，追加 t=<unix秒> 防缓存，
        // 避免拿到旧的版本号与图片主机导致整个会话用错参数（对齐 JMComicX cacheBuster）
        const cacheKey = shuntId == null ? "__default__" : String(shuntId)
        const cached = this._settingCache.get(cacheKey)
        if (cached && (Date.now() - cached.ts) < 30 * 1000) {
            return cached.data
        }
        let url = `${this.baseUrl}/setting?t=${Math.floor(Date.now() / 1000)}`
        if (shuntId != null) url += `&app_img_shunt=${shuntId}&express=`
        let res = await this.get(url)
        let setting = JSON.parse(res)
        this._applyApiVersion(setting)
        // 无参 /setting 拿到的是全量配置（含 app_shunts），顺带刷新分流线路缓存供设置项动态渲染
        if (shuntId == null) this._shuntIdsCache = this._extractShuntIds(setting)
        this._settingCache.set(cacheKey, { ts: Date.now(), data: setting })
        return setting
    }

    // 从 setting 响应读取并更新 API 版本号（仅在服务端版本更新时覆盖本地）
    _applyApiVersion(setting) {
        const version = setting["jm3_version"] || setting["version"] || setting["api_version"]
        if (version && this._isNewerVersion(version, JM.jmVersion)) {
            JM.jmVersion = String(version).trim()
        }
    }

    _isNewerVersion(a, b) {
        const pa = String(a).trim().split('.').map((x) => parseInt(x) || 0)
        const pb = String(b).trim().split('.').map((x) => parseInt(x) || 0)
        const len = Math.max(pa.length, pb.length)
        for (let i = 0; i < len; i++) {
            const na = pa[i] || 0
            const nb = pb[i] || 0
            if (na !== nb) return na > nb
        }
        return false
    }

    /**
     * 从 /setting 的 app_shunts 列表提取分流 ID（去重），作为"选项 N → 线路编号"的映射
     * 接口字段名为 key（如 {"title":"图源1","key":1}），兼容 id/value 历史字段
     * @returns {number[]} 如 [1, 2, 3, 4]
     */
    _extractShuntIds(setting) {
        const shunts = Array.isArray(setting["app_shunts"]) ? setting["app_shunts"] : []
        const ids = []
        const seen = new Set()
        for (const s of shunts) {
            const id = s && (s["key"] ?? s["id"] ?? s["value"])
            if (id == null) continue
            if (seen.has(id)) continue
            seen.add(id)
            ids.push(id)
        }
        if (ids.length === 0) ids.push(1)
        return ids
    }

    async _getShuntIds(setting) {
        if (!setting) setting = await this._fetchSetting()
        const ids = this._extractShuntIds(setting)
        this._shuntIdsCache = ids
        return ids
    }

    // ---------- 节点 Ping ----------
    static apiTestTimeoutMs = 5000

    async testApiNode(domain) {
        let testPath = "/promote?page=1"
        let url = `https://${domain}${testPath}`
        let time = Math.floor(Date.now() / 1000)
        let startTime = Date.now()

        try {
            let res = await Promise.race([
                Network.get(url, this.getApiHeaders(time)),
                new Promise((_, reject) => {
                    setTimeout(() => reject(new Error('timeout')), JM.apiTestTimeoutMs)
                })
            ])
            if (res.status !== 200) {
                return { success: false, latency: 0 }
            }
            // 校验响应体：正常 JM API 返回 {"code":200,"data":"..."}，
            // 被抢注/停放的域名会返回 200 但内容是 HTML 广告页，需判为失败
            let json
            try {
                json = JSON.parse(res.body)
            } catch (e) {
                return { success: false, latency: 0 }
            }
            if (!json || json.code !== 200 || typeof json.data !== 'string') {
                return { success: false, latency: 0 }
            }
            let latency = Date.now() - startTime
            return { success: true, latency: latency }
        } catch (e) {
            return { success: false, latency: 0 }
        }
    }

    formatSpeed(speedMBps) {
        if (speedMBps >= 1) {
            return `${speedMBps.toFixed(2)} MB/s`
        }
        return `${(speedMBps * 1024).toFixed(1)} KB/s`
    }

    formatSize(bytes) {
        if (bytes >= 1024 * 1024) {
            return `${(bytes / 1024 / 1024).toFixed(2)} MB`
        }
        return `${(bytes / 1024).toFixed(1)} KB`
    }

    // 测速核心：并发 Ping 所有已知域名，返回按延迟升序的结果数组
    async _measureNodes() {
        const domains = this._getAllTestDomains()

        // 同步创建所有 Promise，确保请求同时发出
        const promises = []
        for (let i = 0; i < domains.length; i++) {
            promises.push(this.testApiNode(domains[i]))
        }
        const nodeResults = await Promise.all(promises)

        const results = []
        for (let i = 0; i < domains.length; i++) {
            results.push({
                index: i + 1,
                domain: domains[i],
                latency: nodeResults[i].latency,
                success: nodeResults[i].success
            })
        }

        results.sort((a, b) => {
            if (!a.success && !b.success) return 0
            if (!a.success) return 1
            if (!b.success) return -1
            return a.latency - b.latency
        })

        return results
    }

    async optimizeNodes() {
        UI.showMessage("正在测试节点延迟...")
        const results = await this._measureNodes()

        let message = "节点延迟测试结果:\n\n"
        for (let i = 0; i < results.length; i++) {
            let r = results[i]
            let status = r.success ? `${r.latency}ms` : "连接失败"
            let mark = i === 0 && r.success ? " 👈 最快" : ""
            message += `线路${r.index}: ${r.domain}\n延迟: ${status}${mark}\n\n`
        }

        if (!results[0].success) {
            message += "所有节点均连接失败，请检查网络后重试"
        }

        UI.showDialog(
            "节点延迟",
            message,
            [
                { text: "关闭", callback: () => { } },
                { text: "重新测试", callback: () => setTimeout(() => this.optimizeNodes(), 100) }
            ]
        )
    }

    // ---------- 图片分流测速 ----------
    // 测速核心：拉取分流映射 → 获取各 CDN → 并行测速 → 按速度降序返回结果数组
    async _measureImageSpeed() {
        const TEST_IMG_BASE = "/media/photos/209654/"
        const TEST_IMG_NAMES = ["00001.webp", "00002.webp", "00003.webp"]
        const IMG_TIMEOUT_MS = 5000

        // ===== 第一步：获取去重映射（选项 N → 实际线路编号） =====
        // 测速覆盖全部实际线路，与设置项动态选项数量保持一致
        const mapping = await this._getShuntIds()
        const optionIndices = mapping

        // ===== 第二步：并行获取每个选项对应的 CDN 域名 =====
        const fetchTasks = optionIndices.map(idx =>
            this._fetchCdnUrl(idx).catch(() => ({ index: idx, url: null }))
        )
        const cdnResults = await Promise.all(fetchTasks)

        // ===== 第三步：并行测速 =====
        const testTasks = cdnResults.map(r => {
            if (!r.url) return Promise.resolve({ speed: 0, size: 0, success: false })
            return this._testSingleDomain(r.url, TEST_IMG_BASE, TEST_IMG_NAMES, IMG_TIMEOUT_MS)
        })
        const testResults = await Promise.all(testTasks)

        // ===== 第四步：构建结果并排序 =====
        const sorted = optionIndices.map((shuntIdx, i) => ({
            option: i + 1,
            shunt: shuntIdx,
            url: cdnResults[i].url || "获取失败",
            speed: cdnResults[i].url ? testResults[i].speed : 0,
            size: cdnResults[i].url ? testResults[i].size : 0,
            success: cdnResults[i].url ? testResults[i].success : false
        }))

        // 按速度降序
        sorted.sort((a, b) => {
            if (!a.success && !b.success) return 0
            if (!a.success) return 1
            if (!b.success) return -1
            return b.speed - a.speed
        })

        return sorted
    }

    async testImageSpeed() {
        UI.showMessage("正在测速...")
        const sorted = await this._measureImageSpeed()

        let message = "图片分流测速结果:\n\n"
        for (let i = 0; i < sorted.length; i++) {
            const r = sorted[i]
            let status
            if (r.success) {
                status = `${this.formatSpeed(r.speed)}  (${this.formatSize(r.size)})`
            } else {
                status = "连接失败"
            }
            const mark = (i === 0 && r.success) ? " 👈 最快" : ""
            message += `选项${r.option} → 实际线路${r.shunt}\n${r.url}\n速度: ${status}${mark}\n\n`
        }

        if (sorted.every(r => !r.success)) {
            message += "所有节点均连接失败，请检查网络后重试"
        }

        UI.showDialog(
            "图片分流测速",
            message,
            [
                { text: "关闭", callback: () => { } },
                { text: "重新测速", callback: () => setTimeout(() => this.testImageSpeed(), 100) }
            ]
        )
    }

    /**
     * 获取指定线路的图片 CDN 域名
     * @param {number} index - 线路编号 (1-10)
     * @returns {Promise<{index: number, url: string|null}>}
     */
    async _fetchCdnUrl(index) {
        try {
            const setting = await this._fetchSetting(index)
            const url = setting["img_host"] || null
            return { index, url }
        } catch (e) {
            return { index, url: null }
        }
    }

    /**
     * 对单个 CDN 域名进行测速：并行下载多张小图，计算总大小与耗时
     * @param {string} cdnUrl - CDN 域名（如 "https://cdn-xxx.net"）
     * @param {string} imgBase - 图片路径前缀
     * @param {string[]} imgNames - 待下载的图片文件名列表
     * @param {number} timeoutMs - 单张图片超时毫秒数
     * @returns {Promise<{speed: number, size: number, success: boolean}>}
     */
    async _testSingleDomain(cdnUrl, imgBase, imgNames, timeoutMs) {
        const startTime = Date.now()
        let totalSize = 0
        let anySuccess = false

        // 并行下载所有图片
        const downloads = imgNames.map(imgName =>
            this._downloadImage(`${cdnUrl}${imgBase}${imgName}`, timeoutMs)
        )

        const results = await Promise.all(downloads)

        for (const data of results) {
            if (data !== null) {
                totalSize += data.byteLength
                anySuccess = true
            }
        }

        const host = this._imageHostKey(cdnUrl)
        if (!anySuccess || totalSize === 0) {
            this._markImageFailure(host)
            return { speed: 0, size: 0, success: false }
        }
        this._markImageSuccess(host)

        const elapsed = (Date.now() - startTime) / 1000
        const speedMBps = (totalSize / 1024 / 1024) / elapsed

        return { speed: speedMBps, size: totalSize, success: true }
    }

    /**
     * 下载单张图片，带超时控制
     * @param {string} url - 图片完整 URL
     * @param {number} timeoutMs - 超时毫秒数
     * @returns {Promise<ArrayBuffer|null>} - 成功返回 ArrayBuffer，失败返回 null
     */
    async _downloadImage(url, timeoutMs) {
        try {
            const fetchPromise = fetch(url, { headers: this.getImgHeaders() })
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('timeout')), timeoutMs)
            )
            const res = await Promise.race([fetchPromise, timeoutPromise])
            if (res.status !== 200) return null
            const data = await res.arrayBuffer()
            return data
        } catch (e) {
            return null
        }
    }
    // ---------- 数据转换 ----------
    parseComic(comic) {
        let id = this._normalizeComicId(comic.id)
        if (id == null) id = comic.id.toString()
        let author = comic.author ?? ""
        let title = comic.name ?? ""
        let description = comic.description ?? ""
        let cover = this.getCoverUrl(id)
        let tags = []
        if (comic?.category?.title) {
            tags.push(comic.category.title)
        }
        if (comic?.category_sub?.title) {
            tags.push(comic.category_sub.title)
        }
        return new Comic({
            id: id,
            title: title,
            subtitle: author,
            cover: cover,
            tags: tags,
            description: description
        })
    }

    convertData(input, secret) {
        let key = Convert.encodeUtf8(Convert.hexEncode(Convert.md5(Convert.encodeUtf8(secret))))
        let data = Convert.decodeBase64(input)
        let decrypted = Convert.decryptAesEcb(data, key)
        let res = Convert.decodeUtf8(decrypted)

        let start = res.indexOf('{')
        let arrayStart = res.indexOf('[')
        if (arrayStart !== -1 && (start === -1 || arrayStart < start)) start = arrayStart

        let end = res.lastIndexOf('}')
        let arrayEnd = res.lastIndexOf(']')
        if (arrayEnd !== -1 && (end === -1 || arrayEnd > end)) end = arrayEnd

        if (start === -1 || end === -1 || start >= end) {
            throw new Error("解密失败：服务器返回了非预期的数据格式")
        }
        return res.substring(start, end + 1)
    }

    // 生成不带调用堆栈的错误，避免日志里出现 at loadInfo / at get 等路径
    _cleanError(message) {
        let e = new Error(message)
        e.stack = message
        return e
    }

    // 构造候选 URL 列表：将 url 中的 host 替换为各备选域名（用户设置线路优先）
    _rebuildUrlCandidates(url) {
        try {
            const m = url.match(/^(https:\/\/[^/]+)(\/.*)?$/)
            if (!m) return [url]
            const path = m[2] || ""
            const hosts = this._resolveBaseUrls().map((d) => `https://${d}`)
            const seen = new Set()
            const list = []
            for (let h of hosts) {
                if (!seen.has(h)) {
                    seen.add(h)
                    list.push(h + path)
                }
            }
            if (!list.includes(url)) list.unshift(url)
            return list
        } catch (e) {
            return [url]
        }
    }

    // 给请求加超时保护，避免 5xx 连接超时（如 522）拖垮整个兜底流程
    _withTimeout(promise, ms) {
        return Promise.race([
            promise,
            new Promise((_, reject) => setTimeout(() => reject(new Error('请求超时')), ms))
        ])
    }

    // ---------- 核心请求方法 ----------
    async get(url, _isRetry = false, _invalidMsg = '无效数据') {
        let kJmSecret = "185Hcomic3PAPP7R"
        let lastError = null
        const urls = this._rebuildUrlCandidates(url)
        for (let candidate of urls) {
            let host = this._apiHostKey(candidate)
            let time = Math.floor(Date.now() / 1000)
            try {
                let res = await this._withTimeout(
                    Network.get(candidate, this.getApiHeaders(time, this._getTokenSecret(candidate))),
                    10000
                )
                if (res.status !== 200) {
                    if (res.status === 401) {
                        let errorMsg
                        try {
                            let json = JSON.parse(res.body)
                            errorMsg = json.errorMsg
                        } catch (e) {
                            errorMsg = null
                        }
                        if (errorMsg === "請先登入會員") {
                            if (_isRetry) {
                                throw new Error("登录已过期，请重新登录")
                            }
                            if (!this._reloginLock) {
                                this._reloginLock = true
                                throw new Error("Login expired")
                            }
                            for (let i = 0; i < 60; i++) {
                                if (!this._reloginLock) break
                                await new Promise(r => setTimeout(r, 200))
                            }
                            this._reloginLock = false
                            return await this.get(url, true, _invalidMsg)
                        }
                        throw new Error(errorMsg ?? `HTTP ${res.status}`)
                    }
                    if (res.status >= 500) {
                        this._markApiFailure(host)
                        lastError = new Error(`服务器临时不可用 (${res.status})，请稍后重试`)
                        continue
                    }
                    throw new Error(`HTTP ${res.status}`)
                }
                this._reloginLock = false
                let json
                try {
                    json = JSON.parse(res.body)
                } catch (e) {
                    throw this._cleanError(`解析服务器响应失败: HTTP ${res.status}`)
                }
                let data = json.data
                if (typeof data !== 'string') {
                    throw this._cleanError(_invalidMsg)
                }
                this._markApiSuccess(host)
                return this.convertData(data, `${time}${kJmSecret}`)
            } catch (e) {
                if (e.message === "Login expired" || e.message === "登录已过期，请重新登录") throw e
                lastError = e
                if (String(e.message).startsWith('HTTP 4')) throw e
                this._markApiFailure(host)
                // 网络错误或 5xx → 尝试下一个域名
            }
        }
        throw lastError ?? new Error("所有域名均请求失败")
    }

    async post(url, body, _isRetry = false, _allowNonString = false) {
        let kJmSecret = "185Hcomic3PAPP7R"
        let lastError = null
        const urls = this._rebuildUrlCandidates(url)
        for (let candidate of urls) {
            let host = this._apiHostKey(candidate)
            let time = Math.floor(Date.now() / 1000)
            try {
                let res = await this._withTimeout(
                    Network.post(candidate, {
                        ...this.getApiHeaders(time, this._getTokenSecret(candidate)),
                        "Content-Type": "application/x-www-form-urlencoded"
                    }, body),
                    10000
                )
                if (res.status !== 200) {
                    if (res.status === 401) {
                        let errorMsg
                        try {
                            let json = JSON.parse(res.body)
                            errorMsg = json.errorMsg
                        } catch (e) {
                            errorMsg = null
                        }
                        if (errorMsg === "請先登入會員") {
                            if (_isRetry) {
                                throw new Error("登录已过期，请重新登录")
                            }
                            if (!this._reloginLock) {
                                this._reloginLock = true
                                throw new Error("Login expired")
                            }
                            for (let i = 0; i < 60; i++) {
                                if (!this._reloginLock) break
                                await new Promise(r => setTimeout(r, 200))
                            }
                            this._reloginLock = false
                            return await this.post(url, body, true)
                        }
                        throw new Error(errorMsg ?? `HTTP ${res.status}`)
                    }
                    if (res.status >= 500) {
                        this._markApiFailure(host)
                        lastError = new Error(`服务器临时不可用 (${res.status})，请稍后重试`)
                        continue
                    }
                    throw new Error(`HTTP ${res.status}`)
                }
                this._reloginLock = false
                let json = JSON.parse(res.body)
                let data = json.data
                if (typeof data !== 'string') {
                    if (_allowNonString) {
                        this._markApiSuccess(host)
                        return JSON.stringify(data)
                    }
                    throw new Error('无效数据')
                }
                this._markApiSuccess(host)
                return this.convertData(data, `${time}${kJmSecret}`)
            } catch (e) {
                if (e.message === "Login expired" || e.message === "登录已过期，请重新登录") throw e
                lastError = e
                if (String(e.message).startsWith('HTTP 4')) throw e
                this._markApiFailure(host)
                // 网络错误或 5xx → 尝试下一个域名
            }
        }
        throw lastError ?? new Error("所有域名均请求失败")
    }

    // ---------- 签到 ----------
    _todayString() {
        const now = new Date()
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    }

    /**
     * 拉取服务端签到信息（/daily），以 record 为唯一可信源。
     * record 为嵌套数组（按周分组），每条 {date, signed, bonus}：
     * signed 为 true 表示已签到、false 表示未签到、null 表示今天或未来日期。
     * 不能以“最后一个 signed 不为 null 的日期”当作今天：当昨天已签到而今天尚未
     * 签到时，会误判为“今天已签到”从而漏签。这里改用本地日期匹配 record 中
     * 同“日”的记录，判断今天是否已签到。
     */
    async _fetchSignInfo() {
        const uid = this.loadData("uid")
        if (!uid) {
            throw new Error(this.translate("Login expired"))
        }
        const res = await this.get(`${this.baseUrl}/daily?user_id=${uid}`)
        let json
        try {
            json = JSON.parse(res)
        } catch (e) {
            throw new Error(this.translate("Unable to get check-in ID"))
        }
        if (!json || typeof json !== 'object' || !('daily_id' in json)) {
            throw new Error(this.translate("Unable to get check-in ID"))
        }
        const record = Array.isArray(json.record) ? json.record : []
        const signedDays = []
        // 本地“日”（1-31），用于匹配 record 中的 date 字段
        const todayDay = Number(this._todayString().slice(8, 10))
        let todaySigned = null
        for (const week of record) {
            if (!Array.isArray(week)) continue
            for (const day of week) {
                if (!day || typeof day !== 'object') continue
                const dateNum = Number(day.date)
                if (!Number.isFinite(dateNum)) continue
                if (day.signed === true) signedDays.push(String(day.date))
                if (dateNum === todayDay) todaySigned = day.signed === true
            }
        }
        return {
            dailyId: json.daily_id,
            checkedToday: todaySigned === true,
            signedDays,
        }
    }

    /**
     * 签到核心逻辑：返回 {message, checkedToday}，失败抛错，不直接弹 UI。
     * 供自动签到任务、回调按钮与原生工具页复用。
     */
    async _performCheckIn() {
        const uid = this.loadData("uid")
        if (!uid) {
            throw new Error(this.translate("Login expired"))
        }
        // /daily_chk 对未登录（cookie 过期）用户静默返回空数组而不抛 401，
        // 因此签到前先探测登录态，过期时提前抛出 Login expired 触发重登，
        // 避免发出注定失败的签到请求。
        if (!(await this._verifyLogin())) {
            throw new Error("Login expired")
        }
        const before = await this._fetchSignInfo()
        if (before.checkedToday) {
            return { message: this.translate("Checked in today"), checkedToday: true }
        }
        // 新版 /daily_chk 固定返回 {"code":200,"data":[]}，无法据此判断成败，
        // 因此签到后重新拉取 /daily，以 record 中“今天”是否变为已签到为准。
        await this.post(`${this.baseUrl}/daily_chk`, `user_id=${uid}&daily_id=${before.dailyId}`, false, true)
        // 等待服务端落库后再校验，同时避免连续高频请求压垮 JS 桥接
        await new Promise(r => setTimeout(r, 500))
        const after = await this._fetchSignInfo()
        if (after.checkedToday) {
            return { message: this.translate("Check-in successful"), checkedToday: true }
        }
        throw new Error(this.translate("Check-in failed"))
    }

    async dailyCheckIn(isTask = false) {
        if (this.dailyCheckInInProgress) return
        this.dailyCheckInInProgress = true
        try {
            let message
            try {
                ({ message } = await this._performCheckIn())
            } catch (e) {
                // 登录失效时用保存的账号重登后重试一次，避免自动签到因登录过期而永久漏签
                if (this._isLoginExpiredError(e) && await this._reloginFromSavedAccount()) {
                    ({ message } = await this._performCheckIn())
                } else {
                    throw e
                }
            }
            if (!isTask) UI.showMessage(message)
        } catch (e) {
            if (!isTask) {
                UI.showMessage(this.translate("Check-in failed") + ": " + (e.message || ""))
            } else {
                console.log("自动签到失败:", e.message || e)
            }
        } finally {
            this.dailyCheckInInProgress = false
        }
    }

    // ---------- 原生工具页 ----------
    /**
     * 签到与账号工具页 load：返回结构化展示数据
     */
    async checkInToolData() {
        const uid = this.loadData("uid")
        const today = this._todayString()
        const prefix = today.slice(0, 7)
        let checkedToday = false
        let profile = null
        const days = []
        if (uid) {
            try {
                const info = await this._fetchSignInfo()
                checkedToday = info.checkedToday
                for (const d of info.signedDays) {
                    days.push({ date: `${prefix}-${String(d).padStart(2, '0')}`, status: "checkedIn" })
                }
            } catch (e) {
                // 拉取失败时保持未签到展示，不阻塞工具页
            }
            // JM 移动端没有独立的用户资料接口，头像/称号/等级/经验/积分只在登录时返回，
            // 因此直接读取登录时缓存的 userProfile，不再请求 /useredit（该接口仅返回编辑表单字段）。
            profile = this.loadData("userProfile") || null
        }
        const username = profile && profile.username != null ? String(profile.username) : ""
        const photo = profile && profile.photo != null ? String(profile.photo) : ""
        // 移动端返回 level_name 作为称号，部分场景可能返回 title，兼容两种字段名
        const levelName = profile ? (profile.level_name != null ? String(profile.level_name) : (profile.title != null ? String(profile.title) : "")) : ""
        const level = profile && profile.level != null ? String(profile.level) : ""
        const exp = profile && profile.exp != null ? String(profile.exp) : ""
        const nextLevelExp = profile && profile.nextLevelExp != null ? String(profile.nextLevelExp) : ""
        const expPercent = profile && profile.expPercent != null ? String(Math.round(Number(profile.expPercent))) : ""
        const coin = profile && profile.coin != null ? String(profile.coin) : ""
        const fields = [
            { label: this.translate("User ID"), value: uid ? String(uid) : this.translate("None") },
        ]
        if (level) fields.push({ label: this.translate("Level"), value: `LV ${level}` })
        if (exp) {
            let expValue = exp
            if (nextLevelExp) {
                expValue = `${exp} → ${nextLevelExp}`
                if (expPercent) expValue += ` (${expPercent}%)`
            }
            fields.push({ label: this.translate("Experience"), value: expValue })
        }
        if (coin) fields.push({ label: "JCoin", value: coin })
        // 称号追加到昵称后面，不再作为独立字段展示
        const displayName = [username, levelName].filter(Boolean).join(" · ")
        return {
            profile: {
                name: displayName || (uid ? String(uid) : this.translate("Not logged in")),
                ...(photo ? { avatar: this.getAvatarUrl(photo) } : {}),
            },
            fields,
            calendar: {
                today,
                days,
            },
            actions: [{
                id: "checkIn",
                label: this.translate(checkedToday ? "Checked in today" : "Check in"),
                enabled: !!uid && !checkedToday,
            }],
        }
    }

    /**
     * 签到与账号工具页 onAction
     */
    async checkInToolAction(id) {
        if (id !== "checkIn") throw new Error(this.translate("Unknown action"))
        // 与自动签到任务共用同一把锁，避免并发触发重复签到请求
        if (this.dailyCheckInInProgress) {
            return { message: this.translate("Checked in today") }
        }
        this.dailyCheckInInProgress = true
        try {
            const { message } = await this._performCheckIn()
            return { message }
        } finally {
            this.dailyCheckInInProgress = false
        }
    }

    /**
     * 线路测速工具页 load：初始为空列表 + 两个测速按钮
     */
    speedToolData() {
        return {
            list: {
                title: this.translate("Speed test results"),
                items: [],
            },
            actions: this._speedActions(),
        }
    }

    /**
     * 线路测速工具页按钮列表
     */
    _speedActions() {
        return [
            { id: "nodeSpeed", label: this.translate("Node latency test") },
            { id: "imageSpeed", label: this.translate("Image Speed Test") },
        ]
    }

    /**
     * 线路测速工具页 onAction
     */
    async speedToolAction(id) {
        if (id === "nodeSpeed") {
            const data = await this._nodeSpeedListData()
            return { message: this.translate("Measurement finished"), data }
        }
        if (id === "imageSpeed") {
            const data = await this._imageSpeedListData()
            return { message: this.translate("Measurement finished"), data }
        }
        throw new Error(this.translate("Unknown action"))
    }

    async _nodeSpeedListData() {
        const results = await this._measureNodes()
        return {
            list: {
                title: this.translate("Node latency results"),
                items: results.map(r => ({
                    label: `${this.translate("Route")}${r.index}  ${r.domain}`,
                    value: r.success ? `${r.latency}ms` : this.translate("Connection failed"),
                })),
            },
            actions: this._speedActions(),
        }
    }

    async _imageSpeedListData() {
        const sorted = await this._measureImageSpeed()
        return {
            list: {
                title: this.translate("Image speed results"),
                items: sorted.map(r => ({
                    label: `${this.translate("Option")}${r.option} → ${this.translate("Route")}${r.shunt}  ${r.url}`,
                    value: r.success ? this.formatSpeed(r.speed) : this.translate("Connection failed"),
                })),
            },
            actions: this._speedActions(),
        }
    }

    // ---------- 账号管理 ----------
    account = {
        login: async (account, pwd) => {
            let time = Math.floor(Date.now() / 1000);
            let res = await this.post(
                `${this.baseUrl}/login`,
                `username=${encodeURIComponent(account)}&password=${encodeURIComponent(pwd)}`
            );
            let json = JSON.parse(res);
            if (json.uid) {
                this.saveData("uid", json.uid);
                // 缓存用户资料字段，作为工具页实时拉取失败时的兜底（不缓存 s/jwttoken 等敏感字段）
                this.saveData("userProfile", {
                    username: json.username ?? null,
                    photo: json.photo ?? null,
                    level_name: json.level_name ?? null,
                    title: json.title ?? null,
                    level: json.level ?? null,
                    exp: json.exp ?? null,
                    nextLevelExp: json.nextLevelExp ?? null,
                    expPercent: json.expPercent ?? null,
                    coin: json.coin ?? null,
                });
                return "ok";
            }
            throw new Error("登录失败，未返回 uid");
        },

        logout: () => {
            for (let domain of this._getAllTestDomains()) {
                Network.deleteCookies(`https://${domain}`)
            }
            this.saveData("uid", null);
            this.saveData("userProfile", null);
        },

        registerWebsite: null
    }

    // ---------- 探索 ----------
    explore = [
        {
            title: "禁漫天堂",
            type: "multiPartPage",

            load: async (page) => {
                let res = await this.get(`${this.baseUrl}/promote?page=0`)
                let result = []

                for (let e of JSON.parse(res)) {
                    let title = e["title"]
                    let type = e.type
                    let id = e.id.toString()
                    if (type === 'category_id') {
                        id = e.slug
                    }
                    if (['library', 'novels'].includes(type)) {
                        continue
                    }
                    let comics = e.content.map((e) => this.parseComic(e))
                    let viewMore
                    if (type === 'category_id') {
                        viewMore = { page: "category", attributes: { category: title, param: id } }
                    } else {
                        viewMore = { page: "search", attributes: { text: title } }
                    }
                    result.push({
                        title: e.title,
                        comics: comics,
                        viewMore: viewMore
                    })
                }

                return result
            },
        }
    ]

    // ---------- 分类 ----------
    category = {
        title: "禁漫天堂",
        parts: [
            {
                name: "每周必看",
                type: "fixed",
                categories: ["每周必看"],
                itemType: "category",
            },
            {
                name: "成人A漫",
                type: "fixed",
                categories: ["最新A漫", "同人", "單本", "短篇", "其他類", "韓漫", "美漫", "Cosplay", "3D", "禁漫漢化組"],
                itemType: "category",
                categoryParams: [
                    "0",
                    "doujin",
                    "single",
                    "short",
                    "another",
                    "hanman",
                    "meiman",
                    "another_cosplay",
                    "3D",
                    "禁漫漢化組"
                ],
            },
            {
                name: "主題A漫",
                type: "fixed",
                categories: [
                    '無修正', '劇情向', '青年漫', '校服', '純愛', '人妻', '教師', '百合',
                    'Yaoi', '性轉', 'NTR', '女裝', '癡女', '全彩', '女性向', '完結', '禁漫漢化組'
                ],
                itemType: "search",
            },
            {
                name: "角色扮演",
                type: "fixed",
                categories: [
                    '御姐', '熟女', '巨乳', '貧乳', '女性支配', '教師', '女僕', '護士',
                    '泳裝', '眼鏡', '连裤袜', '其他制服', '兔女郎'
                ],
                itemType: "search",
            },
            {
                name: "特殊PLAY",
                type: "fixed",
                categories: [
                    '群交', '足交', '束縛', '肛交', '阿黑顏', '藥物', '扶他', '調教',
                    '野外露出', '催眠', '自慰', '觸手', '獸交', '亞人', '怪物女孩', '皮物', 'ryona', '騎大車'
                ],
                itemType: "search",
            },
            {
                name: "其他标签",
                type: "fixed",
                categories: ['CG', '重口', '獵奇', '非H', '血腥暴力', '站長推薦'],
                itemType: "search",
            },
        ],
        enableRankingPage: true,
    }

    categoryComics = {
        load: async (category, param, options, page) => {
            if (category !== "每週必看") {
                param ??= category
                param = encodeURIComponent(param)
                let sortOption = options[0] ?? "mr"
                let res = await this.get(`${this.baseUrl}/categories/filter?o=${sortOption}&c=${param}&page=${page}`)
                let data = JSON.parse(res)
                let total = data.total
                let maxPage = Math.ceil(total / 80)
                let comics = data.content.map((e) => this.parseComic(e))
                return {
                    comics: comics,
                    maxPage: maxPage
                }
            } else {
                let weekId = options[0] ?? ""
                let weekType = options[1] ?? "manga"
                let res = await this.get(`${this.baseUrl}/week/filter?id=${weekId}&type=${weekType}&page=0`)
                let data = JSON.parse(res)
                let comics = data.list.map((e) => this.parseComic(e))
                return {
                    comics: comics,
                    maxPage: 1
                }
            }
        },
        optionLoader: async (category, param) => {
            if (category !== "每週必看") {
                return [
                    {
                        label: "排序",
                        options: [
                            "mr-最新",
                            "mv-總排行",
                            "mv_m-月排行",
                            "mv_w-周排行",
                            "mv_t-日排行",
                            "mp-最多圖片",
                            "tf-最多喜欢",
                        ],
                    }
                ]
            } else {
                let res = await this.get(`${this.baseUrl}/week`)
                let data = JSON.parse(res)
                let options = []
                for (let e of data["categories"]) {
                    options.push(`${e["id"]}-${e["time"]}`)
                }
                return [
                    {
                        label: "時間",
                        options: options,
                    },
                    {
                        label: "類型",
                        options: [
                            "manga-日漫",
                            "hanman-韓漫",
                            "another-其他",
                        ]
                    }
                ]
            }
        },
        ranking: {
            options: [
                "mv-總排行",
                "mv_m-月排行",
                "mv_w-周排行",
                "mv_t-日排行",
            ],
            load: async (option, page) => {
                return this.categoryComics.load("总排行", "0", [option], page)
            }
        }
    }

    // ---------- 搜索 ----------
    search = {
        load: async (keyword, options, page) => {
            keyword = keyword.trim()
            keyword = encodeURIComponent(keyword)
            keyword = keyword.replace(/%20/g, '+')
            let sortOption = options[0] ?? "mr"
            let url = `${this.baseUrl}/search?search_query=${keyword}&o=${sortOption}`
            if (page > 1) {
                url += `&page=${page}`
            }
            let res = await this.get(url)
            let data = JSON.parse(res)
            let total = data.total
            let maxPage = Math.ceil(total / 80)
            let comics = data.content.map((e) => this.parseComic(e))
            return {
                comics: comics,
                maxPage: maxPage
            }
        },

        optionList: [
            {
                type: "select",
                options: [
                    "mr-最新",
                    "mv-總排行",
                    "mv_m-月排行",
                    "mv_w-周排行",
                    "mv_t-日排行",
                    "mp-最多圖片",
                    "tf-最多喜欢",
                ],
                label: "排序",
            }
        ],
    }

    // ---------- 网络收藏 ----------
    favorites = {
        multiFolder: true,
        singleFolderForSingleComic: true,

        addOrDelFavorite: async (comicId, folderId, isAdding) => {
            const cid = this._normalizeComicId(comicId)
            if (cid == null || !/^\d{5,}$/.test(cid)) {
                console.log(`忽略无效漫画ID: ${comicId}`)
                return
            }
            if (isAdding) {
                await this.post(`${this.baseUrl}/favorite`, `aid=${cid}`)
                await this.post(`${this.baseUrl}/favorite_folder`, `type=move&folder_id=${folderId}&aid=${cid}`)
            } else {
                await this.post(`${this.baseUrl}/favorite`, `aid=${cid}`)
            }
        },

        loadFolders: async (comicId) => {
            const FOLDER_CACHE_TTL = 5 * 60 * 1000
            let cachedFolders = null
            let cachedFavoriteMap = {}

            if (this._folderCache && this._folderCache.ts && (Date.now() - this._folderCache.ts) < FOLDER_CACHE_TTL) {
                cachedFolders = this._folderCache.folders
                cachedFavoriteMap = this._folderCache.favoriteMap || {}
            }

            let folders = cachedFolders
            let favoriteMap = cachedFavoriteMap

            let fetchPromise = null
            if (!folders) {
                fetchPromise = (async () => {
                    try {
                        let res = await this.get(`${this.baseUrl}/favorite`)
                        let json = JSON.parse(res)
                        let f = { "0": this.translate("All") }
                        for (let e of json.folder_list) {
                            f[e.FID.toString()] = e.name
                        }
                        return { folders: f, folderList: json.folder_list }
                    } catch (e) {
                        if (e && e.message === "Login expired") {
                            throw e
                        }
                        console.log("加载收藏夹失败:", e)
                        return null
                    }
                })()
            }

            let favorited = []
            if (comicId && folders) {
                if (cachedFavoriteMap[comicId] !== undefined) {
                    favorited = cachedFavoriteMap[comicId]
                }
            }

            if (fetchPromise) {
                let result = await fetchPromise
                if (result) {
                    folders = result.folders
                    this._folderCache = {
                        ts: Date.now(),
                        folders: folders,
                        favoriteMap: cachedFavoriteMap
                    }
                    if (comicId) {
                        let folderIds = ["0"]
                        for (let e of result.folderList) {
                            folderIds.push(e.FID.toString())
                        }
                        try {
                            favorited = await this._findComicFavoriteFolders(comicId, folderIds)
                        } catch (e) {
                            console.log("查询漫画收藏状态失败:", e)
                            favorited = []
                        }
                        this._folderCache.favoriteMap[comicId] = favorited
                    }
                } else if (!folders) {
                    folders = { "0": this.translate("All") }
                    favorited = []
                }
            }

            return {
                folders: folders || { "0": this.translate("All") },
                favorited: favorited
            }
        },

        addFolder: async (name) => {
            await this.post(`${this.baseUrl}/favorite_folder`, `type=add&folder_name=${encodeURIComponent(name)}`)
        },

        deleteFolder: async (folderId) => {
            await this.post(`${this.baseUrl}/favorite_folder`, `type=del&folder_id=${folderId}`)
        },

        loadComics: async (page, folder) => {
            let order = this.loadSetting('favoriteOrder')
            let res = await this.get(`${this.baseUrl}/favorite?folder_id=${folder}&page=${page}&o=${order}`)
            let json = JSON.parse(res)
            let total = Number(json.total ?? json.count ?? 0) || 0
            let perPage = 20
            let maxPage = Math.max(1, Math.ceil(total / perPage))
            let comics = json.list.map((e) => this.parseComic(e))
            return {
                comics: comics,
                maxPage: maxPage
            }
        },
    }

    // 在给定收藏夹列表里查找某漫画命中的收藏夹，用于回填 favorited
    async _findComicFavoriteFolders(comicId, folderIds) {
        if (!comicId) return []
        let target = this._normalizeComicId(comicId)
        if (!/^\d{5,}$/.test(target)) return []
        let found = []
        // 并行检查各文件夹，任一命中即记录
        let results = await Promise.all(folderIds.map(async (folderId) => {
            try {
                let order = this.loadSetting('favoriteOrder')
                let page = 1
                while (true) {
                    let res = await this.get(`${this.baseUrl}/favorite?folder_id=${folderId}&page=${page}&o=${order}`)
                    let json = JSON.parse(res)
                    if (json.list && json.list.some((e) => String(e.id) === target)) {
                        return folderId
                    }
                    let maxPage = Math.ceil((json.total || 0) / 20)
                    if (page >= maxPage || !json.list || json.list.length === 0) {
                        return null
                    }
                    page++
                }
            } catch (e) {
                console.log(`查询收藏夹 ${folderId} 失败:`, e)
                return null
            }
        }))
        for (let r of results) {
            if (r != null && !found.includes(r)) {
                found.push(r)
            }
        }
        return found
    }

    // ---------- 漫画详情 ----------
    comic = {
        loadInfo: async (id) => {
            this._userActive = true;
            id = this._normalizeComicId(id)
            let res
            try {
                res = await this.get(`${this.baseUrl}/album?id=${id}`)
            } catch (e) {
                if (e.message === '无效数据') {
                    throw this._cleanError("不存在的漫画码")
                }
                if (e.message === '解密失败：服务器返回了非预期的数据格式') {
                    throw this._cleanError("获取漫画详情失败，该漫画可能被服务器限制或下架")
                }
                throw e
            }
            let data
            try {
                data = JSON.parse(res)
            } catch (e) {
                console.log(`[JM] 漫画 ${id} 详情解析失败，原始文本:`, String(res).substring(0, 100))
                throw this._cleanError("获取漫画详情失败，该漫画可能被服务器限制或下架")
            }
            let author = data.author ?? []
            let works = data.works ?? []
            let actors = data.actors ?? []
            let series = (data.series ?? []).sort((a, b) => a.sort - b.sort)
            let chapters = {}
            for (let e of series) {
                let title = e.name ?? ''
                title = title.trim()
                if (title.length === 0) {
                    title = `第${e["sort"]}话`
                }
                chapters[`ep_${e.id}`] = title
            }
            if (Object.keys(chapters).length === 0) {
                chapters[`ep_${id}`] = '第1话'
            }
            let tags = data.tags ?? []
            let related = (data["related_list"] ?? []).map((e) => new Comic({
                id: e.id.toString(),
                title: e.name ?? "",
                subtitle: e.author ?? "",
                cover: this.getCoverUrl(e.id),
                description: e.description ?? ""
            }))
            let updateDate = "";
            if (data["addtime"]) {
                let date = new Date(data["addtime"] * 1000)
                let yyyy = date.getFullYear();
                let mm = String(date.getMonth() + 1).padStart(2, '0');
                let dd = String(date.getDate()).padStart(2, '0');
                updateDate = `${yyyy}-${mm}-${dd}`;
            }

            return new ComicDetails({
                id: id,
                title: data.name ?? "",
                cover: this.getCoverUrl(id),
                description: data.description ?? "",
                likesCount: data.likes != null ? Number(data.likes) : 0,
                chapters: chapters,
                tags: {
                    "Author": author,
                    "Tag": tags,
                    "Work": works,
                    "Actor": actors,
                    "View": data.total_views ? [data.total_views] : [],
                },
                recommend: related,
                isFavorite: data.is_favorite ?? false,
                isLiked: data.liked ?? false,
                updateTime: updateDate,
            })
        },
        loadEp: async (comicId, epId) => {
            let realEpId = epId ? (epId.startsWith('ep_') ? epId.slice(3) : epId) : comicId;
            let res = await this.get(`${this.baseUrl}/chapter?id=${realEpId}`);
            let data = JSON.parse(res)
            let images = (data.images ?? []).map((e) => this.getImageUrl(realEpId, e))
            return {
                images: images
            }
        },
        onImageLoad: (url, comicId, epId) => {
            epId = epId.startsWith('ep_') ? epId.slice(3) : epId;
            const scrambleId = 220980;
            let pictureName = "";
            for (let i = url.length - 1; i >= 0; i--) {
                if (url[i] === "/") {
                    pictureName = url.substring(i + 1, url.length - 5);
                    break;
                }
            }
            epId = Number(epId);
            let num = 0;
            if (epId < scrambleId) {
                num = 0;
            } else if (epId < 268850) {
                num = 10;
            } else if (epId > 421925) {
                let str = epId.toString() + pictureName;
                let bytes = Convert.encodeUtf8(str);
                let hash = Convert.md5(bytes);
                let hashStr = Convert.hexEncode(hash);
                let charCode = hashStr.charCodeAt(hashStr.length - 1);
                let remainder = charCode % 8;
                num = remainder * 2 + 2;
            } else {
                let str = epId.toString() + pictureName;
                let bytes = Convert.encodeUtf8(str);
                let hash = Convert.md5(bytes);
                let hashStr = Convert.hexEncode(hash);
                let charCode = hashStr.charCodeAt(hashStr.length - 1);
                let remainder = charCode % 10;
                num = remainder * 2 + 2;
            }
            if (num <= 1) {
                return {
                    headers: this.getImgHeaders(),
                    onLoadFailed: this.comic._makeImageRetry(url),
                };
            }
            return {
                headers: this.getImgHeaders(),
                modifyImage: url.endsWith(".gif")
                    ? null
                    : `
                    let modifyImage = (image) => {
                        const num = ${num}
                        let blockSize = Math.floor(image.height / num)
                        let remainder = image.height % num
                        let blocks = []
                        for(let i = 0; i < num; i++) {
                            let start = i * blockSize
                            let end = start + blockSize + (i !== num - 1 ? 0 : remainder)
                            blocks.push({
                                start: start,
                                end: end
                            })
                        }
                        let res = Image.empty(image.width, image.height)
                        let y = 0
                        for(let i = blocks.length - 1; i >= 0; i--) {
                            let block = blocks[i]
                            let currentHeight = block.end - block.start
                            res.fillImageRangeAt(0, y, image, 0, block.start, image.width, currentHeight)
                            y += currentHeight
                        }
                        return res
                    }
                `,
                onLoadFailed: this.comic._makeImageRetry(url),
            };
        },
        _makeImageRetry: (url) => {
            let tried = 0;
            return () => {
                // 当前 host 加载失败，记录健康度并退避
                const currentHost = this._imageHostKey(url);
                this._markImageFailure(currentHost);

                // 候选兜底域名按健康度排序：退避中的排末尾，其余按得分降序
                const fallbacks = JM.fallbackImageUrls
                    .filter((u) => this._imageHostKey(u) !== currentHost)
                    .sort((a, b) => {
                        const ha = this._imageHostKey(a);
                        const hb = this._imageHostKey(b);
                        const ab = this._isImageBackedOff(ha) ? 1 : 0;
                        const bb = this._isImageBackedOff(hb) ? 1 : 0;
                        if (ab !== bb) return ab - bb;
                        return this._imageHealthScore(hb) - this._imageHealthScore(ha);
                    });
                if (tried >= fallbacks.length) return null;
                const newUrl = url.replace(/https:\/\/[^/]+/, fallbacks[tried]);
                tried++;
                return { url: newUrl, headers: this.getImgHeaders() };
            };
        },
        onThumbnailLoad: (url) => {
            return {
                headers: this.getImgHeaders()
            }
        },
        likeComic: async (id, isLike) => {
            let res = await this.post(`${this.baseUrl}/like`, `id=${id}`)
            let json = JSON.parse(res)
            if (json.code !== 200 || json.status === 'error') {
                throw new Error(json.msg ?? '点赞/取消点赞失败')
            }
            return "ok"
        },
        loadComments: async (comicId, subId, page, replyTo) => {
            comicId = this._normalizeComicId(comicId)
            // 二级评论：移动端 /forum 不支持按 comment_id 分页拉取回复，
            // 回复数据内嵌在主评论的 replys 字段里，首次加载时已缓存，这里直接返回。
            if (replyTo) {
                const replies = this._replyCache[replyTo] ?? []
                return {
                    comments: replies.map((e) => this._buildComment(e)),
                    maxPage: 1,
                }
            }
            let url = `${this.baseUrl}/forum?mode=manhua&aid=${comicId}&page=${page}`
            let res = await this.get(url)
            let json = JSON.parse(res)
            const pageSize = 10
            for (const e of json.list ?? []) {
                const cid = e.CID?.toString()
                if (cid && Array.isArray(e.replys) && e.replys.length) {
                    this._replyCache[cid] = e.replys
                }
            }
            return {
                comments: (json.list ?? []).map((e) => {
                    const replys = Array.isArray(e.replys) ? e.replys : []
                    return this._buildComment(e, replys.length)
                }),
                maxPage: Math.floor(json.total / pageSize) + 1
            }
        },
        sendComment: async (comicId, subId, content, replyTo) => {
            comicId = this._normalizeComicId(comicId)
            let params = `video_id=${comicId}&comment=${encodeURIComponent(content)}&status=true`
            if (replyTo) {
                params += `&comment_id=${replyTo}&is_reply=1&forum_subject=1`
            }
            let res = await this.post(`${this.baseUrl}/comment`, params)
            let json = JSON.parse(res)
            if (json.status === "fail") {
                throw new Error(json.msg ?? '评论失败')
            }
            return "ok"
        },
        loadChapterComments: async (comicId, epId, page, replyTo) => {
            epId = this._normalizeComicId(epId)
            // 二级评论：与 loadComments 相同，回复内嵌在主评论 replys 字段，走缓存。
            if (replyTo) {
                const replies = this._replyCache[replyTo] ?? []
                return {
                    comments: replies.map((e) => this._buildComment(e)),
                    maxPage: 1,
                }
            }
            let url = `${this.baseUrl}/forum?mode=manhua&aid=${epId}&page=${page}`
            let res = await this.get(url)
            let json = JSON.parse(res)
            const pageSize = 10
            for (const e of json.list ?? []) {
                const cid = e.CID?.toString()
                if (cid && Array.isArray(e.replys) && e.replys.length) {
                    this._replyCache[cid] = e.replys
                }
            }
            return {
                comments: (json.list ?? []).map((e) => {
                    const replys = Array.isArray(e.replys) ? e.replys : []
                    return this._buildComment(e, replys.length)
                }),
                maxPage: Math.floor(json.total / pageSize) + 1
            }
        },
        sendChapterComment: async (comicId, epId, content, replyTo) => {
            epId = this._normalizeComicId(epId)
            let params = `video_id=${epId}&comment=${encodeURIComponent(content)}&status=true`
            if (replyTo) {
                params += `&comment_id=${replyTo}&is_reply=1&forum_subject=1`
            }
            let res = await this.post(`${this.baseUrl}/comment`, params)
            let json = JSON.parse(res)
            if (json.status === "fail") {
                throw new Error(json.msg ?? '无法发送评论')
            }
            return "ok"
        },
        idMatch: "^(?:[Jj][Mm])?\\d{5,}$|[:：](?=(?:[^0-9]*\\d){5})[\\s\\S]{0,60}$|^(?!.*[:：])(?=[^0-9]*\\d)[\\u4e00-\\u9fa5\\d]{3,30}$",
        enableTagsTranslate: true,
        onClickTag: (namespace, tag) => {
            return { page: "search", attributes: { text: tag } }
        },
    }

    // ---------- 设置 ----------
    get settings() {
        const base = {
            refreshDomains: {
                title: "Refresh Domain List",
                type: "callback",
                buttonText: "Refresh",
                callback: () => this.refreshApiDomains(true)
            },
            refreshDomainsOnStart: {
                title: "Refresh Domain List on Startup",
                type: "switch",
                default: true,
            },
            checkLoginStatus: {
                title: "Check Login Status",
                type: "switch",
                default: true,
            },
            apiDomain: {
                title: "Api Domain",
                type: "select",
                options: this._getAllTestDomains().map((_, i) => ({
                    value: String(i + 1),
                    text: `线路 ${i + 1}`,
                })),
                default: "1",
            },
            imageStream: {
                title: "Image Stream",
                type: "select",
                options: this._shuntIdsCache.map((_, i) => ({
                    value: String(i + 1),
                    text: `线路 ${i + 1}`,
                })),
                default: "1",
            },
            dailyCheckInTask: {
                title: "每日自动签到",
                type: "switch",
                default: true
            },
            favoriteOrder: {
                title: "Favorite Order",
                type: "select",
                options: [
                    { value: "mr", text: "最新" },
                    { value: "mv", text: "总排行" },
                    { value: "mv_m", text: "月排行" },
                    { value: "mv_w", text: "周排行" },
                    { value: "mv_t", text: "日排行" },
                    { value: "mp", text: "最多图片" },
                    { value: "tf", text: "最多喜欢" },
                ],
                default: "mr",
            },
        }

        if (APP.supportsSourceTools === true) {
            return Object.assign({}, base, {
                checkInTool: {
                    type: "tool",
                    title: "Check-in and Account",
                    requiresLogin: true,
                    load: () => this.checkInToolData(),
                    onAction: (id) => this.checkInToolAction(id),
                },
                speedTool: {
                    type: "tool",
                    title: "Route Speed Test",
                    load: () => this.speedToolData(),
                    onAction: (id) => this.speedToolAction(id),
                },
            })
        }

        return Object.assign({}, base, {
            optimizeNodes: {
                title: "节点优选",
                type: "callback",
                buttonText: "开始测速",
                callback: () => this.optimizeNodes()
            },
            imageSpeedTest: {
                title: "图片分流测速",
                type: "callback",
                buttonText: "开始测速",
                callback: () => this.testImageSpeed()
            },
            dailyCheckIn: {
                title: "手动签到",
                type: "callback",
                buttonText: "签到",
                callback: () => this.dailyCheckIn().catch(() => {})
            },
        })
    }

    // ---------- 翻译 ----------
    translation = {
        'zh_CN': {
            'Refresh Domain List': '刷新域名列表',
            'Refresh': '刷新',
            'Refresh Domain List on Startup': '启动时刷新域名列表',
            'Check Login Status': '启动时检查登录状态',
            'Api Domain': 'Api域名',
            'Image Stream': '图片分流',
            'Daily Check-in Task': '每日自动签到',
            'Manual Check-In': '手动签到',
            'Check-In': '签到',
            'Add Time': '添加时间',
            'Update Time': '更新时间',
            'All': '全部',
            'Author': '作者',
            'Tag': '标签',
            'Work': '作品',
            'Actor': '角色',
            'View': '浏览量',
            'Optimize Nodes': '节点优选',
            'Image Speed Test': '图片分流测速',
            'Start Test': '开始测速',
            'Favorite Order': '收藏排序',
            'Check-in and Account': '签到与账号',
            'Check in': '签到',
            'Checked in today': '今日已签到',
            'Not logged in': '未登录',
            'None': '无',
            'User ID': '用户ID',
            'Level': '等级',
            'Experience': '经验',
            'Check-in successful': '签到成功',
            'Check-in failed': '签到失败',
            'Login expired': '登录已过期',
            'Unable to get check-in ID': '无法取得签到标识',
            'Unknown action': '未知操作',
            'Route Speed Test': '线路测速',
            'Speed test results': '测速结果',
            'Node latency test': '节点延迟测速',
            'Measurement finished': '测速完成',
            'Node latency results': '节点延迟结果',
            'Connection failed': '连接失败',
            'Route': '线路',
            'Option': '选项',
            'Image speed results': '图片分流结果',
        },
        'zh_TW': {
            'Refresh Domain List': '刷新域名列表',
            'Refresh': '刷新',
            'Refresh Domain List on Startup': '啟動時刷新域名列表',
            'Check Login Status': '啟動時檢查登入狀態',
            'Api Domain': 'Api域名',
            'Image Stream': '圖片分流',
            'Daily Check-in Task': '每日自動簽到',
            'Manual Check-In': '手動簽到',
            'Check-In': '簽到',
            'Add Time': '添加時間',
            'Update Time': '更新時間',
            'All': '全部',
            'Author': '作者',
            'Tag': '標籤',
            'Work': '作品',
            'Actor': '角色',
            'View': '瀏覽量',
            'Optimize Nodes': '节点优选',
            'Image Speed Test': '圖片分流測速',
            'Start Test': '開始測速',
            'Favorite Order': '收藏排序',
            'Check-in and Account': '簽到與帳號',
            'Check in': '簽到',
            'Checked in today': '今日已簽到',
            'Not logged in': '未登入',
            'None': '無',
            'User ID': '用戶ID',
            'Level': '等級',
            'Experience': '經驗',
            'Check-in successful': '簽到成功',
            'Check-in failed': '簽到失敗',
            'Login expired': '登入已過期',
            'Unable to get check-in ID': '無法取得簽到標識',
            'Unknown action': '未知操作',
            'Route Speed Test': '線路測速',
            'Speed test results': '測速結果',
            'Node latency test': '節點延遲測速',
            'Measurement finished': '測速完成',
            'Node latency results': '節點延遲結果',
            'Connection failed': '連線失敗',
            'Route': '線路',
            'Option': '選項',
            'Image speed results': '圖片分流結果',
        }
    }
}