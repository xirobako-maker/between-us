# BETWEEN US · 你我之间

一个手机竖屏优先的「这边与那边之间」网页原型：骨瓷白纸底、黑字、小面积克莱因蓝穿插，印刷感的线稿插画，四个错位体块组成主菜单。

打开时先播一段开屏：蓝点跳两下撑开成三角，屏幕碎成七块翻面露出花，线框收缩成一个点、溅墨、裂开、碎块掉落，主页再从上往下长出来。

纯静态 HTML / CSS / JS + [GSAP](https://gsap.com)，没有构建步骤。

## 跑起来

需要 Node 18+：

```bash
node server.mjs
```

打开 `http://127.0.0.1:4173/#home`。建议用手机或浏览器的手机尺寸模拟（390 × 844 左右）。

这样跑只有网页，所有内容存在浏览器里。要让他回话、自己过日子，用下面的服务器。

## 服务器（他和世界）

需要 Node 22+，不用装任何依赖：

```bash
npm run fake    # 不接模型，用占位回复试页面
npm start       # 接 Antigravity CLI（agy），需要先在这台机器上 agy login
```

设置放在 `server/.env`（照 `server/.env.example` 抄一份，不进 git）。服务器：

- 托管 `dist/`，同一个地址打开就是连上服务器的网页；对话、他的在场、文字照片存在服务器上，网页留一份副本，实时推送（SSE）。没网时她发的话先存在本机，连上后补发。
- 她发消息后等几秒（她常常连着发），给他一轮；`HEARTBEAT=on` 时，到了他自己写的 `until` 时间，世界先走一步、写下他身边发生的事，再轮到他。
- 他和世界是两个独立的 agy 会话、两个工作目录（默认在 `~/.between-us/agents/`），各是一个自定义 agent（`.agents/agents/*.md`，`excludeDefaultComponents: true`）：模型只看到人设卡或世界剧本加一段运作说明，没有 Antigravity 自带的编程提示词；工具只有交回结果用的 `finish` 和搜索。他的目录里没有剧本。
- 模型：他用 Gemini Neon XHigh，世界用 Neon High（`MODEL_HIM` / `MODEL_WORLD` 可改）。
- 会话超过 20 万 token（`SESSION_TOKENS`）或连着失败两次，就开新会话；新会话第一轮带上「これまで」：最近的对话、他写过的状态、世界里发生的事和他的文字照片。
- 他和你没有时差：页面每次请求都带上手机的时区，他和世界的钟跟着它走（手机还没报过时用 `TIME_ZONE`）。
- 他能上网搜索（agy 的 `search_web`，`WEB_SEARCH=off` 关掉）；世界不能。
- 通知（Web Push）：服务器自己生成 VAPID 密钥（数据目录里的 `vapid.json`），不依赖第三方库。设置 → 家庭连接 → 通知 里开启；iPhone 要先「添加到主屏幕」，从主屏幕打开才能开。你正看着页面时他的消息不推送。iPhone 收到的是声明式推送（iOS 18.4 起），不会被系统当成静默推送取消订阅。
- 主屏幕 app：`manifest.webmanifest`、`sw.js`（只管通知，不缓存）、`icons/`。主屏幕打开时顶上留出状态栏的高度再加 24px（iOS 27 状态栏下那道模糊）。
- 设置了 `APP_PASSWORD` 才能对外监听；网页会先要密码，登录后 180 天有效（HttpOnly cookie）。
- 记忆（Ombre）：agy 无界面运行时只会懒加载 MCP 工具（要先读工具说明文件再用 `call_mcp_tool`），没有文件权限的自定义 agent 用不了，所以由服务器替他连 Ombre（`server/memory.mjs`）。每轮开始前拿她发来的话（心跳时是身边发生的事）去搜，相关的记忆放在「【思い出すこと】」里给他；新会话的第一轮再加上 Ombre 默认浮现的记忆。他回复里的 `keep` 是他自己决定记下的事，服务器在前面加上日期存进去。交给他之前去掉 Ombre 给程序看的标记。
- 配置了 Ombre 的地址和 Dashboard 密码时，记忆页多一个「他记得的」，只读。

人设卡和世界剧本不在这个仓库里（默认读 `~/matsuyama-cards/`），对话数据也不在（默认 `~/.between-us/`）。

```bash
npm test        # 服务器测试（不调用模型）
```

## 有什么

| 页面 | 地址 | 内容 |
| --- | --- | --- |
| 主菜单 | `#home` | 四个体块：点一下变化，再点一下进入对应小页 |
| 01 在场 | `#piece-signal` | 他最后写下的「在哪儿、在做什么」（此岸 / 彼岸）、东京时间，下面按天列出他之前写过的状态。主菜单左上的虚线框和对话页标题下也显示最新一条。由接入的服务调用 `betweenPresence.set({side, place, doing})` 写入，页面自己不编 |
| 02 记忆库 | `#piece-touch` | 新增、检索、置顶、移除、撤销 |
| 03 相册 | `#piece-echo` | 他用文字记下的画面，像照片一样排开，点开看全文、翻页；只读。由接入的服务调用 `betweenWordPhotos.add({side, place, text})` 写入，记不记由他决定；进入时蓝色潮水涨满再退下 |
| 04 未寄信 | `#piece-within` | 草稿、封存、阅读、导出；进入时像拉链被拉开 |
| 对话 | `#talk` | 头像、称呼、气泡、草稿、搜索、阅读设置；连上服务器后实时收他的回复，他在回时显示输入中 |
| 设置 | `#settings` | VIEW / CHAT / HOME / CARE 四个可收放的分区，含全局文字缩放与备份 |

只用静态服务器打开时，所有内容只存在当前浏览器（文字和偏好在 localStorage，头像和主页素材在 IndexedDB），不会上传到任何地方。连上服务器后，对话、在场和文字照片以服务器为准；头像、主页素材、她自己的记忆和未寄信仍只在本机。

## 目录

```
dist/              网页本体（直接编辑这里）
  index.html       结构与脚本入口
  app.js …         主菜单、对话、设置、小页、动效（按顺序加载的普通脚本，共享顶层变量）
  opening/         开屏（以 iframe 盖在主页上，通过 postMessage 和外层通信）
  vendor/          GSAP 3.15 及插件
  assets/          插画素材
server.mjs         本地静态服务器（只监听 127.0.0.1:4173）
server/            他和世界的服务器（index.mjs 入口，rounds.mjs 回合，prompts.mjs 给他和世界的话，agy.mjs 调 CLI）
  test/            node --test 测试
triangle-bloom/    开屏单独拿出来的版本，可以嵌进任何页面，见里面的 README
```

## 授权

- **代码**：MIT，见 `LICENSE`。
- **`dist/assets/` 里的插画**：© nival。随本项目公开展示与学习使用，商用请先联系作者。
- **开屏的花 `flowers.png`、`flowers_fill.png`**：由可画（Canva）素材二次拼贴组合而成，仅供非商业学习使用，请勿单独提取花朵线稿另作他用。
- **开屏的裂纹 `crack1.png`、`crack2.png`**：可商用素材。

## 制作

- 47 —— 想法、设计、一轮一轮的挑刺
- nival —— 前端与插画
- baink —— 开屏与转场动效

里面藏了两个小彩蛋。
