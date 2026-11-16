import 'dart:io';

import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'version.dart';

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

/// Refreshes the agent skill in an existing project.
///
/// Only `SKILL.md` is rewritten: `.cep`, `.cepv` and `.cepignore` are left
/// untouched, so upgrading the manual never edits the knowledge model.
Json runUpgrade(Directory root, {String? project}) {
  final directory = _projectDirectory(root, project);
  final skill = File(p.join(directory.path, _skillPath(directory)));
  final before = skill.existsSync() ? skill.readAsStringSync() : null;
  final state = before == null
      ? 'created'
      : before == _skillTemplate
          ? 'unchanged'
          : 'updated';
  if (state != 'unchanged') {
    skill.parent.createSync(recursive: true);
    skill.writeAsStringSync(_skillTemplate);
  }
  final rootPath = root.absolute.path;
  return {
    'root': rootPath,
    'directory': directory.absolute.path,
    'skill': p.relative(skill.path, from: rootPath).split(p.separator).join('/'),
    'state': state,
    'version': cepheusVersion,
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
  if (!p.equals(candidate, rootPath) && !p.isWithin(rootPath, candidate)) {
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
  认识: @张三
  身份: 同学
''';

const _skillTemplate = r'''---
name: cepheus
description: 用 Cepheus 写知识：.cep 写事实，.cepv 写呈现，query / neighbors 取关联。新增或修改知识、写呈现、或用 CLI / MCP 查询时使用。
---

# Cepheus 说明书

三句话：

- **事实**写在 `.cep` 里，一条一句。
- **关联**用 `query` 查一轮，用 `neighbors` 走一步。
- **呈现**写在 `.cepv` 里，说清查什么、走几步。

没有数据库，也没有可写的后端：改数据就是改文件。

**没有 schema。** 不用声明类型、字段、必填项：写了就存在，没写过就不存在。`describe` 只是统计"实际出现过哪些属性"，不是契约，别拿它当校验规则。

## 文件在哪

    .cepignore              编译发现规则（项目根一份）
    cepheus/*.cep           事实，任意子目录递归编译
    cepheus/*.cepv          呈现，只校验、不进模型
    .agents 或 agents 下的 skills/    说明书本身，不算知识数据

有 `cepheus/` 目录时只编译它；放在项目根的 `.cep` 不会被编译。

### 文件只是抽屉，不是分类

- `.cep` 文件不产生"文件夹分类"：ID 是全项目唯一的，同一个 ID 写在两个文件里会合并成一条记录。
- 所以"写进 `战斗概念.cep`"**不等于**"它是战斗类的"。文件名不给任何东西分类。
- 分文件只有一个理由：好找、好改。一个文件几百条了就拆开，按"以后会一起改"来拆。
- 要分类，用类型（`规则 单人单角色`）、属性（`属于: @暗歌`）、标签（`标签: [战斗, 空间]`）、引用。
- 不要按"概念 / 规则 / 流程"这种大词分文件，更不要拿文件名当分类名去筛东西。

## 一、写事实

一条事实一行，`类型 ID`。类型回答"这是什么"：`人物`、`战役`、`系统`、`规则`、`概念`。性质不同的东西用不同类型；性质相同的，别按归属再切一刀。

    战役 官渡之战
      时间: "公元 200 年"
      属于: @系统_战役

### 起名字

- 名字只写"这是什么"：`单人单角色`、`官渡之战`、`暗歌`。
- **别把类型、分类拼进名字。** `规则_产品_单人单角色` 是把三层信息焊成一个字符串：改一次分类要动一堆名字，读的人还得自己拆。分类交给类型、属性、标签、引用去说。
- **属性和 ID 都要说人话。** 属性名就是句子里的动词：「属于」「参与」「约束」「来源」。
- **不要用「关系」这种糊词当属性名。** 一个箱子写着"关系"，里面装的是"属于"还是"参与"，只能靠猜。
- 同一个意思只用一个名字。别一半写「所属」、一半写「属于」。
- 名字里不要加空格、括号、标点，也别拿点号当下级分隔。
- ID 是全项目唯一的钥匙，两个东西重名会撞成一条记录。真撞了，给其中一个起更具体的名字（`战斗规则` / `战斗系统`），别在前面加类型前缀。

### 表达关联

两个东西有关系，就写带名字的引用属性：

    系统 战斗节奏
      属于: @暗歌
      约束: @连续空间实时战斗
      标签: [战斗, 空间]

引用就是指向：这个属性的值是这个对象。

分类有四条路，都不用写进名字：类型（`规则 单人单角色`）、属性（`属于: @暗歌`）、标签（`标签: [战斗, 空间]`）、引用（`约束: @连续空间实时战斗`）。

### 类型不是分类

- 类型说"这是什么"（人物、规则、概念），分类说"它归谁管"（归哪个系统、哪个产品）。
- **别拿类型去切分类。** `战斗概念`、`构筑概念` 是同一类东西按归属切成两个类型：归属一变要动一堆抬头，"所有概念"也查不到了。
- 归属写在属性里：`属于: @战斗系统`。一个东西可以属于好几个，改一处就改完。
- 只有性质真的不同（规则和概念不是一类东西），才用两个类型。

**不要写 `关系` 块。** 那种写法把所有关系塞进一个没名字的块里，语义只能靠读代码猜，是上一版模型变乱的主要原因。语法还留着它（为了读旧文件），新内容不要用。

例外：群体（`关系 名字 [@A, @B]`）仍然使用这个关键字——它表达"一组东西"，不是"A 指向 B"。

### 一条一句

- 一条事实只写一件事；长段落写进 `说明: |` 的块文本里
- 还没定的、有争议的，把状态写出来，不要混进已经确定的句子

## 二、取关联

要谁的关联，分两步：

1. 查对象：`{"from":"objects","type":"战役"}`
2. 走一步：`cepheus neighbors --ids 官渡之战 --depth 1`

- 走一步会把挨着的对象一起拉进来，两个方向都走
- 还不够就 `--depth 2`、`3`，最多 3
- 查出来 0 条不算错
- **走几步、查哪些，由你判断。** 先把用户问的那层拿全；觉得够了就交，不够再走一步。他后来追问，再补一轮

**不用手写反向引用。** 谁引用了谁，系统自己算得出来：它同时记着"我指向谁"和"谁指向我"。所以写一遍就够——从 A 能摸到 B，从 B 也能摸到 A。

手写两遍不是"更保险"，而是多出一条重复记录：两边各一份属性，改了一边就悄悄不一致。

## 三、写呈现（.cepv）

呈现文件只说"查什么、走几步"，不写事实。

    呈现 官渡之战
      查:
        参战者:
          from: objects
          type: 人物
      走一步: 1
      画: "官渡之战：谁参与了"

规则：

- `查` 写成映射（每个键一个查询）或列表，每项都是查询对象；查询只认 `from`、`type`、`where`、`select`、`sort`、`aggregate`
- `走一步` 可选，取值 0–3：从这个查询查出来的东西往外再摸一圈，把直接挨着它的对象一起带进来（`0` 只留查出来的，`2` 连"他们的熟人"也带进来）
- `画` 可选，自由文本，写这份呈现想先说清什么；现在还没有渲染器解释它
- 同一话题续写同一份，换话题新开一份，按话题命名（`官渡之战.cepv`）

**现在能到哪一步**：compile 会校验 `.cepv`（结构对不对），但 `serve` 还不会执行里面的查询、也不会把结果摆出来。

## 四、校验与修复

    cepheus status    --root <项目根> --project .
    cepheus query     --root <项目根> --query '{"from":"objects","type":"战役","select":["$id"]}'
    cepheus neighbors --root <项目根> --ids 官渡之战 --depth 1
    cepheus describe  --root <项目根> --section types
    cepheus upgrade   --root <项目根> --project .

- `status` 给 `indexState`、`revision`、`recordCount`、`sourceCount`、`specCount`、`specIndexState` 和 `diagnostics`
- 有诊断就逐条读 `code`、`message`、`path`、`context.line`、`hint`；`hint` 里常常直接给出"最像的名字"
- `indexState: ready` 表示事实编译通过；`specIndexState: error` 表示某份呈现坏了
- **模型会改，老 cepv 会坏。** 这是正常的：改完模型跑一次 `status`，照着诊断一份份修
- 说明书自己也会更新：跑 `cepheus upgrade` 只重写这份 `SKILL.md`，不碰 `.cep`、`.cepv`；`state` 会是 `created` / `updated` / `unchanged`

## 附录：语法

### 顶层

    类型 ID
      属性: 值

- 类型和 ID 必须是标识符：Unicode XID_Start 开头，其余字符属 XID_Continue；不能含空格、连字符、点号、冒号
- 同一 ID 可以在多个文件里重复声明，属性跨文件合并；同一文件内重复属性报 `E_DUPLICATE_PROPERTY`
- 整个文件只能用一个缩进单位（一个 tab、2 空格或 4 空格）；混用或兄弟不对齐会报错
- 冒号必须半角 `:`；值嵌套不超过 32 层

### 值

| 写法 | 含义 | 注意 |
| --- | --- | --- |
| `文本` | 裸字符串 | 以数字开头的会被当数字，要加引号 |
| `"文本"` | JSON 字符串 | 可含空格和冒号，内部引号用 `\"` |
| `42` / `1.5` | 数字 | 必须是合法 JSON 数字 |
| `true` / `false` / `null` | 布尔与空 | 只有这三个小写字面量 |
| `@刘备` | 引用对象 | 目标必须在项目里存在，否则报 `E_UNRESOLVED_REF` |
| `[a, b]` | 行内列表 | 不能有空成员 |
| 缩进 `- 项` | 块列表 | `-` 与内容至少一层缩进 |
| 空值 + 缩进 | 映射 | `键:` 后换行再缩进 |
| `\|` + 缩进 | 块文本 | 保留换行，末尾补一个换行 |

### 群体

    关系 结拜兄弟
      [@刘备, @关羽, @张飞]

`关系 名字` 后面紧跟一行成员列表，成员写进 `成员` 属性。群体没有 `关系` 块。

### 旧写法的 `关系` 块（不推荐）

    人物 刘备
      关系
        @关羽
          好感度: 100

只为读旧文件而保留：一个对象最多一个块，块内不能重复 `@同一目标`，属性写在 `@目标` 的下一层。新内容改用带名字的引用属性。

## 落笔前自查

- [ ] 每条事实只写一件事，属性名说人话
- [ ] 没拿类型当分类（同一类东西没按归属拆成两个类型）
- [ ] 没用 `关系` 块（群体除外）
- [ ] 缩进单位一致，冒号全是半角
- [ ] 没有重复属性
- [ ] 引用过的 `@ID` 真的存在
- [ ] 呈现只写"查什么、走几步"，没把事实写进去
''';
