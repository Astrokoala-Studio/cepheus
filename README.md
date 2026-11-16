# Cepheus

Cepheus 是一个“知识即程序”的 Dart runtime：`.cep` 源文件是唯一事实来源，runtime 在内存中编译对象、关系与群体，并对外提供查询、CLI、MCP 和 presentation web 服务。

这个仓库从 Crux2 的 `backend/lib/declarative` 独立出来，目标是让 Cepheus 不再依赖 Crux 应用壳。当前版本 0.3：核心 parser / store / query / runtime 已迁入；0.2 加入 `init` 脚手架、`.cepignore` 与版本单一来源，0.3 起知识源收进项目内的 `cepheus/` 目录。

## 安装 CLI

CLI 没有发布到 pub.dev（`publish_to: none`），所以只能从源码装。三种方式：

**编译为独立 exe（推荐）**

```powershell
dart compile exe bin\cepheus.dart -o %USERPROFILE%\.local\bin\cepheus.exe
```

产物约 7 MB，自带 Dart 运行时，不依赖 PATH 上的 `dart`，启动比 `dart run` 快。`%USERPROFILE%\.local\bin` 默认在 PATH 上，装完直接 `cepheus --version` 可用；改了代码要重新编译。

**pub 全局激活（路径源）**

```powershell
dart pub global activate --source path C:\Projects\cepheus
```

生成 `%LOCALAPPDATA%\Pub\Cache\bin\cepheus.bat`。注意该目录默认不在 PATH 上，需要自行添加或用全路径；好处是直接跑源码，改代码即时生效。

**薄 wrapper**

在任一 PATH 目录放 `cepheus.bat`：

```bat
@echo off
dart run C:\Projects\cepheus\bin\cepheus.dart %*
```

依赖 PATH 上的 `dart`，每次启动有 JIT 开销。

## 快速开始

```bash
dart pub get
dart run bin/cepheus.dart status --root examples --project 三国
```

示例项目包含 5 个 `.cep` 文件、10 条记录和 4 条有向关系。

## CLI

```bash
# 编译状态、revision、诊断
dart run bin/cepheus.dart status --root examples --project 三国

# NoSQL 风格查询
dart run bin/cepheus.dart query --root examples --project 三国 \
  --query '{"from":"objects","type":"人物","select":["$id","语言"]}'

# 观察数据 schema（presenceRate / coverageRate）
dart run bin/cepheus.dart describe --root examples --project 三国 \
  --section schema --type 人物

# 邻域探索
dart run bin/cepheus.dart neighbors --root examples --project 三国 \
  --ids 刘备 --depth 1
```

`--query` 也接受 `@path/to/query.json`。所有命令输出 JSON，`--json` 使用紧凑格式。退出码：参数/用法错误 64，模型与作用域错误 1（错误 JSON 打到 stderr）。

## 初始化项目

```bash
# 在根目录下新建一个项目
cepheus init --root ~/knowledge --project 三国

# 直接把目标目录本身当项目，之后查询用 --project .
cepheus init --root ~/knowledge/三国
cepheus status --root ~/knowledge/三国 --project .
```

已有项目想换新版说明书，跑 `cepheus upgrade`：

```bash
cepheus upgrade --root ~/knowledge/三国 --project .
```

它只重写 `SKILL.md`，不动 `.cep`、`.cepv`、`.cepignore`；`state` 返回 `created` / `updated` / `unchanged`。

生成三样东西：

| 路径 | 作用 |
| --- | --- |
| `.cepignore` | 编译发现规则，项目根一份 |
| `cepheus/示例.cep` | 知识目录里的最小示例，可直接删 |
| `agents/skills/cepheus/SKILL.md` | 给 agent 的技能说明（语法、硬规则、校验流程） |

约定：项目里一旦存在 `cepheus/` 目录，runtime 只编译该目录，刷新（每次 status / query 的按需 refresh）不会越出这里；`.cep` 放项目根不会被编译。没有 `cepheus/` 时退回扫描项目根，由 `.cepignore` 裁剪。目前没有常驻文件监听，编译状态是在每次查询时即时重算的。

技能目录跟随仓库既有约定：项目里已有 `.agents/`（如 Ashsong）就写 `.agents/skills/cepheus/SKILL.md`，否则写 `agents/skills/cepheus/SKILL.md`；两者都不会落到项目根。

技能放在 `agents/skills/` 而不是项目根，避免和知识源混在一起。已存在的文件默认跳过，`--force` 才覆盖；输出含 `created`、`skipped` 和 `next`（可直接粘贴的状态命令）。

## .cepignore

gitignore 风格的发现规则，只在项目根放一份：

- 路径都相对项目根书写（所以知识目录里的东西写作 `cepheus/drafts/`，或直接写 `drafts/` 也能匹配任意层级）
- 空行和 `#` 注释忽略
- 结尾带 `/` 只匹配目录，整棵子树都不编译、也不计入 `sourceCount`
- 含 `/` 的规则相对项目根锚定；不含 `/` 的规则匹配任意层级的名字
- 支持 `*`（单层）、`**`（跨层）、`?`（单字符）；不支持 `!` 反选
- `.git`、`.dart_tool`、`node_modules` 始终跳过，不用重复写

## MCP

MCP server 使用 stdio + newline-delimited JSON-RPC，stdout 只输出协议消息，日志走 stderr。

```bash
dart run bin/cepheus.dart mcp --root examples --project 三国
```

客户端配置示例：

```json
{
  "mcpServers": {
    "cepheus": {
      "command": "dart",
      "args": [
        "run",
        "/absolute/path/to/cepheus/bin/cepheus.dart",
        "mcp",
        "--root",
        "/absolute/path/to/cepheus/examples",
        "--project",
        "三国"
      ]
    }
  }
}
```

暴露的工具：

| Tool | 作用 |
| --- | --- |
| `cepheus_status` | revision、记录数、诊断 |
| `cepheus_describe` | types / properties / schema |
| `cepheus_query` | objects / relations / groups 查询 |
| `cepheus_get` | 按 ID 读取对象或关系 |
| `cepheus_neighbors` | 有向关系与群体成员邻域 |

所有工具都可以传 `project`，但只能访问 `--root` 以内的目录。

## Presentation web 服务

```bash
dart run bin/cepheus.dart serve --root examples --project 三国 --port 8787
# http://127.0.0.1:8787/
```

首版 `web/` 是一个零依赖的 3D 投影星图壳：节点光晕、直线关系、拖拽旋转、滚轮缩放、hover 卡片、点击聚焦直接邻居、顶部搜索、自动旋转开关。它直接消费 runtime 的 graph API，不把模型数据复制进前端。

HTTP API：

| Route | 说明 |
| --- | --- |
| `GET /api/health` | 服务健康状态 |
| `GET /api/status` | 编译状态与 revision |
| `GET /api/schema?section=schema&type=人物` | 字段覆盖率 |
| `GET /api/graph` | 节点 + 有向边 + revision |
| `POST /api/query` | 直接执行 model_query，body 为 query object |

未来 presentation 仍沿用 Crux2 已确认的分层：

```text
Spec (ViewModel)  ->  Scene (VM 求值结果)  ->  Renderer (View)
```

View 不查数据；VM 只写差异；Scene 与 Spec 共用同一 revision。`web/` 可以被替换为正式 Three.js / Svelte renderer，而不改 runtime、CLI 或 MCP。

## 版本号

`pubspec.yaml` 的 `version:` 是唯一事实来源；`lib/src/version.dart` 里的 `cepheusVersion` 常量由脚本从 pubspec 生成，`cepheus --version` 和 `cepheus version` 读的就是这个常量。

```bash
dart run tool/sync_version.dart          # 改完 pubspec 后同步常量
dart run tool/sync_version.dart --check  # 只校验，漂移则退出码 1
```

`tool/smoke.dart` 启动时也会校验两者一致，避免 `cepheus --version` 报出过期版本号。

## 界面资源

`serve` 会把 `web/` 里的页面、脚本、样式打进可执行文件，所以在任何目录下启动都能打开网页；磁盘上有 `web/` 时优先用磁盘（开发时改完刷新就能看到）。

```bash
dart run tool/bundle_web.dart   # 改完 web/ 后重新打包
```

`tool/smoke.dart` 会比较磁盘与内置副本，不一致就失败。启动时会打印 `shell: embedded` 或 `shell: <路径>`。

## 目录

```text
bin/cepheus.dart           CLI 入口
lib/src/core/              Cepheus parser / store / query / runtime
lib/src/project_host.dart  项目根目录授权与 runtime 缓存
lib/src/init.dart          `cepheus init` / `cepheus upgrade` 脚手架与说明书升级
lib/src/core/cepignore.dart .cepignore 规则解析
lib/src/cli.dart           status / query / describe / neighbors / init / serve / mcp
lib/src/mcp_server.dart    MCP stdio server
lib/src/presentation_server.dart  HTTP API + 静态网页
web/                       内置 presentation shell
examples/三国/             可编译示例
lib/src/version.dart       版本常量（由 pubspec 生成）
tool/smoke.dart            无测试框架的端到端冒烟检查
tool/sync_version.dart     把 pubspec 版本同步到 version.dart
```

## 验证

```bash
dart analyze
dart run tool/smoke.dart
dart run tool/sync_version.dart --check
```

## 当前边界

- 这是独立项目的首个可运行版本，尚未把 Crux2 的正式 `ConstellationView` Svelte renderer 迁入。
- web shell 的布局是确定性的轻量 3D 投影，不是大规模图布局算法；正式 view 迁移后再替换。
- 核心代码目前直接复制自 Crux2，后续可以把 `lib/src/core` 发布成 package，让 Crux2 反过来依赖 Cepheus。
- `.cepv` 只做编译期校验（对照当前模型查类型、属性、查询参数），`serve` 还不执行里面的查询。
