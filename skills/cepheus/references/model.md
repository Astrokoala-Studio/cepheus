# Cepheus model syntax

Files are UTF-8 `.cep`. Discovery is recursive within the selected project,
respecting `.cepignore` and excluding build and dependency directories such as `.git`, `target`, and `node_modules`;
source links are not followed.
The model has objects, directed relations, and groups. Authoring needs no
declared field schema and there is no executable expression language; writes
derive a conservative value-kind contract from existing object records (see
[Create a definition](#create-a-definition)).

Presentation ViewModels use the same syntax in `.cepv` files, beginning with
`ViewModel NAME`. They are compiled separately and never enter this fact model.

## Discovery and .cepignore

When the selected project contains a `cepheus/` directory, automatic discovery
is limited to that subtree. Keep facts and default InfoCard registrations there.
Root `.cepignore` rules still apply. Projects without it retain recursive
project-wide discovery. Explicit ViewModel paths remain relative to the project
root, for example `--viewmodel cepheus/answer.cepv`.

Place UTF-8 `.cepignore` files in the selected project root or its subdirectories.
Patterns use gitignore syntax: comments (`#`), `*`, `?`, character classes,
`**`, trailing `/` for directories, leading `/` to anchor at that ignore file,
and `!` to reinclude. Later matches win; deeper files override inherited rules.
Escape a leading `#` or `!`, or literal spaces, with a backslash. Unescaped
trailing spaces are discarded. Matching is case-sensitive. An excluded directory
is not traversed: reinclude its parents before trying to reinclude a child.

```gitignore
# Relative to this .cepignore; prune example models and their type defaults.
/examples/
drafts/**
!drafts/approved.cep
```

Rules affect recursive `.cep` discovery and automatic `InfoCard` discovery in
`.cepv`. Explicitly requested ViewModels and assets remain addressable. Rules
are reread on every refresh; excluded sources are removed from the next valid
publication. If a remaining fact references an excluded object, normal reference
validation retains the last good model and reports staleness.

The selected project is the ignore boundary. `--root examples/三国演义` or
`--root . --project examples/三国演义` loads that project without reading a
repository-level `.cepignore` outside it. No Git installation is needed.

## Declarations

```cep
人物 刘备
  字: 玄德
  语言: 汉语
  年龄: 42
  已确认: true
  简介: |
    A narrative can span lines.
    Keep facts in the model rather than only in a presentation.
  阵营: @蜀汉
  标签: [创始人, "42 years"]
  联系方式:
    城市: 成都
    "external.url": "https://example.org"
  关系
    @关羽
      身份: 结拜兄弟

人物 关羽

阵营 蜀汉

关系 结拜兄弟
  [@刘备, @关羽]
```

The values above demonstrate syntax, not historical claims. Values are text,
finite numbers, booleans, null, lists, mappings, and `@ID` references. Quote text
beginning with a number; quoted strings follow JSON escaping. Empty mappings are
`{}`. Lists can also use indented `- value` entries. Comments occupy a complete
line beginning with `#`. Inline comments are not supported. Use ASCII `:`.

Indent with consistent two spaces, four spaces, or tabs within a file. IDs and
categories are Unicode identifiers normalized to NFC; punctuation in property
names requires JSON quotes. Object IDs are project-wide, independent of filenames.

## Merge and references

The same category and ID can appear in multiple files. Different fields combine;
identical field values agree and retain all sources. Different values fail
compilation. Maps and lists are whole values, with no implicit deep merge or append.
All declarations for one ID must have the same category.

An object-local `关系` block creates directed edges identified by `(source, target)`.
An edge may have arbitrary properties; repeating endpoints in different files
contributes to the same edge. The reverse edge is independent. Top-level `关系 ID`
creates a group with at least two distinct object members. It does not create
pairwise edges. Edges and group members must target objects; ordinary property
references may target objects or groups.

Missing references, conflicts, or syntax errors prevent a new project publication.
The resident runtime retains its last valid publication and reports staleness.
Only changed source files are reparsed. Resident MCP/web hosts and ModelWorker
watch included directories for `.cep` creation, edits, deletion and renames,
including files in newly created directories. `.cepignore` edits also reconcile
the source set. Ignored content does not trigger compilation. Saves are debounced
for 150 ms; compilation happens without a query, and only valid changes publish.
The runtime also reconciles every 5 seconds and before queries to recover missed
events. Native subscriptions are scoped to included directories, with periodic
reconciliation for unsupported watches or directories beyond the 4,096-watch
limit. `status.watcher` reports watcher activity and its latest background revision.
Single-shot CLI commands discover and hash on demand without starting a watcher.
Restarting rebuilds the model from the files; there is no persistent DB.

Current bounds: 4,096 source files, 1 MiB per file, 32 MiB total source, 100,000
records, and value nesting up to 32. These are operational limits, not a claim
that every presentation should load the whole project.

```sh
cepheus status --root /path/to/project
cepheus validate --root /path/to/project
```

Status and validation exit nonzero for invalid source. Diagnostics contain paths,
source hashes, line/column and UTF-16 ranges, excerpts, and repair hints.

## Create a definition

Use CLI `create --input @request.txt`, MCP `cepheus_create`, or HTTP
`POST /api/create` to add one object to an existing category. The category set is
closed: `type` must already have at least one object record. Fields are open: a
path never observed on that category may be introduced. A path that already
exists keeps the value kinds observed on the category; `null` is always allowed
and adds no type evidence.

```cep
Create 人物
  id: 关羽
  set:
    字: 云长
    阵营: @蜀汉
```

JSON and structured MCP arguments use
`{"type":"人物","id":"关羽","set":{"字":"云长"}}`; a reference is
`{"$ref":"蜀汉"}` rather than the `@蜀汉` CEP shorthand. The declaration is
appended to a discovered `.cep` source: by default the file declaring most
records of the category, or the optional `source` when supplied. Only discovered
project files are writable. The write takes the same project lock, validates an
isolated store, and publishes a new revision; `preview` returns the declaration
and hashes without writing.

Fields added this way join the category's contract for later creates and updates.
Existing references also fix the target category when that evidence is complete;
lists check observed item kinds. A conflicting value is rejected with
`FIELD_TYPE_MISMATCH`.

## Update a definition

Use CLI `update --input @change.txt` or MCP `cepheus_update` to edit properties on
an existing definition. Inputs detect CEP/JSON automatically; output defaults to
CEP. `set` adds or replaces complete field values; `unset` removes fields and
differs from setting null. Maps and lists are replaced as complete values.
`set` may add a field, but it cannot change the observed value kind of an
existing object field.

```cep
Update 曹操
  set:
    字: 孟德
    阵营: @魏
  unset: [旧字段]
  preview: true
```

The header supplies `target`. JSON or a bare mapping uses `target:"曹操"`.
Relations use `target:{source:"曹操",target:"袁绍"}`; group IDs also work.
CLI `--dry-run` sets `preview:true`. Preview validates the candidate and returns
its source path, declaration line, current `sourceHash`, proposed `nextSourceHash`
and changed field names without changing facts or publication.

To write, omit preview and supply `expectedSourceHash` from preview or a sourced
read. A commit returns the new `sourceHash`, `previousSourceHash` and model
revision. A stale hash rejects the write; read/preview again before retrying.
No-op edits preserve the source bytes and revision.

If an identity has multiple contributing files, pass `source` exactly as returned
by source tracking. Repeated declarations within one file require
`declarationLine`. An update changes one definition in one file. Other
contributions must still agree: conflicting writes and unsetting a property also
defined elsewhere are rejected. New objects, renames, whole-definition deletion
and multi-file edits remain source authoring operations.

The runtime validates in an isolated model before writing, checks source hashes
again, then stages and replaces the file and refreshes the publication. Failed
validation leaves the file and live model unchanged. The project must be fresh;
repair existing source errors before using update. `.cepignore` also defines
which source contributions are eligible. Cooperating writers serialize through
the project-local `.cepheus-update.lock` file.

UTF-8 BOM, uniform LF/CRLF, indentation and unrelated text are preserved. Comments
inside a replaced/deleted field are retained immediately before the edit at the
field's indentation. Mixed newlines, links, files outside the selected project,
over-budget input and invalid references are rejected. Each request supports up
to 100 field operations within the existing 1 MiB source limit.
