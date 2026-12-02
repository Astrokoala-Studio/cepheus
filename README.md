# Cepheus

[![CI](https://github.com/Astrokoala-Studio/cepheus/actions/workflows/ci.yml/badge.svg)](https://github.com/Astrokoala-Studio/cepheus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**在 AI 开始写代码之前，看一眼它准备做什么。** Cepheus 把业务规则编译成可查询的模型。你在浏览器里看流程，AI 通过 CLI 或 MCP 查事实，双方核对的是同一份数据。

> “帮我做一个售后 App，支持七天无理由退款。”

谁来审核？仓库签收就打款，还是要等质检通过？寄回空盒子怎么办？你只提了一句需求，AI 为了交付一个能用的 App，得替你补上这些决定。它交来一份长方案，你翻了几屏就点了开工。你在赌**那些没讨论过的细节，刚好都是你想要的**。

等到验收，拿一笔测试订单走一遍。仓库刚点签收，手机就收到退款成功的通知。箱子还没拆，钱已经退了。

如果 AI 在开工前先给你看一条线——**仓库签收 → 发起退款 → 质检**——你当场就能叫停。“先验货。质检通过才能退钱，没通过就关闭申请。”下图截自仓库里的[退货示例](examples/returns/)，可以看到修改后的两条分支。

<img src="docs/returns-inspection.png" width="420" alt="示例实际运行画面。仓库收货后进入质检，通过后发起退款，不通过则关闭申请。">

## 直接让 AI 画一张 HTML 流程图呢？

当然可以。问题出在下一次修改。你看图，让 AI 把退款移到质检之后。过两天它接着写支付逻辑，读的却是那份还写着“签收即退款”的 Markdown。同一个打款时机，在项目里留下了两个答案。

在 Cepheus 里，先把步骤和关系写进 `.cep`。下面这几行就决定了流程图在仓库收货之后往哪走。

```cep
节点 仓库收货
  角色: 仓储系统
  下一节点: @质检

节点 质检
  角色: 质检系统
  通过: @发起退款
  不通过: @关闭申请
```

AI 再写一个 `.cepv`，选用内置流程图，指定查询哪些节点、哪些引用画成连线。布局、箭头和点击交互交给视图。以后改动关系，常驻服务会重新编译，已打开的图随之更新。[完整事实](examples/returns/return-flow.cep) · [流程图绑定](examples/returns/return-flow.cepv)

### 事实怎样被编译

假设产品稿和仓储旧稿分别给同一个对象的同一个字段赋了不同的值。

| 来源 | 对象 | 字段 | 值 |
| --- | --- | --- | --- |
| `产品.cep` | 流程 退货退款 | 退款条件 | 仓库收货且质检通过 |
| `仓储旧稿.cep` | 流程 退货退款 | 退款条件 | 仓库签收 |

运行 `cepheus validate` 会得到 `E_PROPERTY_CONFLICT` 和两个定义的来源。常驻服务会保留上一次编译成功的模型。由你决定采用哪条规则，修正源文件，下一次编译通过后，各个视图才会看到新值。至于“先退款再质检”这个顺序，即使语法正确，也仍要由懂业务的人在图上把关。

### AI 要生成多少内容？

用 `cl100k_base` 分别统计演示中的 Markdown 和 HTML，以及本仓库可运行的事实和视图绑定。

| 在这个样例里 | 独立文档或页面 | 使用 Cepheus |
| --- | ---: | ---: |
| 记录需求 | Markdown · 833 tokens | CEP 事实 · 414 tokens |
| 画图时生成的输出 | 独立 HTML · 1,147 tokens | 内置流程图的 CEPV 绑定 · 58 tokens |
| 下一轮读入两份文件的输入 | 1,980 tokens | 472 tokens |

只看画图这一步，按每秒生成 50 tokens 估算，输出时间约为 **23 秒和 1 秒**。Markdown 还包含较多验收细节。时间仅按上述文本的输出长度换算，实际耗时还包括推理、工具调用和渲染。仓库里的流程图绑定比原演示多 6 tokens，用来读取实际的节点引用。[对照文件、计数脚本与结果](https://github.com/Astrokoala-Studio/cepheus/tree/fb2406cf8f221e6dac91bbb16df74fef7d533d74/pitch-video-v3/benchmark)

### 这一单现在能退款吗？

财务人员每天打开的是审核台。可以让 AI 写一张专用的[退款审核页](examples/returns/return-review.html)，订阅订单数据。把[示例订单](examples/returns/return-order.cep)的 `质检通过` 从 `null` 改成 `true`，保存文件。仓库已收货的这笔订单会从“待质检”变成“可退款”。这张页面展示审核结果，实际打款由业务系统执行。

## 安装

安装器从 GitHub Release 下载与你系统匹配的程序，用同一版本的 `SHA256SUMS` 校验后安装到当前用户目录。如果最新正式版仍为 0.x，可先按下方的源码安装命令体验 Rust 版。

**Linux x86-64（glibc）、Apple Silicon macOS、鸿蒙 PC ARM64** 在终端运行以下命令。

```sh
curl -fsSL https://raw.githubusercontent.com/Astrokoala-Studio/cepheus/main/install.sh | sh
```

**Windows x64** 在 PowerShell 中运行以下命令。

```powershell
$installer = Join-Path $env:TEMP 'cepheus-install.ps1'
Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/Astrokoala-Studio/cepheus/main/install.ps1' -OutFile $installer
powershell -NoProfile -ExecutionPolicy Bypass -File $installer
```

Shell 默认装到 `$HOME/.local/bin`。如果当前终端找不到命令，运行 `export PATH="$HOME/.local/bin:$PATH"`，并把这行加入 shell 配置以便下次使用。Windows 默认装到 `%LOCALAPPDATA%\Cepheus\bin`，安装后重新打开终端。用 `cepheus --version` 检查安装。

可用 `CEPHEUS_VERSION` 指定已发布的标签，用 `CEPHEUS_INSTALL_DIR` 指定安装目录。鸿蒙安装器选取企业签名的正式包。终端未识别系统时，可显式设置 `CEPHEUS_PLATFORM=harmonyos-pc-arm64`。[Shell 脚本](install.sh) · [PowerShell 脚本](install.ps1)

从 [GitHub Releases](https://github.com/Astrokoala-Studio/cepheus/releases) 下载平台压缩包，解压后将 `cepheus`（Windows 为 `cepheus.exe`）加入 PATH。
从源码安装可使用 rustup 和 Cargo。已有仓库的读者可从第三行开始。

```sh
git clone https://github.com/Astrokoala-Studio/cepheus.git
cd cepheus
cargo install --locked --path .
cepheus status --root examples/三国
```

## 试跑退货案例

如果通过脚本安装，可先用 `git clone https://github.com/Astrokoala-Studio/cepheus.git` 下载示例，再进入 `cepheus` 目录。在仓库根目录运行下面的命令，打开终端打印的本地地址，就能看到质检通过和不通过的两条分支。

```sh
cepheus validate --root examples/returns --viewmodel return-flow.cepv
cepheus serve --root examples/returns --viewmodel return-flow.cepv
```

保留流程图，在另一个终端打开财务审核页。试着修改订单文件，观察已经打开的页面。

```sh
cepheus serve --root examples/returns --presentation return-review.html --port 8788
```

对自己的项目运行 `cepheus init --root .` 可生成示例事实、忽略规则和项目级 Agent skill。使用 MCP 的客户端可以启动 `cepheus mcp --root /path/to/project` 查询同一个模型。

## 更多示例与文档

- [三国演义全书模型](examples/三国演义/README.md)把 120 回正文与人物、战役和出处连起来。可以从赤壁之战的时间线回到相应回目核对原文。
- [Cepheus 自身的模型](knowledge/cepheus/README.md)记录模块分工和调用关系，可用[工作原理流程图](knowledge/cepheus/工作原理.cepv)浏览。
- [运行与开发手册](docs/runtime.md)包含 CLI、MCP、HTTP API、前端开发、测试及四平台发布说明。
- 编写模型或自定义视图可查阅[语法与模型](skills/cepheus/references/model.md)、[查询](skills/cepheus/references/queries.md)、[视图绑定](skills/cepheus/references/presentations.md)和[自定义 HTML](skills/cepheus/references/html-presentations.md)。

## 许可证

MIT，见 [LICENSE](LICENSE)。内置视图的第三方许可证见[组件声明](web/views/compiled/THIRD-PARTY-NOTICES.txt)。地图示例使用 Natural Earth 公有领域底图，在线地图数据与署名由 OpenFreeMap、OpenMapTiles 与 OpenStreetMap 提供。
