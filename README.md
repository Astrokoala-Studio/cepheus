# Cepheus

[简体中文](README.zh-CN.md) · [CI](https://github.com/Astrokoala-Studio/cepheus/actions/workflows/ci.yml)

Cepheus compiles business rules and facts from plain-text files into a queryable model. Review the workflow in a browser while your AI agent queries the same model through the CLI or MCP.

| Problem | How Cepheus helps |
| --- | --- |
| Business decisions an AI fills in are hard to spot in a long spec. | Write decision points and branches as `.cep` facts. Review the flow before implementation, including what happens when a check fails. |
| Requirements and diagrams drift after edits. | A `.cepv` view queries the compiled facts. Editing a workflow branch updates the open diagram, and conflicting values for the same field produce a diagnostic with both source locations. |
| Rebuilding a diagram costs generation tokens on every revision. | A short view binding selects the data. The built-in renderer handles layout, arrows, and interaction. Custom pages can subscribe to the same model. |

## Token counts

The return-and-refund example compares Markdown and standalone HTML with runnable Cepheus facts and a built-in flow view.

| Source text | Markdown and standalone HTML | CEP and CEPV |
| --- | ---: | ---: |
| Requirements or facts | 833 | 414 |
| Diagram or view binding | 1,147 | 58 |
| **Both files in the next prompt** | **1,980** | **472** |

Including both files in the next prompt takes **76% fewer tokens** in this example. Counts use `cl100k_base`. The Markdown includes extra acceptance criteria. The table uses the current runnable binding (58 tokens) and the original benchmark used 52. [Pinned benchmark files and counter](https://github.com/Astrokoala-Studio/cepheus/tree/fb2406cf8f221e6dac91bbb16df74fef7d533d74/pitch-video-v3/benchmark) · [Runnable facts](examples/returns/return-flow.cep) · [Runnable view binding](examples/returns/return-flow.cepv)

## Install

The installers verify the archive against the selected release’s `SHA256SUMS` and install it for the current user. Checksummed native packages start at v1.0.0. Use the source install below while the latest release is still 0.x.

**Linux x86-64 (glibc), Apple Silicon macOS, and HarmonyOS PC ARM64**

```sh
curl -fsSL https://raw.githubusercontent.com/Astrokoala-Studio/cepheus/main/install.sh | sh
```

The default directory is `$HOME/.local/bin`. If needed, add `export PATH="$HOME/.local/bin:$PATH"` to your shell configuration and run it in the current terminal. On HarmonyOS PC, the installer selects the enterprise-signed package. Set `CEPHEUS_PLATFORM=harmonyos-pc-arm64` explicitly if platform detection fails.

**Windows x64** in PowerShell

```powershell
$installer = Join-Path $env:TEMP 'cepheus-install.ps1'
Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/Astrokoala-Studio/cepheus/main/install.ps1' -OutFile $installer
powershell -NoProfile -ExecutionPolicy Bypass -File $installer
```

The default directory is `%LOCALAPPDATA%\Cepheus\bin`. Open a new terminal after installation.

On either installer, set `CEPHEUS_VERSION` to pin a published release or `CEPHEUS_INSTALL_DIR` to choose the target directory. Check the install with `cepheus --version`. For manual installation, download your platform archive and `SHA256SUMS`, verify and extract the archive, then add the executable’s directory to PATH. [GitHub Releases](https://github.com/Astrokoala-Studio/cepheus/releases)

### Install from source

With Rust and Cargo installed through rustup, run the following on Linux, macOS, or Windows.

```sh
git clone https://github.com/Astrokoala-Studio/cepheus.git
cd cepheus
cargo install --locked --path .
```

## Try the demo

From the repository root, serve the return-and-refund model and open the first local URL printed in the terminal. The diagram shows how passing or failing inspection changes the outcome. If you used an installer, clone the repository first to get the examples.

```sh
cepheus serve --root examples/returns --viewmodel return-flow.cepv
```

Open the refund project in Home to explore the eleven view templates or the searchable register of process steps. The swimlanes show who can release a refund, the handoff diagram shows which systems exchange work, and the schedule shows when integration tasks overlap.

```sh
cepheus serve --root examples/退货退款
```

Each template can be copied into another project and bound to its fields. [Template selection guide](skills/cepheus/references/presentations.md#reusable-view-templates) · [Runnable refund views](examples/退货退款/)

The architecture map reads the same kind of facts as typed component cards inside layer boundaries. Open the Chinese example, or start from the English template:

```sh
cepheus serve --root examples/架构图 --viewmodel 运行时架构.cepv
```

[Preview](docs/diagram-preview.png) · [Dark theme](docs/diagram-dark.png) · [Authoring guide](skills/cepheus/references/diagrams.md)

[Example files](examples/returns/) · [Diagram preview](docs/returns-inspection.png) · [Runtime and developer guide (Chinese)](docs/runtime.md) · [MIT license](LICENSE) · [Third-party notices](web/views/compiled/THIRD-PARTY-NOTICES.txt)
