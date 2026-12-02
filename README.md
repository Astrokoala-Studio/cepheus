# Cepheus

[![CI](https://github.com/Astrokoala-Studio/cepheus/actions/workflows/ci.yml/badge.svg)](https://github.com/Astrokoala-Studio/cepheus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Cepheus 是一个“知识即程序”的独立 Rust runtime。`.cep` 文件记录事实、对象、属性、
有向关系和群体；runtime 在内存中增量编译，为 CLI、MCP 和 presentation web server
提供同一个查询模型。Cepheus 用于快速跟用户沟通、交换信息和对齐，呈现经常嵌入
其他产品或对话。Agent 读相关的极简 CEP、查询 runtime、选择已有 presentation，
只写一个 `.cepv` ViewModel 就能连接数据和视图；runtime 提供紧凑布局与交互。

Cepheus 自成一体：运行、查询、构建和发布都不依赖其他应用或运行环境。

完整内容示例见 [三国演义全书模型](examples/三国演义/README.md)：120 回全文、人物、
阵营、地点、战役、事件、物品与有来源的语义关系。`examples/三国` 继续作为小型语法与
HTML presentation 示例；它们分别选择项目文件夹运行。

Cepheus 自身的模型在 [knowledge/cepheus](knowledge/cepheus/README.md)，可以直接查询
模块职责、文件格式和数据流，或用现有 flow 查看 [工作原理](knowledge/cepheus/工作原理.cepv)。
仓库根目录的 [`.cepignore`](.cepignore) 排除 `examples/`，因此 `--root .` 只加载自身模型。

```sh
cepheus status --root .
cepheus serve --root . --viewmodel knowledge/cepheus/工作原理.cepv
```

## 安装与运行

从 [GitHub Releases](https://github.com/Astrokoala-Studio/cepheus/releases) 下载平台压缩包，解压后将 `cepheus`（Windows 为 `cepheus.exe`）加入 PATH。
从源码安装可使用 rustup 和 Cargo：

```sh
cargo install --locked --path .
cepheus status --root examples/三国
```

在仓库内也可以运行 `cargo run --locked -- status --root examples/三国`。默认将 `--root` 本身视为项目；
多项目服务可以使用 `--root examples --project 三国`。项目只能位于授权 root 内。

使用 `.cepignore` 控制递归发现，格式与 `.gitignore` 一样，支持目录、通配符、`**`、
`!` 反选与子目录规则。规则也作用于默认 info card 的自动发现；常驻服务自动监听规则变化。
显式选择的项目从自己的目录开始读取规则，因此 `--root examples/三国演义` 仍可完整加载
示例。用法见 [发现与忽略规则](skills/cepheus/references/model.md#discovery-and-cepignore)。

构建本机单文件可执行程序：

```sh
cargo build --locked --release
# Windows: target/release/cepheus.exe
# macOS / Linux: target/release/cepheus
```

Cargo 会把 `web/` 和 `skills/cepheus/` 打入二进制。修改 `ui/src/` 后用
`npm ci --prefix ui` 和 `npm run build --prefix ui` 重新生成组件。开发时可用
`CEPHEUS_WEB_DIR` 指向本地 web 目录。

### 自动发布

推送与 `Cargo.toml` 版本匹配的 `vX.Y.Z` 标签后，GitHub Actions 会构建以下压缩包并发布到同一 GitHub Release。可用随包发布的 `SHA256SUMS` 校验下载。拉取请求也会运行同一套构建和测试，并将压缩包上传至该次 CI 的 Artifacts。

| 平台 | 架构 | 发布文件 |
| --- | --- | --- |
| Windows | x86-64 | `cepheus-windows-x64.zip` |
| macOS | Apple Silicon | `cepheus-macos-arm64.tar.gz` |
| Linux | x86-64（glibc） | `cepheus-linux-x64.tar.gz` |
| 鸿蒙 PC | ARM64（OHOS ABI） | `cepheus-harmonyos-pc-arm64.tar.gz` |

鸿蒙发布包内含企业签名的 ELF 命令行程序。拉取请求的鸿蒙构建产物以 `-unsigned.tar.gz` 结尾，可用于开发验证。正式标签构建成功后，发布作业使用华为二进制签名工具签名并检查签名，再发布四个平台的文件。[华为二进制证书说明](https://developer.huawei.com/consumer/en/doc/app/agc-help-binary-cert-0000002408063605/) · [签名工具说明](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/binary-sign-tool/)

仓库管理员在 **Settings → Secrets and variables → Actions** 中配置以下 repository secrets。文件型的值使用单行 Base64。

| Secret | 内容 |
| --- | --- |
| `OHOS_SIGNING_KEYSTORE_B64` | 与证书匹配的 PKCS#12 密钥库文件（Base64） |
| `OHOS_SIGNING_KEYSTORE_PASSWORD` | 密钥库密码 |
| `OHOS_SIGNING_KEY_ALIAS` | 对应私钥的别名 |
| `OHOS_SIGNING_CERT_CHAIN_B64` | 华为签发的二进制证书 PEM 链（叶证书、中间 CA、根 CA，整体 Base64） |
| `OHOS_SIGNING_KEY_PASSWORD` | 私钥密码与库密码不同时配置 |

交叉构建使用 OpenHarmony 5.1 公共 SDK，可在 x86-64 Linux 上复现：

```sh
rustup target add aarch64-unknown-linux-ohos
tool/ohos/install-sdk.sh "$HOME/.cache/cepheus-ohos-sdk"
OHOS_NATIVE_HOME="$HOME/.cache/cepheus-ohos-sdk/native" tool/ohos/build.sh
```

## CLI

初始化项目、更新项目里的 Agent 说明：

```sh
cepheus init --root /path/to/project
cepheus upgrade --root /path/to/project
```

`init` 创建 `.cepignore`、`cepheus/示例.cep` 和完整 skill 包，已有文件默认保留，
`--force` 可重写。skill 固定在 `.agents/skills/cepheus/`（带点，主流 harness 的项目级
发现规则都扫这个目录；旧版写在 `agents/skills/cepheus/`，`upgrade` 会自动迁移过去）。
`upgrade` 更新该目录中的 skill 与全部参考文档，保留
`.cep`、`.cepv`、节点位置和 `.cepignore`。

存在 `cepheus/` 目录时，事实与默认卡片仅从这个目录发现；其余项目文件不参与扫描。
项目根 `.cepignore` 和知识目录内的规则仍然生效；没有该目录时按原布局递归发现。
显式 ViewModel 路径相对项目根，例如 `--viewmodel cepheus/回答.cepv`。

```sh
cepheus status --root examples/三国
cepheus query --root examples/三国 --query @query.json
cepheus describe --root examples/三国 --section schema --type 人物
cepheus get --root examples/三国 --targets @targets.json --sources
cepheus neighbors --root examples/三国 --ids 刘备 --depth 1
cepheus validate --root examples/三国 --presentation overview.presentation.html
cepheus scene --root examples/三国 --presentation overview.presentation.html
```

查询文件示例：

```json
{"from":"objects","type":"人物","select":["$id","语言"]}
```

JSON 参数支持内联 JSON、`@文件` 或 `@-` 从 stdin 读取；使用文件可以避免 shell 对 `$`
和中文的转义差异，也支持 CEP 文本并自动识别。数据命令默认输出 CEP；`--format json`
输出 JSON，`--json` 输出紧凑 JSON。退出码：成功 0、模型/IO
错误 1、命令参数错误 64。`status` 和 `validate` 在源文件有错误时返回非零退出码。

例如 `query --query @query.txt` 可以直接读取：

```cep
Query Modules
  from: objects
  type: 模块
  select: ["$id", 简介]
```

修改已有定义的属性可以用 `update --input @change.txt --dry-run` 先定位、校验并获得
`sourceHash`，再在请求中填写 `expectedSourceHash` 并执行写入：

```cep
Update ModelRuntime
  preview: true
  set:
    简介: 监听源文件变化并增量发布模型。
  unset: [旧字段]
```

`set` 同时支持新增字段，`unset` 与设为 null 不同；但对象已有字段的值形态不能改。runtime
按来源写回 `.cep`，保留未修改文本、注释、缩进、BOM 与换行；先验证再写入，hash 过期或模型
无效时拒绝修改。多来源定义需指定 `source`。详细约定见
[模型更新](skills/cepheus/references/model.md#update-a-definition)。

新增一条已存在类型的条目用 `create`。类型集合是封闭的，不能借 create 定义新类型；字段可以
新增，但该类型已有的字段必须保持观测到的值形态（null 除外）：

```cep
Create 人物
  id: 关羽
  set:
    字: 云长
```

JSON 等价于 `{"type":"人物","id":"关羽","set":{"字":"云长"}}`。默认写入该类型记录最多的
`.cep`，可用 `--source` 指定已有来源；只允许写已发现的文件。写入复用 update 的锁与隔离
校验，成功才发布。详细约定见
[创建条目](skills/cepheus/references/model.md#create-a-definition)。

`call --method model_query --input @request.json` 提供完整 model 请求接口，包括分页、
来源、revision 和图过滤条件。交互式 cursor 绑定常驻进程的 session/revision，不能在
不同的单次 CLI 进程间复用；大量连续读取应使用 MCP。详见 [查询说明](skills/cepheus/references/queries.md)。

## 文件监听与增量编译

`serve`、`mcp` 与常驻 ModelWorker 自动监听项目内的 `.cep` 新增、修改、删除和重命名，
包括新建子目录中的文件；`.cepignore` 修改也会重新发现来源。监听遵守相同的忽略规则，
忽略目录中的文件变化不会触发编译。连续保存合并为一次刷新，默认等待 150 毫秒。

只有变化的来源重新解析，合并与引用验证成功才发布新 revision；无效编辑保留上一次
有效模型并报告 `stale: true` 和诊断。无需发起查询就会编译，事件后 150 毫秒内完成。
每 5 秒另做一次补查，覆盖遗漏的文件事件。单次 CLI 命令只按需加载，不保留监听进程。
`status` 的 `watcher` 字段提供启用状态、目录数、事件数、是否还有未编译的变化
（`dirty`）与最近后台编译版本。

监听生效时，查询直接读已发布的模型，不再核对文件：watcher 事件是变化的权威来源，
未编译的变化在查询前立即编译，补查作为兜底。补查用异步 `stat` 在文件 I/O 线程池里
比较大小与修改时间，不会把请求堵在全量扫描后面；只有确实发现差异时才重新列举与编译。
`requireFresh` 仍要求按当前文件核对；未监听时（单次 CLI、库调用）保持逐个读取的语义。
刷新中大小和修改时间都未变的来源不再重新读取、解码或重新计算哈希。

库调用可用 `await runtime.startWatching()` / `await runtime.stopWatching()` 管理监听。
Presentation SDK 仍每 2.5 秒检查更新；这是浏览器接收变化的节奏，与后台编译分开。

## 快速呈现与嵌入

`.cepv` 是可执行的 ViewModel：选择已有 presentation、查询 runtime、映射展示字段，
并保存节点位置等呈现状态。它连接模型与通用 renderer；事实保存在 `.cep`。
类型默认卡片使用独立 `.cepv` 中的 `InfoCard TYPE` 注册。校验与 scene 求值复用
同一份实现；`validate --viewmodel 文件.cepv` 会执行查询和绑定。
引用 hover 是全局默认能力：presentation、模型浏览器及其他 view 宿主共用一套 InfoCard
服务。带身份的引用自动悬停显示，点击固定，卡片外点击或 Esc 关闭；普通 `@文本` 不会
被猜成引用。数组、嵌套映射和 Shadow DOM 中的引用也保留该能力，无需在 ViewModel 中编写。
卡片默认先说清对象类别：flow 节点浮层与引用卡片都会给出「类型」一行，对象数据集自动
带上 `$type`，既不必在 ViewModel 里加 `fields`，也不必在 ViewModel 的 `details` 里重复声明。

默认流程是确定要回答的问题，读相关的极简 `.cep`，通过 runtime 的 schema/query
了解数据，再选一个已有 presentation 并写一个 `.cepv`。Flow 解释显式步骤与转移，
timeline 组织有序信息，table 比较属性，kanban 按状态组织工作项，map 表达地点，
graph/star-map 展示关系，card 查看单个条目。围绕问题选择必要的数据，更多信息通过选择、
popup 和引用卡片展开。
目标是紧凑、可嵌入的信息沟通；不需要为每次交换信息写 HTML、CSS 或 JavaScript。
呈现本身仍不生成目录页或导航，但 `serve` 的首页是模型浏览器，顶部「呈现」标签页列出
项目内全部 `.cepv`：按 presentation 分组，点击即打开对应呈现，无效文件也会保留并标明原因。

例如，将以下内容保存为 `examples/presentation-patterns/answer.cepv`：

```cep
ViewModel Answer
  presentation: timeline
  purpose: 按顺序回顾工作流和每步产出。
  locale: zh
  items:
    type: Step
    sort: order
    limit: 20
  label: label
  summary: summary
  details:
    output: 产出
  caption: 卡片表达步骤顺序，间距不表示耗时。
```

可呈现的 `.cepv` 必须且仅有一个 `ViewModel NAME`，使用 CEP 的缩进、映射与列表，
示例每级缩进两空格。
`items` 等选择器支持 `ids`、`type`、`where`、`sort`、`fields`、`limit`，也可用 `query`
传入完整查询；`label`、`summary`、`details` 等绑定填写模型字段名，runtime 自动推导
查询投影。`ids` 限定范围，顺序用 `sort` 指定。`purpose`、`audience` 可保留沟通语境，
渲染选项放在 `options`；用户保存的 `layout` 在修改绑定时保留。事实继续保存在 `.cep`，
不把查询结果复制成静态页面数据。默认类型卡片放在独立的 `InfoCard` 文件中。

```sh
cepheus validate --root examples/presentation-patterns --viewmodel answer.cepv
cepheus scene --root examples/presentation-patterns --viewmodel answer.cepv
cepheus serve --root examples/presentation-patterns --viewmodel answer.cepv
```

`validate` 执行同样的查询与绑定；`scene` 可检查数据、范围及截断情况；最后在预期的
嵌入尺寸检查实际呈现。已有示例可直接运行：

```sh
cepheus serve --root examples/三国演义 --viewmodel 赤壁之战.cepv
cepheus serve --root examples/三国演义 --viewmodel 曹操平定河北.cepv
```

[赤壁例子](examples/三国演义/赤壁之战.cepv) 呈现九个事件，
[河北例子](examples/三国演义/曹操平定河北.cepv) 用紧凑时间线呈现七个关键事件，
点击展开结果、影响与原文依据。[通用示例](examples/presentation-patterns/README.md)
使用英文字段的工作流，复用相同 presentation。Flow 使用 Svelte Flow 自动布局，
Timeline 使用 Flowbite Svelte Timeline；库与样式已经内嵌，呈现不依赖图片或 npm。

看板把任意 `items` 数据集分成状态列。列可以来自模型自己的 `statuses` 数据集，也可以在
`options.columns` 中声明；卡片状态按列 ID、`statusMap`、`values`、列标签或 `when`
表达式依次归列。`when` 使用视图内自带的受限表达式语言，不执行 `eval`：
`progress > 0 && progress < 100` 就能表达“未开始 / 进行中 / 已完成”。WIP 上限只会标红，
不会隐藏卡片；列、状态和进度都只读，不回写模型。看板自带场景标题与统计、搜索、优先级/负责人
筛选、列折叠和视图内排序；`assignee`、`priority`、`tags` 绑定负责人、优先级与标签，
`badgeFields` 可再加自定义信息。
[看板示例](examples/kanban/README.md) 用七个任务和三个状态对象演示全部绑定方式。

Flow 连线可 hover 高亮并预览端点，点击线或标签可选择关系、展开解释与引用。
关系在 `.cepv` 的 `options.relations` 中只声明一次，标签默认就是字段名；
`relationOverrides` 仅用于改名、隐藏或绑定解释字段，不再逐条重复「字段: 字段」。
通用工作流示例在 `.cep` 中声明「需要证据」「需要修改」「可以发布」
等转移含义，由 `.cepv` 的 `edges` 查询连接到视图。

`/present.html?project=.&viewmodel=FILE` 是可直接放入 iframe 的运行时呈现地址。
默认填满宿主容器，不占用空间显示站点标题或工具栏；查询出错、数据过期或截断时显示提示。
SDK 每 2.5 秒检查模型和 ViewModel 变化。

Flow 中可以直接拖动节点，释放时将坐标保存到 `.cepv` 的 `layout.positions`，刷新后恢复。
自定义位置有可点击的小标记，hover 立即提示「清除自定义位置」，点击即可重置该节点。
也可选中节点后在 popup 查看坐标，并用「重置位置」恢复单个节点。
「自动排列」清除全部位置覆盖并重新布局。Agent 修改查询与映射时应保留这些用户调整；
坐标属于呈现状态，不进入 `.cep` 知识模型。格式见 [保存布局](skills/cepheus/references/presentations.md#saved-layout)。

引用自动支持 hover / Tab 聚焦查看 info card，保留当前时间线选择。
点击固定 tooltip 后才显示关闭按钮，移开仍保留；点击卡片外部、关闭或 Escape 收起。
出现与收起有轻量 CSS 过渡，并尊重系统的减少动态效果设置。
项目只需在 `.cepv` 中注册一次类型默认卡片：

```cep
InfoCard 人物
  label: 名称
  summary: 简介
  details: [阵营经历, 相关回目]
  links: 参考链接
```

其他 presentation 自动沿用；runtime 按需查询当前对象的字段。
一个默认卡片文件可包含多个 `InfoCard TYPE`，与 `ViewModel` 分开存放。
若项目有 `cepheus/` 知识目录，默认卡片也放在该目录内，并遵守 `.cepignore`。
完整小说的配置在 [默认卡片.cepv](examples/三国演义/默认卡片.cepv)。
其中人物与地点各自注册字段映射；地点显示名称、简介、类别、相关回目与原文链接。

```text
.cep                   模型事实
.cepv                  ViewModel：选择 presentation、查询、字段映射、呈现状态
独立 InfoCard .cepv     按类型注册默认引用卡片
presentation / view    可复用布局与交互，由 runtime 提供
scene JSON             同一 model publication 上求值的 datasets + views
```

- [默认流程与 ViewModel 格式](skills/cepheus/references/presentations.md)
- [兼容 JSON 格式的 Schema](skills/cepheus/references/viewmodel.schema.json)
- [View 字段映射与开发接口](skills/cepheus/references/views.md)
- [高级 HTML 组合](skills/cepheus/references/html-presentations.md)

需要多视图组合或新交互时仍可编写分散的 HTML 文件，并通过 `--presentation FILE.html`
打开。例如 [关系星图](examples/三国演义/关系星图.html) 和
[旧组合示例](examples/三国/overview.presentation.html)。不指定文件时，`/` 是项目首页：
模型浏览器顶部有「模型 / 呈现」标签页，「呈现」列出全部 `.cepv`，默认停留在模型视图；
关系星图保留在 `/graph.html`。HTML 与 view JavaScript 是可信项目内容；compiler 不执行
它们。组件开发构建见 [ui/README.md](ui/README.md)。

## MCP

```sh
cepheus mcp --root /absolute/path/to/knowledge
```

服务使用 stdio newline-delimited JSON-RPC，stdout 仅输出协议消息，日志写入 stderr。
可用于支持 stdio MCP 的 agentic harness，例如配置：

```json
{
  "mcpServers": {
    "cepheus": {
      "command": "cepheus",
      "args": ["mcp", "--root", "/absolute/path/to/knowledge"]
    }
  }
}
```

也可将 command 换为编译后的绝对路径；不在 PATH 的 launcher 需要提供绝对路径。
外层注册格式取决于 harness。

| Tool | 作用 |
| --- | --- |
| `cepheus_status` | revision、记录数、编译状态与诊断 |
| `cepheus_describe` | types / properties / observed schema |
| `cepheus_query` | objects / relations / groups 查询 |
| `cepheus_get` | 按 ID 或 source/target 读取，支持来源 |
| `cepheus_neighbors` | 有向关系与群体成员邻域 |
| `cepheus_scene` | 求值 presentation spec，不执行网页代码 |
| `cepheus_guide` | 给 Agent 的模型、查询、信息呈现与 view authoring context |
| `cepheus_create` | 向已有类型追加一个条目，检查字段值形态并发布增量模型 |
| `cepheus_update` | 预览或写回定义属性，检查来源 hash 并发布增量模型 |

MCP 工具的文本结果同样默认 CEP，可传 `format:"json"` 选择 JSON。参数可使用结构化
JSON，或用一个 `input` 字符串传入完整 CEP/JSON 请求，runtime 自动识别格式。MCP 外层
仍使用 JSON-RPC。

## Agent skill

[skills/cepheus/SKILL.md](skills/cepheus/SKILL.md) 是与特定 harness 无关的 skill 包。
它以快速沟通、交换信息和对齐为目标，默认指导 Agent 理解极简 CEP、查询 runtime、
选择已有 presentation，只写一个 ViewModel。也包含模型编辑、查询与错误恢复说明。

```sh
cepheus skill --output /path/to/harness/skills/cepheus
cepheus guide --topic presentations
```

将完整 skill 文件夹放到 harness 的 skill 目录即可。没有 skill discovery 的 harness
可以将 `SKILL.md` 作为指令，或通过 CLI/MCP guide 取得相同 context。导出不会静默覆盖
修改过的文件；显式 `--force` 才会覆盖。属性编辑可直接调用 CLI/MCP update；新增条目用
create（类型须已存在，已有字段遵守观测值形态）；批量源文件编写继续使用 harness 的文件工具。

## HTTP API

地点卡片可注册 `map` 字段映射，自动显示紧凑地图；也可用 `presentation: map`
和 `places` selector 单独呈现。地图支持 OpenFreeMap 标准、浅色、彩色、深色和
3D 建筑视角，无需 API key；在线地图失败时回退到内置离线简图。
坐标、定位说明和来源保留在模型中。参见 [地图配置](skills/cepheus/references/views.md#map)
与 [三国地点示例](examples/三国演义/地点.cepv)。
地点卡片缺少坐标时，会在显示文字后异步搜索城市名称并缓存结果；同名歧义会提示补充地区。
默认使用 Photon，设置 `CEPHEUS_GEOCODER_URL=off` 可关闭，或配置自己的兼容服务。
`examples/map-styles/map.cepv` 使用帝国大厦演示视图切换和现代 3D 建筑；
地点卡片用 `map.style` 设置默认样式，独立地图用 `options.mapStyle`。

| Route | 作用 |
| --- | --- |
| `GET /` | 项目首页：模型浏览器，并列出项目内全部 `.cepv` |
| `GET /graph.html?project=.` | 关系星图 explorer |
| `GET /browser.html?project=.` | 条目、来源和字段结构，支持系统/浅色/深色与中英文 |
| `GET /api/presentations?project=.` | `.cepv` 目录：标题、presentation、有效性与原因 |
| `GET /api/browser?mode=items` | 分页条目；`mode=schema` 为字段统计，`mode=record&id=刘备` 为条目详情 |
| `GET /api/health` | 服务健康状态 |
| `GET /api/status` | 编译状态 |
| `GET /api/schema?section=schema&type=人物` | observed schema |
| `GET /api/graph` | 有向边、对象、独立群体、revision 和截断状态 |
| `POST /api/query` | body 为 query object |
| `POST /api/create` | CEP/JSON 新增条目；类型须已存在，检查已有字段值形态 |
| `POST /api/update` | CEP/JSON 定义更新；使用来源 hash 校验并写回 `.cep` |
| `POST /api/layout` | 按文件 revision 保存或清除 `.cepv` 节点位置 |
| `GET /api/scene?presentation=overview.presentation.html` | 一致 revision 的 scene |
| `GET /api/info?id=黄忠` | 按类型默认 view 读取引用对象的 info card scene |
| `GET /api/location?id=新野` | 缺坐标时按名称查找，返回带来源的派生位置 scene |

以上项目接口支持 `project` query parameter。Project HTML/JS/CSS/媒体通过 `/p/` 下的
项目 URL 提供；SDK 位于 `/cepheus/client.js`。默认只监听 `127.0.0.1`，可使用
`--address` 和 `--port` 配置；本地服务没有远程认证层。

模型浏览器的条目与结构切换位于列表标题旁，类型、来源和搜索控制查询范围。
搜索框在中文输入法选字期间暂停搜索与界面替换，确认文字后再筛选，并保留光标和选区。
条目搜索默认优先标识、名称和别名的精确匹配，其次是名称前缀/包含匹配，再到引用与正文。
相关度按全部结果计算后分页；新的搜索默认选中最佳匹配。手动列排序仍优先，可点
“按相关度”切回默认搜索顺序；`@名字` 也能搜索对应条目。
表格滚动时分批加载；选择类型后，自动显示非空覆盖率最高的 4 个字段及逐条值，
列名旁显示覆盖率。长值仅做预览，点击条目查看完整内容。
在“结构”中勾选字段，拖动或用上下箭头调整列顺序；点击条目表的列名切换升序、
降序和默认顺序。字段、列顺序与数据排序按项目和类型保存在浏览器 `localStorage`，
多个标签页同步，可用“恢复默认”清除当前类型的设置。
视图设置使用独立的版本化存储键，旧标签页不会覆盖新关联规则；旧字段选择会自动迁移。
选择类型后，在“结构”中点“＋ 关联字段”，可按其他类型的引用字段反查当前对象。
例如“阵营”关联“人物”的“阵营经历”。规则只保存在 `localStorage`；runtime 计算
人物列表或人数，支持按人数排序、点击人数查看匹配条目，不修改 `.cep`。
字段详情显示数值的平均值、中位数和范围，或常见值及频次；全部唯一时显示示例值。
统计由 runtime 从完整筛选范围计算，复用 CLI/MCP 的 `describe --section schema`。
保存 `.cep` 后，浏览器会随 runtime 发布自动刷新；主题和语言偏好保存在当前浏览器。
条目详情直接点击值或“修改”，原位置变为输入框；“＋ 字段”在属性区插入新字段。
行内保存或取消，Enter 保存单行值、Ctrl/⌘+Enter 保存多行值、Esc 取消，Shift+Enter
将单行文本展开为多行编辑。支持文本、数字、布尔、引用、列表、映射与 null。
修改已有字段时保留原值类型。新增字段只填名称和值，按 CEP 输入提示自动识别文字、
数字、布尔、null、引用、列表和映射；双引号可固定为文本。
列表和映射使用 CEP 语法。新增字段自动选择来源：沿用当前来源筛选，或使用条目主要属性
所在的定义。修改已有字段时使用该属性的来源；属性有多处定义时可选择写入来源。
保存复用 runtime update：校验通过后写回 `.cep`，保留注释、BOM 和换行；源文件发生
变化时拒绝旧版本写入。HTTP 更新仅接受本站请求，输入上限 64 KiB。
已有字段的行内编辑提供“删除”，通过 `unset` 移除属性，可用“撤销”恢复最近一次删除。
删除与撤销同样检查来源 hash；多处定义的字段需一起修改来源，不会只删除部分贡献。

## 验证

CLI 和 MCP 从 `Cargo.toml` 读取同一版本号。运行 Rust 和前端测试：

```sh
cargo test --locked
npm ci --prefix ui
npm test --prefix ui
```

浏览器端到端检查使用 release 可执行文件和 Playwright：

```sh
cargo build --locked --release
npm install --prefix target/browser-check --no-package-lock playwright@1.58.0
npx --prefix target/browser-check playwright install chromium
node tool/verify_browser_storage.mjs
node tool/verify_browser_editing.mjs
node tool/verify_browser_search.mjs
node tool/verify_reference_surfaces.mjs
```

自定义 view 还需要浏览器检查。内置 views 是轻量实现，不是大规模图布局引擎；scene
每 dataset 最大 200 条，整体最大 1 MiB，不是持久化历史快照。Exporter 当前只预留接口。

## 许可证

MIT，见 [LICENSE](LICENSE)。内置 views 用到的第三方代码及其许可证列在
[web/views/compiled/THIRD-PARTY-NOTICES.txt](web/views/compiled/THIRD-PARTY-NOTICES.txt)；
`examples/map-styles` 的底图数据来自 Natural Earth（公有领域），在线地图数据与署名由
OpenFreeMap、OpenMapTiles 与 OpenStreetMap 提供。
