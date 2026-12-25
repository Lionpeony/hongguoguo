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
  final List<String> qualities;
  final int width;
  final int height;
  final bool encrypted;

  const PlayInfo({
    required this.url,
    required this.vid,
    required this.codec,
    required this.quality,
    this.qualities = const [],
    required this.width,
    required this.height,
    required this.encrypted,
  });
}

class CommentItem {
  final String id;
  final String author;
  final String avatar;
  final String content;
  final int likes;
  final int replies;
  final int? createdAtMs;

  const CommentItem({
    required this.id,
    required this.author,
    required this.avatar,
    required this.content,
    required this.likes,
    required this.replies,
    this.createdAtMs,
  });

  factory CommentItem.fromJson(Map<String, dynamic> j) => CommentItem(
        id: '${j['id'] ?? ''}',
        author: '${j['author'] ?? '红果用户'}',
        avatar: '${j['avatar'] ?? ''}',
        content: '${j['content'] ?? ''}',
        likes: int.tryParse('${j['likes'] ?? 0}') ?? 0,
        replies: int.tryParse('${j['replies'] ?? 0}') ?? 0,
        createdAtMs: int.tryParse('${j['createdAt'] ?? ''}'),
      );
}

class CommentsResult {
  final bool success;
  final String error;
  final int total;
  final bool hasMore;
  final int? nextOffset;
  final List<CommentItem> items;

  const CommentsResult({
    required this.success,
    this.error = '',
    this.total = 0,
    this.hasMore = false,
    this.nextOffset,
    this.items = const [],
  });
}

class DanmakuItem {
  final double timeSec;
  final String text;
  final String colorHex;
  final String mode; // scroll | top | bottom

  const DanmakuItem({
    required this.timeSec,
    required this.text,
    required this.colorHex,
    required this.mode,
  });

  factory DanmakuItem.fromJson(Map<String, dynamic> j) => DanmakuItem(
        timeSec: double.tryParse('${j['time'] ?? 0}') ?? 0,
        text: '${j['text'] ?? ''}',
        colorHex: '${j['color'] ?? '#FFFFFF'}',
        mode: '${j['mode'] ?? 'scroll'}',
      );
}

class SeasonItem {
  final DramaItem drama;
  final int seasonNumber;
  final String seasonBadge;

  const SeasonItem({
    required this.drama,
    required this.seasonNumber,
    required this.seasonBadge,
  });

  factory SeasonItem.fromJson(Map<String, dynamic> j) {
    final drama = DramaItem.fromJson(j);
    final numVal = int.tryParse('${j['seasonNumber'] ?? j['season_number'] ?? 0}') ?? 0;
    final badge = '${j['seasonBadge'] ?? j['season_badge'] ?? (numVal > 0 ? '第 $numVal 季' : drama.title)}';
    return SeasonItem(drama: drama, seasonNumber: numVal, seasonBadge: badge);
  }
}

class SeriesDetailBundle {
  final List<SeasonItem> seasons;
  final List<DramaItem> related;

  const SeriesDetailBundle({
    this.seasons = const [],
    this.related = const [],
  });
}

class GenreTag {
  final String slug;
  final String label;

  const GenreTag({required this.slug, required this.label});
}

class BrowseResult {
  final List<DramaItem> items;
  final List<GenreTag> genres;

  const BrowseResult({
    this.items = const [],
    this.genres = const [],
  });
}

class AccountStatus {
  final bool signedIn;
  final String nickname;
  final String uidMasked;
  final int? lastSyncAtMs;
  final bool dpapiAvailable;

  const AccountStatus({
    required this.signedIn,
    this.nickname = '',
    this.uidMasked = '',
    this.lastSyncAtMs,
    this.dpapiAvailable = true,
  });

  factory AccountStatus.fromJson(Map<String, dynamic> data) {
    final p = data['profile'] is Map<String, dynamic>
        ? data['profile'] as Map<String, dynamic>
        : const <String, dynamic>{};
    return AccountStatus(
      signedIn: data['signedIn'] == true,
      nickname: '${p['nickname'] ?? ''}',
      uidMasked: '${p['uidMasked'] ?? ''}',
      lastSyncAtMs: int.tryParse('${data['lastSyncAt'] ?? ''}'),
      dpapiAvailable: data['dpapiAvailable'] != false,
    );
  }
}

class QrStartResult {
  final bool success;
  final String sessionId;
  final String imageDataUrl;
  final int expiresIn;
  final String error;

  const QrStartResult({
    required this.success,
    this.sessionId = '',
    this.imageDataUrl = '',
    this.expiresIn = 180,
    this.error = '',
  });
}

class QrPollResult {
  final String status; // pending | expired | signed-in
  final String error;
  final AccountStatus? account;

  const QrPollResult({
    required this.status,
    this.error = '',
    this.account,
  });
}

class AccountSyncResult {
  final AccountStatus status;
  final List<Map<String, dynamic>> history;
  final List<Map<String, dynamic>> favorites;
  final List<Map<String, dynamic>> reservations;
  final String message;
  final String warning;

  const AccountSyncResult({
    required this.status,
    this.history = const [],
    this.favorites = const [],
    this.reservations = const [],
    this.message = '',
    this.warning = '',
  });
}

class DownloadTaskItem {
  final String id;
  final String seriesId;
  final String title;
  final String vid;
  final int vidIndex;
  final String quality;
  final String status; // queued | downloading | decrypting | done | cancelled | failed
  final int bytesDownloaded;
  final int totalBytes;
  final String filePath;
  final String error;

  const DownloadTaskItem({
    required this.id,
    required this.seriesId,
    required this.title,
    required this.vid,
    required this.vidIndex,
    required this.quality,
    required this.status,
    required this.bytesDownloaded,
    required this.totalBytes,
    required this.filePath,
    required this.error,
  });

  double get progress => totalBytes > 0 ? (bytesDownloaded / totalBytes).clamp(0.0, 1.0) : 0.0;

  factory DownloadTaskItem.fromJson(Map<String, dynamic> j) => DownloadTaskItem(
        id: '${j['id'] ?? ''}',
        seriesId: '${j['seriesId'] ?? ''}',
        title: '${j['title'] ?? ''}',
        vid: '${j['vid'] ?? ''}',
        vidIndex: int.tryParse('${j['vidIndex'] ?? 1}') ?? 1,
        quality: '${j['quality'] ?? 'auto'}',
        status: '${j['status'] ?? 'queued'}',
        bytesDownloaded: int.tryParse('${j['bytesDownloaded'] ?? 0}') ?? 0,
        totalBytes: int.tryParse('${j['totalBytes'] ?? 0}') ?? 0,
        filePath: '${j['filePath'] ?? ''}',
        error: '${j['error'] ?? ''}',
      );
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
    final candidates = [
      '${Directory.current.path}\\src-tauri\\target\\release\\hongguo-drama.exe',
      '${Directory.current.parent.path}\\src-tauri\\target\\release\\hongguo-drama.exe',
      r'd:\AI\hongguoguo\src-tauri\target\release\hongguo-drama.exe',
      r'F:\AI\红果电脑端\hongguo-drama-二创\src-tauri\target\release\hongguo-drama.exe',
    ];
    for (final p in candidates) {
      if (File(p).existsSync()) return p;
    }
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

  Future<BrowseResult> fetchBrowseWithGenres({
    String category = 'all',
    String genre = '',
    int page = 1,
    String scope = 'default',
  }) async {
    final q = Uri(queryParameters: {
      'category': category,
      'genre': genre,
      'page': '$page',
      'scope': scope,
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/browse?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['results'];
    final items = raw is List
        ? raw
            .whereType<Map<String, dynamic>>()
            .map(DramaItem.fromJson)
            .where((item) => item.seriesId.isNotEmpty)
            .toList()
        : const <DramaItem>[];
    final rawGenres = data['genres'];
    final genres = rawGenres is List
        ? rawGenres
            .whereType<Map<String, dynamic>>()
            .map((g) => GenreTag(
                  slug: '${g['slug'] ?? ''}',
                  label: '${g['label'] ?? ''}',
                ))
            .where((g) => g.slug.isNotEmpty && g.label.isNotEmpty)
            .toList()
        : const <GenreTag>[];
    return BrowseResult(items: items, genres: genres);
  }

  Future<List<DramaItem>> fetchBrowse({
    String category = 'all',
    String genre = '',
    int page = 1,
  }) async {
    final res = await fetchBrowseWithGenres(category: category, genre: genre, page: page);
    return res.items;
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
    final rawQualities = data['qualities'];
    final qualities = rawQualities is List
        ? rawQualities.map((e) => '$e').where((e) => e.isNotEmpty).toList()
        : const <String>[];
    return PlayInfo(
      url: '${data['url']}',
      vid: '${data['vid'] ?? ''}',
      codec: '${data['codec'] ?? ''}',
      quality: '${data['quality'] ?? ''}',
      qualities: qualities,
      width: int.tryParse('${data['width'] ?? 0}') ?? 0,
      height: int.tryParse('${data['height'] ?? 0}') ?? 0,
      encrypted: data['encrypted'] == true,
    );
  }

  Future<CommentsResult> fetchComments({
    required String seriesId,
    required String vid,
    int offset = 0,
    int count = 20,
  }) async {
    final q = Uri(queryParameters: {
      'seriesId': seriesId,
      'vid': vid,
      'offset': '$offset',
      'count': '$count',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/comments?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    if (data['success'] != true) {
      return CommentsResult(success: false, error: '${data['error'] ?? '评论加载失败'}');
    }
    final raw = data['items'];
    final items = raw is List
        ? raw.whereType<Map<String, dynamic>>().map(CommentItem.fromJson).toList()
        : const <CommentItem>[];
    return CommentsResult(
      success: true,
      total: int.tryParse('${data['total'] ?? items.length}') ?? items.length,
      hasMore: data['has_more'] == true,
      nextOffset: int.tryParse('${data['next_offset'] ?? ''}'),
      items: items,
    );
  }

  Future<List<DanmakuItem>> fetchDanmaku({
    required String seriesId,
    required String vid,
    int limit = 600,
  }) async {
    final q = Uri(queryParameters: {
      'seriesId': seriesId,
      'vid': vid,
      'limit': '$limit',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/danmaku?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 20));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['items'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(DanmakuItem.fromJson)
        .where((e) => e.text.isNotEmpty)
        .toList();
  }

  Future<SeriesDetailBundle> fetchSeriesDetail(String seriesId) async {
    final q = Uri(queryParameters: {
      'seriesId': seriesId,
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/series/detail?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final rawSeasons = data['seasons'];
    final rawRelated = data['related'];
    final seasons = rawSeasons is List
        ? rawSeasons
            .whereType<Map<String, dynamic>>()
            .map(SeasonItem.fromJson)
            .where((s) => s.drama.seriesId.isNotEmpty)
            .toList()
        : const <SeasonItem>[];
    final related = rawRelated is List
        ? rawRelated
            .whereType<Map<String, dynamic>>()
            .map(DramaItem.fromJson)
            .where((d) => d.seriesId.isNotEmpty)
            .toList()
        : const <DramaItem>[];
    return SeriesDetailBundle(seasons: seasons, related: related);
  }

  Future<Map<String, dynamic>> fetchPrefs() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/prefs?token=$_token');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 10));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['prefs'];
    return raw is Map<String, dynamic> ? raw : <String, dynamic>{};
  }

  Future<Map<String, dynamic>> savePrefs(Map<String, dynamic> patch) async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/prefs?token=$_token');
    final resp = await _http
        .put(
          uri,
          headers: const {'Content-Type': 'application/json; charset=utf-8'},
          body: jsonEncode(patch),
        )
        .timeout(const Duration(seconds: 10));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['prefs'];
    return raw is Map<String, dynamic> ? raw : <String, dynamic>{};
  }

  Future<AccountStatus> fetchAccountStatus() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/status?token=$_token');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 12));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return AccountStatus.fromJson(data);
  }

  Future<QrStartResult> startAccountQrLogin() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/qr/start?token=$_token');
    final resp = await _http.post(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    if (data['success'] != true) {
      return QrStartResult(success: false, error: '${data['error'] ?? '获取二维码失败'}');
    }
    return QrStartResult(
      success: true,
      sessionId: '${data['sessionId'] ?? ''}',
      imageDataUrl: '${data['image'] ?? ''}',
      expiresIn: int.tryParse('${data['expiresIn'] ?? 180}') ?? 180,
    );
  }

  Future<QrPollResult> pollAccountQrLogin(String sessionId) async {
    final q = Uri(queryParameters: {'sessionId': sessionId, 'token': '$_token'});
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/qr/poll?${q.query}');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 18));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final status = '${data['status'] ?? 'pending'}';
    return QrPollResult(
      status: status,
      error: '${data['error'] ?? ''}',
      account: status == 'signed-in' ? AccountStatus.fromJson(data) : null,
    );
  }

  Future<AccountSyncResult?> syncAccount() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/sync?token=$_token');
    final resp = await _http.post(uri).timeout(const Duration(seconds: 30));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    if (data['success'] != true) return null;
    final rawH = data['history'];
    final rawF = data['favorites'];
    final rawR = data['reservations'];
    return AccountSyncResult(
      status: AccountStatus.fromJson(data),
      history: rawH is List ? rawH.whereType<Map<String, dynamic>>().toList() : const [],
      favorites: rawF is List ? rawF.whereType<Map<String, dynamic>>().toList() : const [],
      reservations: rawR is List ? rawR.whereType<Map<String, dynamic>>().toList() : const [],
      message: '${data['message'] ?? ''}',
      warning: '${data['warning'] ?? ''}',
    );
  }

  Future<AccountStatus> logoutAccount() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/logout?token=$_token');
    final resp = await _http.post(uri).timeout(const Duration(seconds: 12));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return AccountStatus.fromJson(data);
  }

  Future<List<DownloadTaskItem>> fetchDownloads() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/download/list?token=$_token');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 10));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    final raw = data['items'];
    if (raw is! List) return const [];
    return raw.whereType<Map<String, dynamic>>().map(DownloadTaskItem.fromJson).toList();
  }

  Future<bool> enqueueDownload({
    required DramaItem drama,
    required String vid,
    required int vidIndex,
    String quality = 'auto',
  }) async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/download/enqueue?token=$_token');
    final resp = await _http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json; charset=utf-8'},
          body: jsonEncode({
            'seriesId': drama.seriesId,
            'title': drama.title,
            'vid': vid,
            'vidIndex': vidIndex,
            'quality': quality,
            'contentType': drama.contentType,
          }),
        )
        .timeout(const Duration(seconds: 12));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return data['success'] == true;
  }

  Future<void> cancelDownload(String id) async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/download/cancel?token=$_token');
    await _http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json; charset=utf-8'},
          body: jsonEncode({'id': id}),
        )
        .timeout(const Duration(seconds: 10));
  }

  void dispose() {
    _http.close();
    _process?.kill();
    _process = null;
    _port = null;
    _token = null;
  }
}
