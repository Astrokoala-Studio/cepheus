/// Cepheus public API: parser, incremental runtime, queries, CLI, MCP and web.
library;

export 'src/codec.dart' show decodeDocument, encodeDocument;

export 'src/core/parser.dart' show Json, ModelError, canonical;
export 'src/core/ignore.dart' show CepIgnore;
export 'src/core/runtime.dart' show ModelRuntime, ModelWorker;
export 'src/core/store.dart' show ModelStore;
export 'src/core/query.dart' show ModelQuery;
export 'src/core/schema.dart' show ModelSchema;
export 'src/project_host.dart' show ProjectHost;
export 'src/init.dart' show runInit, runUpgrade;
export 'src/version.dart' show cepheusVersion;
export 'src/mcp_server.dart' show McpServer;
export 'src/presentation_server.dart' show PresentationServer;
export 'src/presentation.dart'
    show PresentationDocument, PresentationViewModel, PresentationService;
export 'src/presentation_index.dart' show PresentationIndex;
