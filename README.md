# Memos for Dopame OS

把 [Memos](https://github.com/usememos/memos)（轻量笔记）打包成 Dopame OS 应用：窗口里是 Memos 自己的网页界面，背后是 Memos 自己的服务端（Go 程序），都装在应用里，数据存在应用数据目录。

## 原项目

- 地址：https://github.com/usememos/memos
- 版本：26.11.3（提交 `09a87455`），以 git 子模块放在 `upstream/`
- 许可证：MIT（见 `LICENSE`，原项目的许可证原文）

## 安装

前提：Dopame OS，带 `git`、`bun`、`acdev`、`tar`。

```sh
git clone https://github.com/0x00-Migration/app-memos-seuclkzsd.git
cd app-memos-seuclkzsd
bun install
acdev install
```

然后从应用启动器打开 **Memos**。

- `bun install` 会运行 `scripts/unpack.ts`，把仓库里 `prebuilt/` 下的两个归档解到 `vendor/` 和 `public/`。这一步不联网（归档就在仓库里，按 `prebuilt/SHA256SUMS` 校验）。解开后约 110 MB（`vendor/` 98 MB，`public/` 13 MB）。
- 不需要克隆子模块：`upstream/` 只在重新构建网页界面时用（`scripts/build-web.sh`）。
- 应用声明了两项能力：读写“图片、文档、下载、桌面”四个文件夹（`fs`），用途见「改了什么」里的文件选择框和「新功能」；把链接交给系统默认程序打开（`openFiles`），用途见「改了什么」里的站外链接。
- 不需要另外安装任何服务。
- 第一次打开直接出现“初始化实例”页面（Memos 启动不到 1 秒）。

这四条命令我们在两台 Dopame OS 虚拟机上从头做过，之后在装好的应用上做了下面「核心功能怎么验」的全部步骤：

| 虚拟机 | 版本 | 做法 |
| --- | --- | --- |
| A：公开镜像 `dopameos-20261205T104051Z` | acdes 0.2.1-ces.9，acdev 1.2.3-ces.2，Bun 1.4.4 | 先移走旧的安装目录、应用数据和页面存储，再装 |
| B：镜像 `dopameos-20261209-1` | acdes 0.2.1-ces.15，acdev 1.2.3-ces.11，Bun 1.4.4 | 做了两次。一次在一台装着别的应用的机器上（移走前一次的安装和数据后重装）；一次在用这份镜像新建的、刚登录还什么都没装的机器上，只装了这个应用（让总管调用功能和操作界面的两项验证，在这两台机器上各做了一次，都做成） |

两台上都是：`git clone` 6–17 秒（我们的机器直连 GitHub 克隆会中断，这一步走了代理；其余步骤不联网），`bun install` 约 1 秒，`acdev install` 2–3 秒。两台上都做过的是：安装、核心功能四步走两遍、数据不丢（含改语言设置）、页面和后端日志无报错、让总管调用功能和操作界面各一次、四个新功能（界面和功能调用）、真实鼠标键盘和中文输入法输入、点站外链接。只在 B 上做过的：**整机重启**（在那台全新的机器上，第一遍之后重启整台虚拟机、重新登录，备忘、图片、登录状态和语言设置都在，第二遍是重启之后做的）、用系统文件对话框选图片。本说明里其余的验证是在虚拟机 A 上做的。

## 改了什么

没有改原项目的源码（没有 `patches/`）。服务端用官方发布的程序，网页界面由 `upstream/web` 原样构建。其余都在适配层（`src/`、`public/acde-page/`、`scripts/`）。

| 改动 | 为什么 | 在哪里 |
| --- | --- | --- |
| 应用后端是一个 JS 入口，它把 Memos 服务端作为子进程启动，把页面的请求转给它 | Dopame 应用的后端入口必须是 JS；Memos 服务端是 Go 程序 | `src/server.ts` |
| Memos 监听应用私有目录里的套接字文件（`--unix-sock`），不开 TCP 端口；数据目录指到应用数据目录（`--data`）；站点地址设为 `http://acde.local`（`--instance-url`）；关掉请求限速（`--rate-limit=false`） | 平台要求进程间优先用套接字文件、数据只写应用数据目录；页面来源是 `http://acde.local`；所有请求都来自本应用自己的窗口，限速只会妨碍唯一的使用者 | `src/server.ts` |
| 网页界面的脚本、样式、图片在安装时复制到 `public/`，随包成为应用自己的本地文件；`index.html` 由 JS 后端发出 | Dopame 的页面只从包内文件加载模块脚本，Memos 的界面是模块脚本构成的 | `scripts/unpack.ts` |
| 后端发出的 `index.html` 比原版多两个标签（启动脚本、适配层样式），Memos 的入口脚本改由启动脚本在服务端就绪后再加上 | 窗口打开时 Memos 可能还没起来；起不来时页面要能说明原因并提供“重试” | `src/server.ts` 的 `indexHtml`，`public/acde-page/boot.js` |
| 点“Add attachment”“Insert image”等选择文件的入口时，打开应用内的文件选择框，列出“图片、文档、下载、桌面”里的文件；框里另有“改用系统文件对话框…”按钮 | 在虚拟机 A 上系统文件对话框弹不出来（见「已知问题」），附图片是核心功能，不能依赖它；应用内的选择框是页面里的普通按钮，总管读得到、点得了 | `public/acde-page/picker.js` |
| 页面的根容器带上和 `<body>` 相同的背景色 | 备忘不满一屏时，窗口下半部分是黑的：渲染器在最后一个自带背景的元素下面什么也不画 | `public/acde-page/page.css` |
| 窗口内容改为在 `<body>` 里滚动，文档本身不滚动；并把滚动位置和滚动事件转给 Memos 的界面 | Dopame 的页面渲染器里，文档一滚动，固定定位的元素会跟着移走：备忘一多，Memos 的侧栏、菜单、对话框就滚出窗口了。Memos 的界面靠窗口的滚动事件加载更多备忘，所以要转给它 | `public/acde-page/page.css`，`public/acde-page/boot.js` |
| 备忘里指向其他网站的链接（以及 `window.open` 打开的站外地址）交给系统默认浏览器，窗口下方短暂提示“已在系统浏览器中打开：…” | 应用窗口没有地址栏和后退，在窗口里跟着链接走会把 Memos 换成那个网站，回不来 | `public/acde-page/links.js` |
| 备忘输入框补了名字（`aria-label`“备忘输入框 Memo editor”），列表里每条备忘的正文也补了名字（“备忘 Memo: 第一行”） | 它们在 Memos 里是没有名字的 `role="textbox"` 元素，总管靠名字找控件、分辨是哪一条 | `public/acde-page/names.js` |
| 窗口右下角多一个“⊕ 扩展功能”按钮和“Dopame 扩展功能”对话框；声明 16 个可由总管调用的功能 | 四个新功能的入口；让总管不点界面也能做事 | `public/acde-page/panel.js`、`features.js`、`actions.js`、`memos.js`、`api.js`，`src/features.ts`，`acde.config.jsonc` 的 `actions` |

## 服务

### 随包带的

- **Memos 服务端** 26.11.3：官方发布的 `memos_26.11.3_linux_amd64.tar.gz`（静态链接的 Go 程序），原样放在 `prebuilt/`，SHA-256 与官方 `checksums.txt` 一致。由应用后端启动，关闭应用时一起结束。
- 数据都在应用数据目录 `~/.local/share/acde/apps/memos/memos/`：数据库是 Memos 自带的 SQLite（`memos_prod.db`），附件按 Memos 的默认设置存成 `assets/` 下的文件，缩略图缓存在 `.thumbnail_cache/`。安装目录里不写任何东西。

### 现场安装的

没有。

## 核心功能怎么验

以下每一步在上面两台虚拟机上都做过。全新安装后主界面是英文（见「已知问题」），下面按英文界面写；括号里是切到简体中文后的名字。

1. **首次注册成为管理员**：第一次打开应用，出现“初始化实例 / 为此实例创建管理员账号”（这一页跟随系统语言）。填用户名和密码，点“创建管理员账号” → 出现 Memos 的欢迎引导“Welcome to Memos”，点 Skip 关掉 → 进入主界面，左边栏最下面显示这个账号名。
2. **写一条带 #标签 的备忘**：在顶部输入框（提示文字“Any thoughts...”）里写 `今天把 Memos 装进了 Dopame #dopame #测试`，点 Save（保存）→ 备忘出现在列表最上面，`#dopame`、`#测试` 显示为标签，左边栏 Tags（标签）下出现这两个标签和条数。
3. **给备忘附一张图片**：点输入框下面的“+”（名字是 Add）→ Add attachment → 出现“选择文件”框，默认列出“图片”文件夹里的文件 → 点一张图片（“图片”文件夹是空的话，先放一张进去，或点“文档”“下载”“桌面”换文件夹），再点“添加所选文件（1 个）” → 输入框下出现这张图片的附件 → 写几个字，点 Save → 备忘下面显示这张图片。
4. **按标签筛选、按关键字搜索**：点左边栏 Tags 下的某个标签（如 `#测试`）→ 列表只剩带这个标签的备忘，列表上方出现筛选条件，点 Remove filter（移除筛选）取消。点左边栏上方的放大镜（名字是 Search）→ 在“Search Memos”框里输入关键字（如 `装进`）→ 点 Search → 列表只剩正文含这个词的备忘，同样点 Remove filter 取消。

**键盘输入**：上面的步骤我们主要是按控件名字填字、点击做的（和总管的方式相同）。另外用真实的鼠标和键盘验证过输入框（两台上都做过；在 B 上还用鼠标点 Add → Add attachment → 选择框里的图片 → “添加所选文件” → Save，存成了带图片的备忘）：点一下输入框再打字，英文能直接输入；按 Ctrl+空格切到中文输入法，打 `ni` 再按空格，输入框里出现“你”；Ctrl+A 再退格能清空。

这四步我们在全新安装上走了两遍：第二遍在完全退出应用再打开之后，用第一遍留下的数据，在中文界面下做。两遍期间页面控制台没有报错，应用后端的日志里只有启动时的几行。

**数据不丢**：完全退出应用再打开，直接回到已登录的主界面，备忘、标签、图片都在。我们另外验证了一项设置：在 Settings → Preferences 把 Language 改成“简体中文”（在下拉框里输入“中文”再选），完全退出再打开，界面仍是中文。

**多条备忘**：我们用 44 条备忘验证过滚动（在虚拟机 A 上）：侧栏留在原地，滚到底会接着加载更早的备忘。

## 新功能

原项目没有、这个 Dopame 版新加的四个功能。入口都在窗口右下角的 **⊕ 扩展功能** 按钮（打开“Dopame 扩展功能”对话框，四个功能各一页），每个也都有总管可调用的功能。四个都在虚拟机 A 和 B 上按下面的方法验证过（界面和功能调用各做了一遍）。

### 1. 回顾

- **用途**：备忘越记越多，旧的很少再看。这一页从全部备忘里随机挑 3 条让你重读，并列出“往年今日”写下的备忘。
- **验证**：先写至少 4 条备忘。点“⊕ 扩展功能”→ 默认就是“回顾”页，显示“从 N 条备忘里随机挑出 3 条”和三条备忘的时间、正文；点“换一批”，挑出的备忘会变（备忘少时可能重复）。全新安装没有往年的备忘，所以显示“往年的今天没有写过备忘”。
- 总管功能：`review_memos`（`count`、`tag` 可选）。

### 2. 待办汇总

- **用途**：Memos 里的待办（`- [ ] 事项`）散在各条备忘里。这一页把所有备忘里的待办收在一个清单里，在清单里勾选就直接改写原备忘的那一行。
- **验证**：写一条备忘，正文三行：`周末计划 #todo`、`- [ ] 买牛奶`、`- [ ] 给妈妈打电话`。点“⊕ 扩展功能”→“待办汇总”，看到“未完成 2 项”和这两项；勾选“买牛奶”→ 下方提示“已勾掉：买牛奶”，它移到已完成（带删除线）；关掉对话框看那条备忘，“买牛奶”前的方框已打勾。
- 总管功能：`list_todos`、`complete_todo`。

### 3. 导入文本文件

- **用途**：把本机已有的笔记文件搬进 Memos。从“图片、文档、下载、桌面”文件夹里选 `.md`、`.markdown`、`.txt` 文件，每个文件变成一条备忘（正文就是文件内容），可统一加一个标签；超过约 7000 字节的文件按段落分成几条（Memos 默认限制单条 8192 字节）。原项目的导入只接受它自己导出的 ZIP。
- **验证**：在“文档”文件夹放一个 `plain.txt`（内容随意，UTF-8）。点“⊕ 扩展功能”→“导入文本文件”→“选择文件并导入…”→ 在“选择文件”框里点“文档”，点 `plain.txt`，点“添加所选文件” → 对话框里出现“✓ documents/plain.txt → 1 条备忘”，关掉对话框，列表最上面是这条备忘，带 `#导入` 标签。
- 总管功能：`import_text_files`（`files` 如 `["documents/plain.txt"]`，`tag` 可选）。
- 分成几条的情况（长文件）没有在虚拟机上验证，只验证了短文件。

### 4. 备份

- **用途**：把 Memos 的全部数据一键打成一个 tar 归档，放到“文档/Memos”文件夹，文件名带日期时间（如 `memos-backup-20261210-185222.tar`）。归档里是数据库的完整副本 `memos_prod.db`（全部备忘、账号、设置；用 SQLite 的 `VACUUM INTO` 取一致的副本，备份时 Memos 照常运行）和 `assets/` 下的全部附件文件。原项目的导出只含备忘，不含账号和设置，在 Dopame 里它的下载也没有验证（见「已知问题」）。
- **验证**：点“⊕ 扩展功能”→“备份”→“立即备份” → 提示“备份完成：文档/Memos/memos-backup-….tar（… KB，含 N 条备忘、M 个附件文件）”，下面“已有的备份”多一行；到“文档/Memos”文件夹能看到这个文件。我们另外在虚拟机里用系统的 `tar` 解开过它：`memos_prod.db` 用 `sqlite3` 检查 `pragma integrity_check` 为 ok、`memo` 表条数与界面一致，`assets/` 里的图片与原文件逐字节相同。
- 总管功能：`backup_database`、`list_backups`。
- 应用里**没有**“从备份恢复”的按钮，恢复要手工做：完全退出应用，然后在终端里执行

  ```sh
  cd ~/.local/share/acde/apps/memos/memos
  rm -f memos_prod.db-wal memos_prod.db-shm && rm -rf assets
  tar -xf ~/Documents/Memos/memos-backup-<日期>-<时间>.tar
  ```

  再打开应用。这三条命令我们在虚拟机 A 上做过一遍：恢复后备忘数回到备份时的数目，备份之后写的备忘没有了，带图片的备忘图片正常显示，登录状态还在。数据库里记的附件路径是绝对路径，所以备份只适合恢复到同一个用户名下的这个应用里。

## 总管

### 总管能调用

应用声明了 16 个功能（`acde.config.jsonc` 的 `actions`，处理函数在 `public/acde-page/actions.js` 和 `features.js`）。它们用页面自己的登录状态调用 Memos 的接口；Memos 的界面会自己跟着更新。应用没开时系统会先打开它，功能会等 Memos 启动好再执行。

| 功能 | 做什么 | 对应的核心功能 |
| --- | --- | --- |
| `get_status` | 报告是否是全新安装、谁在登录、备忘数、标签及条数、最近 5 条备忘；`next` 字段说明下一步该调什么 | |
| `create_admin_account` | 全新安装时注册第一个账号（管理员）并登录：`username`、`password` | 1 |
| `sign_in` | 用 `username`、`password` 登录 | |
| `create_memo` | 写一条备忘：`content` 里的 `#词` 成为标签；可同时附一张图片（`file` 或 `sampleImage`） | 2、3 |
| `attach_image` | 给已有备忘附一张图片：`memo` 是备忘的 id；`file` 指用户文件夹里的文件（如 `pictures/photo.png`），或 `sampleImage: true` 用应用自带的示例图片 | 3 |
| `list_files` | 列出“图片、文档、下载、桌面”里的文件，供选图片 | 3 |
| `search_memos` | 按标签（`tag`）和/或关键字（`keyword`）查找备忘；只给标签时窗口也切到这个标签的筛选 | 4 |
| `list_tags` | 列出所有标签和条数 | 4 |
| `update_memo` | 改一条备忘的正文 | |
| `delete_memo` | 删除一条备忘（声明为破坏性操作，系统会先请用户确认） | |
| `review_memos`、`list_todos`、`complete_todo`、`import_text_files`、`backup_database`、`list_backups` | 四个新功能，见「新功能」 | |

#### 每个功能的测试数据和预期结果

下面每一行都在虚拟机 A 上按原样调过（`acdev action memos <功能名> '<参数>'`，总管调用时参数相同），“预期结果”就是当时得到的结果（条数这类数字取决于当时已有的备忘，表里按“只做过表中这些步骤”写）。成功时返回 `{"ok": true, "output": {…}}`，下表写的是 `output` 里的内容；失败时返回 `{"error": {"code", "message"}}`。按从上到下的顺序做，后面的行用到前面建的数据。

| 核心功能 | 功能和测试数据 | 预期结果 |
| --- | --- | --- |
| 1 注册管理员 | 全新安装上：`get_status` `{}` | `needsSetup: true`，`signedIn: false`，`next` 提示调 `create_admin_account` |
| 1 | `create_admin_account`，参数两项：`username` 填 `admin`，`password` 填一个自定的密码 | `username: "admin"`，`role: "admin"`，`signedIn: true`；约 1 秒后窗口进入已登录的主界面（先出现欢迎引导）。再调 `get_status`：`needsSetup: false`，`signedIn: true`，`user.username: "admin"` |
| 1 | 已有管理员后再调 `create_admin_account`（同上参数） | 失败，`code: "already_set_up"` |
| （登录） | 退出登录后：`sign_in`，`username` 填 `admin`，`password` 填一个错的 | 失败，`code: "sign_in_failed"` |
| （登录） | `sign_in`，`username` 填 `admin`，`password` 填注册时定的那个 | `signedIn: true`；窗口从登录页进入主界面 |
| 2 写带标签的备忘 | `create_memo` `{"content":"买咖啡豆 #购物 #todo"}` | `memo` 是新备忘的 id（形如 `memos/A7Vnrhsc…`），`tags: ["购物","todo"]`，`attachments: []`；窗口列表最上面出现这条备忘，左边栏标签里出现 `#购物` |
| 2、3 | `create_memo` `{"content":"示例图片 #相册","sampleImage":true}` | `tags: ["相册"]`，`attachments` 里有一项 `filename: "sample.png"`、`type: "image/png"`；窗口里这条备忘下面显示一张彩色格子图 |
| 3 附图片 | `list_files` `{}` | `folder: "pictures"`，`files` 列出“图片”文件夹里的文件，如 `{"file":"pictures/memos-test.png","type":"image/png"}`（要先在“图片”文件夹里放一张图片） |
| 3 | `attach_image` `{"memo":"<上面“买咖啡豆”那条的 id>","file":"pictures/memos-test.png"}` | `attachments` 里有 `filename: "memos-test.png"`；窗口里这条备忘下面显示这张图片 |
| 3 | `attach_image` `{"memo":"<同一个 id>","sampleImage":true}` | `attachments` 变成两项：`memos-test.png`、`sample.png`（原有附件保留） |
| 3 | `attach_image` `{"memo":"<同一个 id>"}`（不给图片） | 失败，`code: "bad_argument"`，提示用 `file` 或 `sampleImage` |
| 4 按标签筛选 | `search_memos` `{"tag":"购物"}` | `count: 1`，`memos[0].content` 是“买咖啡豆 #购物 #todo”；`note` 说明窗口已切到 `#购物` 的筛选，窗口列表只剩这一条 |
| 4 按关键字搜索 | `search_memos` `{"keyword":"咖啡豆"}` | `count: 1`，`keyword: "咖啡豆"`，`memos[0]` 是同一条备忘 |
| 4 | `search_memos` `{"tag":"购物","keyword":"不存在的词"}` | `count: 0`，`memos: []` |
| 4 | `list_tags` `{}` | `tags` 是 `[{"tag":"购物","memos":1}, …]`，按条数从多到少；`total` 是备忘总数 |
| （修改） | `update_memo` `{"memo":"<同一个 id>","content":"买咖啡豆和滤纸 #购物"}` | `content` 是新正文，`tags: ["购物"]`，两个附件还在；窗口里这条备忘的文字随之改变 |
| （删除） | 先 `create_memo` `{"content":"这条备忘用来测试删除 #待删"}`，再 `delete_memo` `{"memo":"<它的 id>"}` | 调用先停住，桌面顶部出现“1 件等你”；点开 → “去确认”，确认页写着 app `memos`、action `delete_memo`、risk_kind `destructive`；点“允许”后返回 `deleted: "<它的 id>"` 和 `content`（被删备忘的开头文字）。之后 `get_status` 的 `memoCount` 少 1，`search_memos` `{"tag":"待删"}` 的 `count` 为 0，窗口列表里这条备忘消失。这一行是在虚拟机 B 上做的 |
| 新功能 1 | `review_memos` `{"count":2}` | `total` 是备忘总数，`random` 里有 2 条随机备忘，`onThisDay` 在全新安装上是 `[]` |
| 新功能 2 | 先 `create_memo` `{"content":"周末计划 #todo\n- [ ] 买牛奶\n- [ ] 给妈妈打电话"}`，再 `list_todos` `{}` | `count: 2`，`open: 2`，`todos` 两项：`text: "买牛奶"`（`line: 2`）、`text: "给妈妈打电话"`（`line: 3`），各带所在备忘的 id |
| 新功能 2 | `complete_todo` `{"memo":"<“周末计划”那条的 id>","line":2}` | `done: true`，`text: "买牛奶"`，`content` 里这一行变成 `- [x] 买牛奶`；再调 `list_todos` 只剩“给妈妈打电话” |
| 新功能 3 | 先在“文档”文件夹放一个 `plain.txt`，再 `import_text_files` `{"files":["documents/plain.txt","documents/none.md"],"tag":"导入"}` | `imported: 1`，`failed: 1`；`results` 里 `plain.txt` 一项 `ok: true` 并给出新备忘的 id，`none.md` 一项 `ok: false`、`error: "no such file"`；窗口列表里出现带 `#导入` 的新备忘 |
| 新功能 4 | `backup_database` `{}` | `file: "documents/Memos/memos-backup-<日期>-<时间>.tar"`，`memos` 是备忘数，`attachmentFiles` 是附件文件数；“文档/Memos”里出现这个文件 |
| 新功能 4 | `list_backups` `{}` | `backups` 列出“文档/Memos”里的备份，最新的在前 |
| （未登录） | 没有登录时调 `create_memo` `{"content":"x"}` | 失败，`code: "not_signed_in"` |

验证情况：

- 16 个功能都用 `acdev action memos <功能名> '<JSON>'` 调通过，包括出错的情况（未登录时调用返回 `not_signed_in`，密码错返回 `sign_in_failed`，全新安装时 `sign_in` 返回 `needs_setup`，文件不存在返回 `not_found`）。`create_admin_account` 是在全新安装上调的；它和 `sign_in` 成功后窗口会重新载入一次，进入已登录的界面（`create_admin_account` 之后会出现 Memos 的欢迎引导，点 Skip 关掉）。
- **真正的总管**：对总管说“用 Memos 应用的功能（不要点界面）写一条备忘‘总管测试：买咖啡豆 #购物 #总管’，附上图片文件夹里的 memos-test.png，按标签‘购物’筛选，再搜索关键字‘咖啡豆’”，它依次调用 `get_status`、`list_files`、`create_memo`（带 `file`）、`search_memos`（`tag`）、`search_memos`（`keyword`），每次都成功，没有调错参数。在最终版本上又让它做了一次，多加两步新功能（“列出所有待办并把‘买牛奶’勾掉”“做一次备份”）：它依次调用 `get_status`、`create_memo`（带 `file`）、`search_memos` 两次、`list_todos`、`complete_todo`、`backup_database`，也都成功。在虚拟机 B 上也让它做了一次（写备忘加附图、按标签筛选、搜索关键字、备份），同样每次调用都成功。我们测试用的模型和评审时的可能不同。
- `delete_memo` 是破坏性操作：调用后停在系统的确认框，要人点“允许”才执行。我们在虚拟机 B 上点了“允许”，备忘被删除，结果见上表“（删除）”一行；点“拒绝”的情况没有试。

### 总管能操作

Memos 自己的界面里，按钮、链接、输入框、对话框大多有名字和角色；适配层补了备忘输入框的名字（“备忘输入框 Memo editor”）和每条备忘正文的名字（“备忘 Memo: 第一行”），应用内的“选择文件”框和“Dopame 扩展功能”对话框都用带名字的原生按钮，状态变化（“备份完成…”“导入完成…”）写成文字。

验证：对总管说“只通过看界面和点击、输入来操作 Memos 窗口，不要调用功能”，让它做核心功能 2、3、4（写一条带 `#工作` 的备忘并保存；写一条带图片的备忘：Add → Add attachment → 在“选择文件”框里点 memos-test.png → “添加所选文件” → Save；点标签“工作”筛选再 Remove filter；点 Search 输入“报告”搜索）。它都做成了，我们事后用 `search_memos` 核对过：带图片的那条备忘确实挂着 memos-test.png。这个验证做了两次：一次在英文界面下，一次在最终版本的中文界面下（按钮名是“保存”“增加”“添加附件”“移除筛选”“搜索”），两次都做成。在虚拟机 B 上又做了一次（中文界面），也做成，附的图片事后核对过。核心功能 1（注册管理员）没有让总管用界面做过，是我们自己用同样的方式（按名字找控件、填字、点击）做的。

已知的限制：

- 应用是被一次功能调用启动的时候，系统把窗口开在“Agent 桌面”上，总管对这种窗口的点击不生效（空白模板应用也一样，是系统行为）；总管自己用“打开应用”开的窗口没有这个问题。这一条是在别的应用上验证的，这个应用上没有再验。
- 左边栏下方的账号按钮（“Account: 用户名”）：标签多了以后它在侧栏的可滚动区域之外，要把屏幕外的元素也列出来才看得到；我们用 `acdev act … click` 点它没有打开菜单（用鼠标点可以）。核心功能不经过这个菜单。
- 语言下拉框里的选项很多，直接点屏幕外的选项没有反应；先在框里输入“中文”筛选再点就可以。

## AI 工具

使用了 AI 编程助手，辅助阅读平台文档和原项目代码、编写适配层和本说明、在虚拟机上执行验证步骤。

## 已知问题

- **系统文件对话框**：选择文件一律先打开应用内的选择框，它只能看到“图片、文档、下载、桌面”四个文件夹，单个文件最大 64 MB（平台读文件的上限；Memos 自己限制单个附件 32 MB）。要选别处的文件，点框里的“改用系统文件对话框…”：在虚拟机 B 上它打开系统的文件对话框，我们用它选了一张图片并存成了备忘的附件；在虚拟机 A 上系统对话框不出现（调用立刻以“已取消”结束），这时框里提示“系统文件对话框没有打开，请从上面的文件夹里选”。
- **界面语言**：初始化页面和登录页跟随系统语言；注册后的主界面是英文（Memos 新账号的默认语言），可在 Settings → Preferences → Language 改成中文，改后一直有效。
- **没有验证的 Memos 功能**：附件下载、设置里的导出和导入（Export & Import）、录音（Record audio）、地图和定位、画图（Markup）、分享链接、Webhook、SSO、AI 设置、多用户和空间。核心清单之外的这些功能我们没有逐个试，其中“下载”类的在 Dopame 页面里很可能不起作用。
- **站外链接**：点备忘里的 `https://example.com/` 链接后，Memos 窗口留在原处并提示“已在系统浏览器中打开”。在虚拟机 B 上 Firefox 窗口打开并显示了这个网页；在虚拟机 A 上系统日志显示它启动了 Firefox，但屏幕上没有看到浏览器窗口，没有再追查。
- **整页重新载入**：Memos 在退出登录等少数地方会让窗口整页重新载入；在 Dopame 里这会连带重启应用后端（Memos 服务端），约 1 秒后页面恢复。我们用功能调用触发过多次（登录、注册后），每次都恢复正常；界面上的 Sign out 没有点过。
- 备份功能没有对应的“恢复”按钮，恢复要手工做，见「新功能」第 4 条。
- 总管相关的限制见「总管」一节。
