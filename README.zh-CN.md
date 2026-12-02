# Cepheus

[English](README.md)

Cepheus 把业务规则编译成可查询的模型。你在浏览器里核对流程，AI 通过 CLI 或 MCP 读取同一份事实。

| 痛点 | Cepheus 怎么解决 |
| --- | --- |
| AI 替你补上了需求里没说的决定 | 开工前先看流程图，检查关键步骤和分支，例如退款是否排在质检通过之后。 |
| 文档、HTML 图和旧规则改出了不同版本 | 视图从模型读取事实。同一对象的同一字段出现不一致的值时，编译会报错并指出两个来源。 |
| 每次改流程都要重画图、改页面 | 用简短的绑定调用内置视图，或编写订阅模型的自定义视图。修改事实后，打开的视图会随模型更新。 |

## Token 用量对比

使用 `cl100k_base` 统计七天无理由退货样例。

| 内容 | Markdown + HTML | CEP + CEPV |
| --- | ---: | ---: |
| 需求 / 事实 | 833 tokens | 414 tokens |
| HTML 流程图 / 内置流程图绑定 | 1,147 tokens | 58 tokens |
| 下一轮将两份文件读入上下文 | 1,980 tokens | 472 tokens |

这个示例的上下文用量减少了 **76%**。Markdown 多写了几条验收条件。右列按当前可运行的绑定计数，原演示的绑定为 52 tokens。[原始对照文件、计数脚本与结果](https://github.com/Astrokoala-Studio/cepheus/tree/fb2406cf8f221e6dac91bbb16df74fef7d533d74/pitch-video-v3/benchmark) · [运行用 CEPV 绑定](examples/returns/return-flow.cepv)

## 安装

脚本从 GitHub Releases 下载匹配的平台包，使用同版 `SHA256SUMS` 校验后安装到当前用户目录。如果最新正式版仍为 0.x，可先从源码安装 Rust 版。

**Linux x86-64（glibc）、Apple Silicon macOS、鸿蒙 PC ARM64**

```sh
curl -fsSL https://raw.githubusercontent.com/Astrokoala-Studio/cepheus/main/install.sh | sh
```

**Windows x64（PowerShell）**

```powershell
$installer = Join-Path $env:TEMP 'cepheus-install.ps1'
Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/Astrokoala-Studio/cepheus/main/install.ps1' -OutFile $installer
powershell -NoProfile -ExecutionPolicy Bypass -File $installer
```

Shell 默认装到 `$HOME/.local/bin`。找不到命令时，运行 `export PATH="$HOME/.local/bin:$PATH"`，并把这行加入 shell 配置。Windows 默认装到 `%LOCALAPPDATA%\Cepheus\bin`，安装后重新打开终端。运行 `cepheus --version` 检查安装。

可用 `CEPHEUS_VERSION` 指定已发布的标签，或用 `CEPHEUS_INSTALL_DIR` 指定安装目录。鸿蒙安装器选取企业签名的正式包。系统未被自动识别时，可设置 `CEPHEUS_PLATFORM=harmonyos-pc-arm64`。[Shell 脚本](install.sh) · [PowerShell 脚本](install.ps1)

**手动安装**可下载平台压缩包，解压并将 `cepheus`（Windows 为 `cepheus.exe`）所在目录加入 PATH。[GitHub Releases](https://github.com/Astrokoala-Studio/cepheus/releases)

**从源码安装**需要 Rust 和 Cargo。已有仓库可直接运行最后一行。

```sh
git clone https://github.com/Astrokoala-Studio/cepheus.git
cd cepheus
cargo install --locked --path .
```

## 运行退货示例

在仓库根目录运行，并打开终端打印的地址。图中可以看到仓库收货后进入质检，以及通过和不通过的两条分支。

```sh
cepheus serve --root examples/returns --viewmodel return-flow.cepv
```

打开退货项目的 Home，可以选择十种视图模板，也可以在环节清单里核对每条记录。职责泳道展示谁决定放行退款，交接图展示哪些系统传递工作，甘特图展示哪些联调任务的日期重叠。

```sh
cepheus serve --root examples/退货退款
```

每个模板都能单独复制，绑定到自己项目里的字段。[按使用场景选择模板](skills/cepheus/templates/views/README.md) · [退货退款视图示例](examples/退货退款/)

[退货示例](examples/returns/) · [流程图预览](docs/returns-inspection.png) · [CLI、MCP 与 HTTP 手册](docs/runtime.md) · [MIT 许可证](LICENSE) · [第三方组件声明](web/views/compiled/THIRD-PARTY-NOTICES.txt)
