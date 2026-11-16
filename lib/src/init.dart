import 'dart:io';

import 'package:path/path.dart' as p;

import 'core/parser.dart';

/// Scaffolds a Cepheus project directory.
///
/// Writes three things a new project needs before an agent can work on it:
/// `.cepignore` at the project root, a parse-clean starter `.cep`, and the
/// agent skill under a `skills/` directory (the skill is kept out of the
/// project root on purpose, so knowledge sources stay uncluttered).
///
/// Skill placement follows the repository convention: when `<project>/.agents`
/// already exists (as Ashsong keeps it), the skill goes to
/// `.agents/skills/cepheus/SKILL.md`; otherwise `agents/skills/cepheus/SKILL.md`.
///
/// Existing files are preserved unless [force] is set.
Json runInit(Directory root, {String? project, bool force = false}) {
  final directory = _projectDirectory(root, project);
  directory.createSync(recursive: true);
  final created = <String>[], skipped = <String>[];
  for (final entry in _scaffold(directory).entries) {
    final file = File(p.join(directory.path, entry.key));
    if (file.existsSync() && !force) {
      skipped.add(entry.key);
      continue;
    }
    file.parent.createSync(recursive: true);
    file.writeAsStringSync(entry.value);
    created.add(entry.key);
  }
  final target = directory.absolute.path;
  final rootPath = root.absolute.path;
  final scoped = p.equals(target, rootPath);
  final projectName = scoped
      ? '.'
      : p.relative(target, from: rootPath).split(p.separator).join('/');
  return {
    'root': rootPath,
    'directory': target,
    'project': projectName,
    'created': created,
    'skipped': skipped,
    'next': scoped
        ? 'cepheus status --root "$target" --project .'
        : 'cepheus status --root "$rootPath" --project "$projectName"',
  };
}

Directory _projectDirectory(Directory root, String? project) {
  final name = project?.trim();
  if (name == null || name.isEmpty) return root;
  if (p.isAbsolute(name)) {
    throw ModelError('PROJECT_SCOPE', 'Project must be a relative name.', {
      'project': name,
    });
  }
  final rootPath = p.normalize(p.absolute(root.path));
  final candidate = p.normalize(p.join(rootPath, name));
  if (!p.isWithin(rootPath, candidate)) {
    throw ModelError('PROJECT_SCOPE', 'Project must stay inside the root.', {
      'root': rootPath,
      'project': candidate,
    });
  }
  return Directory(candidate);
}

Map<String, String> _scaffold(Directory directory) => {
      '.cepignore': _ignoreTemplate,
      'cepheus/示例.cep': _starterTemplate,
      _skillPath(directory): _skillTemplate,
    };

/// `.agents/skills/...` when the repository already keeps skills there, else
/// `agents/skills/...`. The skill never lands at the project root.
String _skillPath(Directory directory) {
  final local = Directory(p.join(directory.path, '.agents'));
  return local.existsSync()
      ? '.agents/skills/cepheus/SKILL.md'
      : 'agents/skills/cepheus/SKILL.md';
}

const _ignoreTemplate = r'''# Cepheus 忽略规则：这里的路径不参与编译，也不计入 status 的 sourceCount。
#
# 写法接近 gitignore：
#   - 空行和 # 注释忽略
#   - 结尾带 / 只匹配目录，整棵子树都不编译
#   - 含 / 的规则相对项目根锚定；不含 / 的规则匹配任意层级的名字
#   - 支持 *  **  ?；不支持 ! 反选
#
# .git / .dart_tool / node_modules 始终被跳过，不用在这里重复。

drafts/
archive/
*.bak.cep
~*
.obsidian/
''';

const _starterTemplate = r'''# Cepheus 示例：改这个文件，或直接删掉。
# 知识源都放在 cepheus/ 下；项目根目录里的 .cep 不参与编译。
# 校验：cepheus status --root <项目根> --project <项目名>

人物 张三
  语言: 汉语
  简介: |
    这是一段块文本。
    块文本的每一行都比属性再多缩进一层。

人物 李四
  关系
    @张三
      身份: 同学

关系 同学会
  [@张三, @李四]
''';

const _skillTemplate = r'''---
name: cepheus
description: 在这个 Cepheus 知识项目里编写、校验和查询 .cep 文件。新增或修改知识记录、关系、群体，或用 CLI / MCP 查询项目内容时使用。
---

# Cepheus 项目技能

## 这个项目是什么

`.cep` 源文件是唯一事实来源。没有数据库、没有可写的后端：runtime 启动时把源文件编译进内存（对象、有向关系、群体），查询走内存。**改数据就是改文件**，不要假设存在持久化的 API。

## 目录约定

    .cepignore                        编译发现规则（项目根这一份）
    cepheus/*.cep                     知识源文件，任意子目录递归编译
    .agents 或 agents 下的 skills/    本技能说明，不属于知识数据

存在 `cepheus/` 目录时 runtime 只编译该目录，发现不会越出这里；放在项目根的 `.cep` 不会被编译，要生效就移进 `cepheus/`。

## 语法

### 顶层声明

一行一个声明，`类型 ID` 两段用空白分隔：

    人物 刘备
      字: 玄德
      语言: 汉语

- 类型和 ID 必须是标识符：Unicode XID_Start 开头，其余字符属 XID_Continue；不能含空格、连字符、点号、冒号
- `关系` 是保留类型名，用来声明群体
- 同一 ID 可以在多个文件里重复声明，属性跨文件合并
- 同一文件内重复声明同一属性会报 `E_DUPLICATE_PROPERTY`

### 缩进

- 整个文件只能用一个缩进单位：一个 tab、2 个空格或 4 个空格
- tab 和空格混用、兄弟节点不对齐都会报错
- 值嵌套不超过 32 层

### 属性

    key: value

- 冒号必须是半角 `:`，全角 `：` 会按「需要 ASCII 冒号」报错
- 属性名含标点时用 JSON 双引号包起来：`"外部 ID": x`

### 值的写法

| 写法 | 含义 | 注意 |
| --- | --- | --- |
| `文本` | 裸字符串 | 以数字开头的文本会被当作数字解析，必须加引号 |
| `"文本"` | JSON 字符串 | 可含空格和冒号，内部引号用 `\"` 转义 |
| `42` / `1.5` / `-2e3` | 数字 | 必须是合法 JSON 数字，超出安全整数范围会报错 |
| `true` / `false` / `null` | 布尔与空值 | 仅这三个小写字面量 |
| `@刘备` | 引用其它对象 | 目标 ID 必须在项目内声明，否则产生诊断 |
| `[a, b]` | 行内列表 | 不能有空成员；元素可以是任意值 |
| 缩进 `- 项` | 块列表 | `-` 与内容至少要有一层缩进 |
| 缩进 `键: 值` | 映射 | 空值后换行缩进即为映射 |
| `|` 换行缩进 | 块文本 | 保留换行，末尾自动补一个换行符 |

块文本示例（`|` 后所有内容比属性再缩进一层，空的尾行会被去掉）：

    人物 关羽
      简介: |
        第一段。
        第二段。

### 关系（有向边）

对象下面最多一个 `关系` 块，`@目标` 可以再挂属性：

    人物 刘备
      关系
        @关羽
          好感度: 100
          身份: 结拜兄弟

- 一个对象只能有一个 `关系` 块
- 同一块里不能重复写 `@同一目标`，会报 `E_DUPLICATE_TARGET`
- 关系属性必须写在 `@目标` 的下一层缩进

### 群体

    关系 结拜兄弟
      [@刘备, @关羽, @张飞]

`关系 名字` 声明群体，紧跟一行 `[...]` 成员列表，成员会写进 `成员` 属性。群体没有 `关系` 块，成员属性之外用普通属性描述。

## 落笔前自查

- [ ] 整个文件的缩进单位一致
- [ ] 冒号全是半角 `:`
- [ ] 没有重复属性、没有重复 `@目标`
- [ ] 数字开头的文本都加了引号
- [ ] 引用的 `@ID` 在项目里有定义
- [ ] 新文件放在未被 `.cepignore` 忽略的目录里

## 校验与查询

    cepheus status    --root <项目根> --project <名>
    cepheus describe  --root <项目根> --section schema --type 人物
    cepheus query     --root <项目根> --query '{"from":"objects","type":"人物","select":["$id"]}'
    cepheus neighbors --root <项目根> --ids 刘备 --depth 1

- 所有命令输出 JSON，`--json` 用紧凑格式
- `status` 返回 `indexState`、`revision`、`recordCount`、`sourceCount`、`quantity` 与 `diagnostics`
- `diagnosticCount > 0` 时读 `diagnostics[].message`，再按 `context.text` 和 `line` / `column` 定位
- 查询的 `from` 取 `objects`、`relations`、`groups` 三种
- `describe` 的 `section` 取 `types`、`properties`、`schema`

## MCP

宿主若已配置 Cepheus MCP 服务器，可用工具：`cepheus_status`、`cepheus_describe`、`cepheus_query`、`cepheus_get`、`cepheus_neighbors`。这些工具只读；写入永远通过编辑 `.cep` 文件完成。

## .cepignore

只在项目根放一份，规则含义见文件头部注释。被忽略的目录整棵不编译，也不会出现在 `sourceCount` 里。不要用它长期藏「有语法错误的文件」，那只适合草稿和归档。
''';
