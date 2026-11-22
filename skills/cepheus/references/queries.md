# Query interface

MCP tools: `cepheus_status`, `cepheus_describe`, `cepheus_query`, `cepheus_get`,
`cepheus_neighbors`, `cepheus_scene`, `cepheus_guide`, `cepheus_update`.
Every model tool can select `project` within the root configured at server startup.

CLI equivalents include `status`, `describe`, `query`, `get`, `neighbors`,
`scene`, `guide`, and `update`. `call --method model_query --input @request.txt`
exposes the complete model request, including options absent from shorthand commands.
Inputs automatically detect CEP or JSON, inline, in `@file`, or from `@-` stdin.
Text responses default to CEP. Use CLI `--json` (compact JSON), `--format json`,
or MCP `format:"json"` to choose JSON. No input-format flag is needed.
MCP's protocol envelope remains JSON-RPC. Tool arguments can be structured JSON,
or `{ "input": "..." }` with the complete request as CEP/JSON text. Do not mix
`input` with other request fields; `format` remains an outer tool option.

For example, CLI `query --query @query.txt` accepts this CEP query:

```cep
Query People
  from: objects
  type: 人物
  select: ["$id", 简介]
```

CEP headers are optional for a plain request mapping. MCP `cepheus_query` uses
the complete request, with this query nested under `query:`. CEP results use a
`Result Response` envelope with the same fields, metadata and types as JSON.
`@ID` encodes a reference. Arrays, mappings, null, missing markers, source ranges,
revisions and cursors retain their meaning. Save request documents as `.txt`;
`.cep` files are discovered as persistent model facts.

## Discover, then query

```json
{"section":"types"}
```

Send this to `cepheus_describe`, followed by:

```json
{"section":"schema","from":"objects","type":"人物"}
```

Schema is observed. Reads and projections treat it as descriptive; create and
update enforce observed value kinds for existing object fields. `presenceRate`
counts any present field;
`coverageRate` counts present, non-null, nonempty values. Profiles describe value
kinds, reference targets, and list shapes. Missing a field differs from null,
empty text, or an empty list. No field profile is evidence of a required property.

`numeric` supplies `count`, `mean`, `median`, `min` and `max` for finite scalar
numbers; missing/null values and numeric-looking text are excluded. Mixed fields
report the numeric sample count explicitly. `list.length` supplies the same
statistics for list lengths, including empty lists.
`typicalValues` returns up to three typed values with counts and rates. Its
`basis` is `values`, `listItems` or `mixed`; list elements count at most once per
containing record. `mode:frequent` identifies recurring values; `examples` is
used for unique or bounded samples. `complete:false` means high cardinality or
large values prevented a complete frequency ranking; `distinctCount` is then
omitted. Rates use present, non-null records as the denominator; empty values
are not typical values. Profiles cover the full selection, independently of
response pagination.

For interactive inspection, open `/browser.html?project=.` on the presentation
server. Read-only `/api/browser` supports `mode=items|schema|record`, `kind`,
`type`, `source`, `q`, and paged results. The browser loads these pages on scroll.
Typed item tables return up to four `columns` ranked by nonempty coverage over
the full selection, plus bounded typed cell previews in each item's `values`.
An optional `columns` query parameter is a JSON array of ordered property paths,
for example `[["名称"],["联系方式","城市"]]`; an explicit `[]` keeps only identity.
`sort` accepts JSON such as `{"field":{"property":["年龄"]},"direction":-1}`.
Use `field:{"meta":"identity"}` to sort identities. Sorting applies to the full
selection before pagination; missing and null values remain at the end in both
directions. Omit `sort` for the stable default order. The browser's schema
checkboxes, column order and row sorting are personal, per-project/type
`localStorage` preferences, independent of model facts. Schema responses include
`tableColumns` even when field search hides some selected fields.
The schema UI can add a local reverse-reference field. A browser preference rule
contains `id`, `name`, `targetType`, a physical reference `property` path, and
`display:list|count`. Send the JSON rules array as `relations`; selected columns
can then include `{"relation":"rule-id"}` alongside physical property paths.
These definitions are request-owned view preferences, never model declarations.
List and scalar references both match, repeated references count once per target,
and plain `@text` does not match. Related list columns sort by match count.
`mode=relation-options&type=阵营` discovers target types and reference paths;
`targetType` narrows the discovery. `related` with `property` and `id` drills into
the matching target records. The browser can edit/remove each local rule.
`scroll=1` uses 40-item or 24-field chunks; subsequent requests retain the returned
session/revision. Wider custom tables use smaller item batches to bound response
size; always honor the returned `pageSize`. `details=0` skips reloading the inspector. CLI/MCP expose
the same schema statistics.

Example `cepheus_query` arguments:

MCP and `call --method model_query` use the wrapper below. HTTP `POST /api/query`
also accepts the wrapper — `{query, limit, cursor, sources}` — for paged reads, and
still accepts the bare query object with a fixed 200-row limit. Prefer the wrapper
when a view follows `nextCursor`; any other key is rejected.

```json
{
  "query": {
    "from": "objects",
    "type": "人物",
    "where": {"语言": {"$exists": true}},
    "select": ["$id", "语言", "联系方式.城市"],
    "sort": {"$id": 1}
  },
  "limit": 50,
  "sources": true,
  "requireFresh": true
}
```

Collections: `objects`, `relations`, `groups`. `type` applies only to objects.
Metadata fields: objects `$id`, `$type`; relations `$source`, `$target`; groups
`$id`, `$members`. A projected response has `columns` descriptors and positional
`rows`; absent values are `{"$missing":true}`. Model references are `{"$ref":"ID"}`;
mapping values are `{"$map":{...}}`.

Filters support equality shorthand and `$exists`, `$eq`, `$ne`, `$in`, `$lt`, `$lte`,
`$gt`, `$gte`, `$contains`, `$and`, `$or`. Ranges require numbers. `contains` tests
substring membership on text or exact element membership on lists. Missing fields
do not match comparisons, including `$ne`; use `$exists` explicitly when needed.

`$search` is a top-level filter that matches a lowercased substring against the
record's identity, type, member list, edge endpoints and property *values* —
including long text a record embeds. Declared field names are not matched, so
searching a parameter name does not return every record that declares it:
`{"$search": "arcane"}`. It is 1–128 characters, counts against the same filter
complexity budget as any other operator, only filters (it never sorts), and
combines with `$and` for a filtered search. It is what a table's search box
sends. A common word can still match most records when it appears in embedded
documents; narrow the query or the type instead of treating it as a ranking.

For property names containing a literal dot or beginning with `$`, use field
descriptors, e.g. `{"property":["external.url"]}` in `select`, or
`{"field":{"property":["external.url"]},"op":"exists"}` in `where`.

Count: `{"from":"objects","type":"人物","aggregate":{"op":"count"}}`.
Grouped count: add `"groupBy":"语言"` inside `aggregate`. Aggregates cannot also
use select or sort; grouping supports scalar fields. This is not MongoDB compatibility.

## Identity and neighborhoods

Get arguments: `{"targets":[{"id":"刘备"},{"source":"刘备","target":"关羽"}],"sources":true}`.
Use returned origins to locate the source contribution before an edit.

Neighbors: `{"ids":["刘备"],"depth":1,"direction":"both","includeGroups":true}`.
Depth is 1–3. Optional `edgeWhere` and `groupWhere` filter expansion. Response
`nodes`, `edges`, `groups`, and `memberships` remain distinct. Limits are nodes 200,
edges 500, groups 50, memberships 500; truncation reports partial coverage.

## Freshness and pagination

Results include session, revision, staleness, and index state. Queries default to
the last published model even if source edits have failed. `requireFresh:true`
rejects stale data. `atRevision` rejects a different publication. CLI shorthand
uses `--require-fresh` and `--at-revision N`.

Pages have `coverage`, `truncated`, `nextCursor`. Resubmit the same request and
cursor to a resident MCP/runtime before its model revision changes. A new one-shot
CLI process has a new session: cursors cannot carry across separate CLI invocations.
For large repeated reads use MCP, or narrow filters/use aggregates in CLI.
Default model pages are 50; CLI/host shortcuts request 200 unless specified.
Maximum page size is 200 and response size 64 KiB. On `REVISION_CHANGED`, restart
the read rather than combine different revisions into a supposedly consistent set.

## Standalone MCP configuration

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

The server uses stdio newline-delimited JSON-RPC. Logs go to stderr. Adapt the
outer registration shape to the harness; no harness-specific service is required.
All MCP tools read data or context; file edits use the harness's file tools.
