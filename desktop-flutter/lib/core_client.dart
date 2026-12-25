import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;

class DramaItem {
  final String seriesId;
  final String title;
  final String cover;
  final String description;
  final String firstVid;
  final int firstVidIndex;
  final int total;
  final String contentType;
  final String heat;
  final String categoryLabel;

  const DramaItem({
    required this.seriesId,
    required this.title,
    required this.cover,
    required this.description,
    required this.firstVid,
    required this.firstVidIndex,
    required this.total,
    required this.contentType,
    required this.heat,
    this.categoryLabel = '',
  });

  factory DramaItem.fromJson(Map<String, dynamic> json) {
    final ep = json['first_episode'] is Map<String, dynamic>
        ? json['first_episode'] as Map<String, dynamic>
        : const <String, dynamic>{};
    final tags = json['tags'] is List ? json['tags'] as List : const [];
    final cat = '${json['category_label'] ?? json['genre'] ?? (tags.isNotEmpty ? tags.first : '')}';
    return DramaItem(
      seriesId: '${json['series_id'] ?? json['id'] ?? ''}',
      title: '${json['series_title'] ?? json['title'] ?? '未命名短剧'}',
      cover: '${json['cover'] ?? json['series_cover'] ?? ''}',
      description: '${json['description'] ?? json['series_intro'] ?? json['intro'] ?? ''}'.trim(),
      firstVid: '${json['first_vid'] ?? ep['vid'] ?? ''}',
      firstVidIndex: int.tryParse('${json['first_vid_index'] ?? ep['vid_index'] ?? 1}') ?? 1,
      total: int.tryParse('${json['total'] ?? json['episode_count'] ?? 0}') ?? 0,
      contentType: '${json['content_type'] ?? 'short_drama'}',
      heat: '${json['heat'] ?? json['hot_score'] ?? json['hot_value'] ?? ''}',
      categoryLabel: cat,
    );
  }
}

class EpisodeItem {
  final String vid;
  final int index;
  final String title;

  const EpisodeItem({required this.vid, required this.index, this.title = ''});

  factory EpisodeItem.fromJson(Map<String, dynamic> json) {
    return EpisodeItem(
      vid: '${json['vid'] ?? ''}',
      index: int.tryParse('${json['vid_index'] ?? json['index'] ?? 1}') ?? 1,
      title: '${json['title'] ?? ''}',
    );
  }
}

class PlayInfo {
  final String url;
  final String vid;
  final String codec;
  final String quality;
  final int width;
  final int height;
  final bool encrypted;

  const PlayInfo({
    required this.url,
    required this.vid,
    required this.codec,
    required this.quality,
    required this.width,
    required this.height,
    required this.encrypted,
  });
}

/// 启动并管理无 WebView2 的 Rust `--core-server` 守护进程。
class HongguoCoreClient {
  Process? _process;
  int? _port;
  String? _token;
  final http.Client _http = http.Client();

  bool get isReady => _port != null && _token != null;

  String coverUrl(String rawCover) {
    if (!isReady || rawCover.isEmpty) return rawCover;
    final encoded = Uri.encodeQueryComponent(rawCover);
    return 'http://127.0.0.1:$_port/api/cover?u=$encoded&token=$_token';
  }

  Future<void> start() async {
    if (isReady) return;
    final exePath = _resolveCoreExe();
    final proc = await Process.start(
      exePath,
      const ['--core-server'],
      mode: ProcessStartMode.normal,
    );
    _process = proc;

    final completer = Completer<void>();
    proc.stdout
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .listen((line) {
      if (line.startsWith('HONGGUO_CORE_READY ') && !completer.isCompleted) {
        try {
          final jsonStr = line.substring('HONGGUO_CORE_READY '.length).trim();
          final data = jsonDecode(jsonStr) as Map<String, dynamic>;
          _port = (data['port'] as num).toInt();
          _token = '${data['token']}';
          completer.complete();
        } catch (e) {
          completer.completeError(e);
        }
      }
    });
    proc.stderr.drain<void>();
    await completer.future.timeout(const Duration(seconds: 12));
  }

  String _resolveCoreExe() {
    final sibling = File('${File(Platform.resolvedExecutable).parent.path}\\hongguo-drama.exe');
    if (sibling.existsSync()) return sibling.path;
    const devPath = r'F:\AI\红果电脑端\hongguo-drama-二创\src-tauri\target\release\hongguo-drama.exe';
    if (File(devPath).existsSync()) return devPath;
    throw StateError('未找到 hongguo-drama.exe，请先完成 Rust release 构建');
  }

  Future<List<DramaItem>> fetchRecommend({int count = 14, bool reset = false}) async {
    final uri = Uri.parse(
      'http://127.0.0.1:$_port/api/recommend?count=$count&reset=$reset&token=$_token',
    );
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['items'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(DramaItem.fromJson)
        .where((item) => item.seriesId.isNotEmpty)
        .toList();
  }

  Future<List<DramaItem>> fetchBrowse({
    String category = 'all',
    String genre = '',
    int page = 1,
  }) async {
    final q = Uri(queryParameters: {
      'category': category,
      'genre': genre,
      'page': '$page',
      'scope': 'default',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/browse?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['results'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(DramaItem.fromJson)
        .where((item) => item.seriesId.isNotEmpty)
        .toList();
  }

  Future<List<DramaItem>> searchSeries(String keyword, {int page = 1}) async {
    final q = Uri(queryParameters: {
      'q': keyword,
      'page': '$page',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/search?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['results'] ?? data['items'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(DramaItem.fromJson)
        .where((item) => item.seriesId.isNotEmpty)
        .toList();
  }

  Future<List<EpisodeItem>> fetchEpisodes(DramaItem item) async {
    final q = Uri(queryParameters: {
      'seriesId': item.seriesId,
      'contentType': item.contentType,
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/episodes?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['episodes'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(EpisodeItem.fromJson)
        .where((e) => e.vid.isNotEmpty)
        .toList();
  }

  Future<PlayInfo?> resolvePlay(
    DramaItem item, {
    String? vidOverride,
    int? vidIndexOverride,
    String quality = 'auto',
  }) async {
    final q = Uri(queryParameters: {
      'seriesId': item.seriesId,
      'vid': vidOverride ?? item.firstVid,
      'vidIndex': '${vidIndexOverride ?? item.firstVidIndex}',
      'quality': quality,
      'contentType': item.contentType,
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/play?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 20));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    if (data['success'] != true || '${data['url'] ?? ''}'.isEmpty) return null;
    return PlayInfo(
      url: '${data['url']}',
      vid: '${data['vid'] ?? ''}',
      codec: '${data['codec'] ?? ''}',
      quality: '${data['quality'] ?? ''}',
      width: int.tryParse('${data['width'] ?? 0}') ?? 0,
      height: int.tryParse('${data['height'] ?? 0}') ?? 0,
      encrypted: data['encrypted'] == true,
    );
  }

  void dispose() {
    _http.close();
    _process?.kill();
    _process = null;
    _port = null;
    _token = null;
  }
}
