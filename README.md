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

- `bun install` 会运行 `scripts/unpack.ts`，把仓库里 `prebuilt/` 下的两个归档解到 `vendor/` 和 `public/`。这一步不联网（归档就在仓库里，按 `prebuilt/SHA256SUMS` 校验）。解开后约 105 MB。
- 不需要克隆子模块：`upstream/` 只在重新构建网页界面时用（`scripts/build-web.sh`）。
- 应用声明了一项能力：读写“图片、文档、下载、桌面”四个文件夹（`fs`）。用途见「改了什么」里的文件选择框。
- 不需要另外安装任何服务。

## 改了什么

没有改原项目的源码（没有 `patches/`）。服务端用官方发布的程序，网页界面由 `upstream/web` 原样构建。其余都在适配层（`src/`、`public/acde-page/`、`scripts/`）。

| 改动 | 为什么 | 在哪里 |
| --- | --- | --- |
| 应用后端是一个 JS 入口，它把 Memos 服务端作为子进程启动，把页面的请求转给它 | Dopame 应用的后端入口必须是 JS；Memos 服务端是 Go 程序 | `src/server.ts` |
| Memos 监听应用私有目录里的套接字文件（`--unix-sock`），不开 TCP 端口；数据目录指到应用数据目录（`--data`）；站点地址设为 `http://acde.local`（`--instance-url`）；关掉请求限速（`--rate-limit=false`） | 平台要求进程间优先用套接字文件、数据只写应用数据目录；页面来源是 `http://acde.local`；所有请求都来自本应用自己的窗口，限速只会妨碍唯一的使用者 | `src/server.ts` |
| 网页界面的脚本、样式、图片在安装时复制到 `public/`，随包成为应用自己的本地文件；`index.html` 由 JS 后端发出 | Dopame 的页面只从包内文件加载模块脚本，Memos 的界面是模块脚本构成的 | `scripts/unpack.ts` |
| 后端发出的 `index.html` 比原版多两个标签（启动脚本、适配层样式），Memos 的入口脚本改由启动脚本在服务端就绪后再加上 | 窗口打开时 Memos 可能还没起来；起不来时页面要能说明原因并提供“重试” | `src/server.ts` 的 `indexHtml`，`public/acde-page/boot.js` |
| 点“Add attachment”“Insert image”等选择文件的入口时，打开应用内的文件选择框，列出“图片、文档、下载、桌面”里的文件；框里另有“改用系统文件对话框…”按钮 | 在我们的虚拟机上系统文件对话框弹不出来（见「已知问题」），附图片是核心功能，不能依赖它；应用内的选择框总管也能读、能点 | `public/acde-page/picker.js` |
| 页面最小高度设为窗口高度 | 内容不满一屏时，窗口下半部分没有背景色 | `public/acde-page/page.css` |
| 声明 10 个可由总管调用的功能 | 让总管不点界面也能做事 | `acde.config.jsonc` 的 `actions`，`public/acde-page/actions.js`、`memos.js`、`api.js` |

## 服务

### 随包带的

- **Memos 服务端** 26.11.3：官方发布的 `memos_26.11.3_linux_amd64.tar.gz`（静态链接的 Go 程序），原样放在 `prebuilt/`，SHA-256 与官方 `checksums.txt` 一致。由应用后端启动，关闭应用时一起结束。
- 数据库是 Memos 自带的 SQLite，文件在应用数据目录 `~/.local/share/acde/apps/memos/memos/memos_prod.db`；附件按 Memos 的默认设置也存在这个数据库里。安装目录里不写任何东西。

### 现场安装的

没有。

## 核心功能怎么验

以下每一步都在 Dopame OS 虚拟机（acdes 0.2.1-ces.9，acdev 1.2.3）上做过。

1. **首次注册成为管理员**：第一次打开应用，出现“初始化实例 / 为此实例创建管理员账号”。填用户名和密码，点“创建管理员账号”→ 进入 Memos 主界面（先出现欢迎引导，点 Skip 关掉），左下角显示这个账号名。
2. **写一条带 #标签 的备忘**：在顶部输入框（提示文字“Any thoughts...”）里写 `今天把 Memos 装进了 Dopame #dopame #测试`，点 Save → 备忘出现在列表最上面，`#dopame`、`#测试` 显示为标签，左边栏 Tags 下出现这两个标签和条数。
3. **给备忘附一张图片**：点输入框下面的“+”（Add）→ Add attachment → 出现“选择文件”框，默认列出“图片”文件夹 → 点一张图片（比如 `memos-test.png`），点“添加所选文件” → 输入框下出现这张图片的附件 → 写几个字，点 Save → 备忘下面显示这张图片。
4. **按标签筛选、按关键字搜索**：点左边栏 Tags 下的某个标签（如 `#图片`）→ 列表只剩带这个标签的备忘，上方出现筛选条件，点 Remove filter 取消。点左边栏的放大镜（Search）→ 输入关键字（如 `装进`）→ 点 Search → 列表只剩正文含这个词的备忘。

**数据不丢**：完全退出应用再打开，直接回到已登录的主界面，备忘、标签、图片都在。

## 新功能

（本版暂无；后续提交会补充。）

## 总管

### 总管能调用

应用声明了 10 个功能（`acde.config.jsonc` 的 `actions`，处理函数在 `public/acde-page/actions.js`）。它们用页面自己的登录状态调用 Memos 的接口；Memos 的界面会自己跟着更新。

| 功能 | 做什么 | 对应的核心功能 |
| --- | --- | --- |
| `get_status` | 报告是否是全新安装、谁在登录、备忘数、标签及条数、最近 5 条备忘 | |
| `create_admin_account` | 全新安装时注册第一个账号（管理员）并登录 | 1 |
| `sign_in` | 用用户名和密码登录 | |
| `create_memo` | 写一条备忘，正文里的 `#词` 成为标签；可同时附一张图片（`file` 或 `sampleImage`） | 2、3 |
| `attach_image` | 给已有备忘附一张图片：`file` 指用户文件夹里的文件（如 `pictures/photo.png`），或 `sampleImage: true` 用应用自带的示例图片 | 3 |
| `list_files` | 列出“图片、文档、下载、桌面”里的文件，供上面两个功能选图片 | 3 |
| `search_memos` | 按标签和/或关键字查找备忘；只给标签时窗口也切到这个标签 | 4 |
| `list_tags` | 列出所有标签和条数 | 4 |
| `update_memo` | 改一条备忘的正文 | |
| `delete_memo` | 删除一条备忘（标为破坏性操作，系统会先弹确认框） | |

验证情况：`get_status`、`create_memo`（含 `sampleImage`）、`attach_image`（含 `file`）、`list_files`、`search_memos`（标签、关键字）、`list_tags`、`update_memo` 都在虚拟机上用 `acdev action memos <功能名> '<JSON>'` 调通。`create_admin_account`、`sign_in`、`delete_memo` 本版还没有验证。

### 总管能操作

界面元素的名字和角色来自 Memos 自己的界面（按钮、链接、对话框都有名字），应用内的文件选择框也都用了有名字的原生按钮。本版还没有让真正的总管照着核心清单做一遍。

## AI 工具

使用了 AI 编程助手，辅助阅读平台文档和原项目代码、编写适配层和本说明、在虚拟机上执行验证步骤。

## 已知问题

- **系统文件对话框没有验证成**：在我们的虚拟机上，页面调用标准的文件选择接口后对话框不出现，调用立刻以“已取消”结束。所以选择文件一律先走应用内的选择框；框里“改用系统文件对话框…”按钮在我们的环境里只会提示“没有打开”。应用内选择框只能看到“图片、文档、下载、桌面”四个文件夹。
- **界面语言**：初始化页面跟随系统语言显示中文；注册后的主界面是英文（Memos 的账号默认语言），本版没有改。
- 下载类功能（附件下载、设置里的导出）、录音、地图在 Dopame 上没有验证。
