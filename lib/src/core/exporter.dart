import 'parser.dart';

/// Extension contract only. No exporter code is loaded or executed by compiler.
abstract interface class ModelExporter {
  Json get descriptor;
  Future<List<Json>> validate(Json inputDescription, Json options);
  Future<ExportResult> run(ExportContext context);
}

abstract interface class ExportContext {
  String get project;
  String get session;
  int get revision;
  String get queryHash;
  Json get options;
  bool get cancelled;

  /// Host must freeze the selected version before running an exporter.
  /// Ordinary revision-expiring interactive cursors are not a snapshot.
  Stream<Json> readChunks();
  Future<ExportArtifact> createArtifact(String relativeName, String mediaType);
  void progress(int completed, {int? total, String? message});
}

abstract interface class ExportArtifact {
  Future<void> write(List<int> bytes);
  Future<Json> finish();
  Future<void> abort();
}

class ExportResult {
  const ExportResult({
    required this.status,
    this.artifacts = const [],
    this.recordCounts = const {},
    this.diagnostics = const [],
  });
  final ExportStatus status;
  final List<Json> artifacts, diagnostics;
  final Map<String, int> recordCounts;
}

enum ExportStatus { completed, prepared, failed, cancelled }
