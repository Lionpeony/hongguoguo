import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'models/core_models.dart';
import 'services/request_cache.dart';
import 'services/app_logger.dart';

export 'models/core_models.dart';

/// 启动并管理无 WebView2 的 Rust `--core-server` 守护进程。
class HongguoCoreClient {
  final _episodes = RequestCache<(String, String), EpisodeListResult>(
    12, const Duration(minutes: 2), accept: (v) => v.episodes.isNotEmpty,
  );
  final _details = RequestCache<String, SeriesDetailBundle>(
    12, const Duration(minutes: 2), accept: (v) => v.seasons.isNotEmpty || v.related.isNotEmpty,
  );
  final _streams = RequestCache<(String, String, String, int, String), PlayInfo?>(
    8, const Duration(seconds: 90),
  );
  void _clearMediaCache() {
    _previewTimer?.cancel();
    _episodes.clear();
    _details.clear();
    _streams.clear();
  }
  Timer? _previewTimer;

  // Ignore pointer travel across the grid. On click, normal reads join any
  // preview that has already started, including the selected quality.
  void previewSelection(DramaItem? drama, {EpisodeItem? episode, bool detailsOnly = false,
      String? quality}) {
    _previewTimer?.cancel();
    if (drama == null || cachedPrefs?['preloadNext'] == false || !isReady) return;
    _previewTimer = Timer(const Duration(milliseconds: 180), () async {
      if (episode == null) {
        unawaited(fetchEpisodeBundle(drama).then<void>((_) {}, onError: (Object _) {}));
        if (detailsOnly) {
          unawaited(fetchSeriesDetail(drama.seriesId).then<void>((_) {}, onError: (Object _) {}));
          return;
        }
      }
      try {
        await resolvePlay(drama, vidOverride: episode?.vid, vidIndexOverride: episode?.index ?? 1,
            quality: quality ?? '${cachedPrefs?['defaultQuality'] ?? 'auto'}');
      } catch (_) {
        // A failed preview is never cached. A click will retry normally.
      }
    });
  }
  Process? _process;
  int? _port;
  String? _token;
  final http.Client _http = http.Client();
  String _cachedHwdecMode = 'auto-safe';
  String get cachedHwdecMode => _cachedHwdecMode;
  Map<String, dynamic>? _cachedPrefs;
  Map<String, dynamic>? get cachedPrefs => _cachedPrefs;

  bool get isReady => _port != null && _token != null;

  String _normalizeCover(String rawCover) {
    final trimmed = rawCover.trim();
    if (trimmed.isEmpty) return '';
    final uri = Uri.tryParse(trimmed);
    if (uri == null) return trimmed;
    final path = uri.path;
    final lowerPath = path.toLowerCase();
    final lowerHost = uri.host.toLowerCase();
    if (lowerPath.endsWith('.heic') &&
        lowerHost.endsWith('-reading-sign.fqnovelpic.com')) {
      final source = path.split('~tplv-').first;
      return 'https://p3-novel.byteimg.com$source~tplv-shrink:320:0.webp';
    }
    return trimmed;
  }

  String coverUrl(String rawCover) {
    final normalized = _normalizeCover(rawCover);
    if (!isReady || normalized.isEmpty) return normalized;
    final encoded = Uri.encodeQueryComponent(normalized);
    return 'http://127.0.0.1:$_port/api/cover?u=$encoded&token=$_token';
  }

  Future<void>? _starting;
  Future<void> start() => _starting ??= _start().whenComplete(() => _starting = null);

  Future<void> _start() async {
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
    try {
      await completer.future.timeout(const Duration(seconds: 12));
    } catch (e) {
      AppLogger.error('Core', 'hongguo-core startup failed: $e');
      proc.kill();
      _process = null;
      _port = null;
      _token = null;
      rethrow;
    }
  }

  String _resolveCoreExe() {
    final sibling = File('${File(Platform.resolvedExecutable).parent.path}\\hongguo-drama.exe');
    if (sibling.existsSync()) return sibling.path;
    final candidates = [
      '${Directory.current.path}\\src-tauri\\target\\release\\hongguo-drama.exe',
      '${Directory.current.parent.path}\\src-tauri\\target\\release\\hongguo-drama.exe',
    ];
    for (final p in candidates) {
      if (File(p).existsSync()) return p;
    }
    throw StateError('未找到 hongguo-drama.exe，请先完成 Rust release 构建');
  }

  Map<String, dynamic> _decodeJsonResponse(
    http.Response resp, {
    String fallbackError = '请求失败',
    bool checkSuccess = false,
  }) {
    Map<String, dynamic> data;
    try {
      final decoded = jsonDecode(resp.body);
      data = decoded is Map<String, dynamic> ? decoded : <String, dynamic>{};
    } catch (_) {
      throw Exception('$fallbackError（响应格式异常，HTTP ${resp.statusCode}）');
    }
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception('${data['error'] ?? '$fallbackError（HTTP ${resp.statusCode}）'}');
    }
    if (checkSuccess && data['success'] == false) {
      throw Exception('${data['error'] ?? fallbackError}');
    }
    return data;
  }

  Future<Map<String, dynamic>> _getJson(
    Uri uri, {
    Duration timeout = const Duration(seconds: 12),
    String fallbackError = '请求失败',
    bool checkSuccess = false,
  }) async {
    final resp = await _http.get(uri).timeout(timeout);
    return _decodeJsonResponse(resp, fallbackError: fallbackError, checkSuccess: checkSuccess);
  }

  Future<Map<String, dynamic>> _postJson(
    Uri uri, {
    Object? body,
    Duration timeout = const Duration(seconds: 12),
    String fallbackError = '请求失败',
    bool checkSuccess = false,
  }) async {
    final resp = await _http
        .post(
          uri,
          headers: body == null ? null : const {'Content-Type': 'application/json; charset=utf-8'},
          body: body == null ? null : jsonEncode(body),
        )
        .timeout(timeout);
    return _decodeJsonResponse(resp, fallbackError: fallbackError, checkSuccess: checkSuccess);
  }

  String _scope = 'guest';
  int _accountRevision = 0;
  void Function(String)? onRecommendationScopeChanged;

  AccountStatus _accountStatus(Map<String, dynamic> data, {int? revision}) {
    final status = AccountStatus.fromJson(data);
    if (revision != null && revision != _accountRevision) return status;
    if (_scope != status.recommendationScope) {
      _scope = status.recommendationScope;
      _clearMediaCache();
      _accountRevision++;
      onRecommendationScopeChanged?.call(_scope);
    }
    return status;
  }

  Future<RecommendationBatch> fetchRecommend({int count = 14, bool reset = false}) async {
    final revision = _accountRevision;
    final uri = Uri.parse(
      'http://127.0.0.1:$_port/api/recommend?count=$count&reset=$reset&token=$_token',
    );
    final data = await _getJson(
      uri,
      timeout: const Duration(seconds: 18),
      fallbackError: '获取推荐失败',
    );
    if (revision == _accountRevision && (data['recommendationScope'] ?? _scope) != _scope) {
      // Recover if the startup status request or the sign-in notification was missed.
      await fetchAccountStatus();
    }
    if (revision != _accountRevision || (data['recommendationScope'] ?? _scope) != _scope) {
      throw StateError('推荐账号已切换');
    }
    return RecommendationBatch.fromJson(data);
  }

  Future<BrowseResult> fetchBrowseWithGenres({
    String category = 'all',
    String genre = '',
    Map<String, String>? filters,
    int page = 1,
    String scope = 'default',
    bool refresh = false,
  }) async {
    final params = <String, String>{
      'category': category,
      'genre': genre,
      'page': '$page',
      'scope': scope,
      if (refresh) 'refresh': '1',
      'token': '$_token',
    };
    if (filters != null && filters.isNotEmpty) {
      params['filters'] = jsonEncode(filters);
    }
    final q = Uri(queryParameters: params);
    final uri = Uri.parse('http://127.0.0.1:$_port/api/browse?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取片库失败');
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
    final rawFilterRows = data['filterRows'];
    final filterRows = rawFilterRows is List
        ? rawFilterRows.whereType<Map<String, dynamic>>().map((r) {
            final optsRaw = r['items'];
            final opts = optsRaw is List
                ? optsRaw
                    .whereType<Map<String, dynamic>>()
                    .map((o) => FilterOptionModel(
                          value: '${o['value'] ?? ''}',
                          label: '${o['label'] ?? ''}',
                          selected: o['selected'] == true,
                        ))
                    .where((o) => o.label.isNotEmpty)
                    .toList()
                : const <FilterOptionModel>[];
            return FilterRowModel(key: '${r['key'] ?? ''}', items: opts);
          }).where((r) => r.key.isNotEmpty && r.items.length > 1).toList()
        : const <FilterRowModel>[];
    return BrowseResult(
      items: items,
      genres: genres,
      filterRows: filterRows,
      hasMore: data['hasMore'] == true,
    );
  }

  Future<RankResult> fetchRank({
    String content = 'all',
    String board = '',
    int page = 1,
    bool refresh = false,
  }) async {
    final q = Uri(queryParameters: {
      'content': content,
      if (board.isNotEmpty) 'board': board,
      'page': '$page',
      if (refresh) 'refresh': '1',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/rank?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取榜单失败');
    final rawContents = data['contents'];
    final contents = rawContents is List
        ? rawContents
            .whereType<Map<String, dynamic>>()
            .map((e) => RankOptionModel(
                  id: '${e['id'] ?? ''}',
                  name: '${e['name'] ?? ''}',
                  selected: e['selected'] == true,
                ))
            .where((e) => e.id.isNotEmpty && e.name.isNotEmpty)
            .toList()
        : const <RankOptionModel>[];
    final rawBoards = data['boards'];
    final boards = rawBoards is List
        ? rawBoards
            .whereType<Map<String, dynamic>>()
            .map((e) => RankOptionModel(
                  id: '${e['id'] ?? ''}',
                  name: '${e['name'] ?? ''}',
                  selected: e['selected'] == true,
                ))
            .where((e) => e.id.isNotEmpty && e.name.isNotEmpty)
            .toList()
        : const <RankOptionModel>[];
    final rawItems = data['results'];
    final items = rawItems is List
        ? rawItems
            .whereType<Map<String, dynamic>>()
            .map(DramaItem.fromJson)
            .where((item) => item.seriesId.isNotEmpty)
            .toList()
        : const <DramaItem>[];
    return RankResult(
      contents: contents,
      boards: boards,
      items: items,
      hasMore: data['hasMore'] == true,
    );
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
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '搜索失败');
    final raw = data['results'] ?? data['items'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(DramaItem.fromJson)
        .where((item) => item.seriesId.isNotEmpty)
        .toList();
  }

  Future<EpisodeListResult> fetchEpisodeBundle(DramaItem item) =>
      _episodes.get((item.seriesId, item.contentType), () => _readEpisodes(item));

  Future<EpisodeListResult> _readEpisodes(DramaItem item) async {
    final q = Uri(queryParameters: {
      'seriesId': item.seriesId,
      'contentType': item.contentType,
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/episodes?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取剧集列表失败');
    final raw = data['episodes'];
    final episodes = raw is List
        ? raw
            .whereType<Map<String, dynamic>>()
            .map(EpisodeItem.fromJson)
            .where((e) => e.vid.isNotEmpty)
            .toList()
        : const <EpisodeItem>[];
    final likeCount = (double.tryParse('${data['like_count'] ?? data['digg_count'] ?? 0}') ?? 0).round();
    final favoriteCount = (double.tryParse('${data['favorite_count'] ?? data['followed_cnt'] ?? 0}') ?? 0).round();
    final desc = '${data['description'] ?? data['series_intro'] ?? ''}'.trim();
    return EpisodeListResult(
      episodes: episodes,
      likeCount: likeCount,
      favoriteCount: favoriteCount,
      description: desc,
    );
  }

  Future<List<EpisodeItem>> fetchEpisodes(DramaItem item) async {
    final bundle = await fetchEpisodeBundle(item);
    return bundle.episodes;
  }

  static Map<String, String> playbackQuery(
    DramaItem item, {
    String? vidOverride,
    int? vidIndexOverride,
    String quality = 'auto',
    String failedRoute = '',
  }) {
    final index = vidIndexOverride ?? item.firstVidIndex;
    return {
      'seriesId': item.seriesId,
      'vid': item.episodeVid(index, vidOverride),
      'vidIndex': '$index',
      'quality': quality,
      'contentType': item.contentType,
      if (failedRoute.isNotEmpty) 'failedRoute': failedRoute,
    };
  }

  void invalidatePlayback(DramaItem item, int index, String quality) {
    _streams.invalidateWhere((key) => key.$1 == item.seriesId &&
        key.$2 == item.contentType && key.$4 == index && key.$5 == quality);
  }

  Future<PlayInfo?> resolvePlay(
    DramaItem item, {
    String? vidOverride,
    int? vidIndexOverride,
    String quality = 'auto',
    String? failedRoute,
  }) {
    final index = vidIndexOverride ?? item.firstVidIndex;
    final key = (item.seriesId, item.contentType, item.episodeVid(index, vidOverride), index, quality);
    if (failedRoute != null) invalidatePlayback(item, index, quality);
    return _streams.get(key, () => _readPlay(item,
      vidOverride: vidOverride, vidIndexOverride: index,
      quality: quality, failedRoute: failedRoute ?? '',
    ));
  }

  Future<PlayInfo?> _readPlay(
    DramaItem item, {
    required String? vidOverride,
    required int vidIndexOverride,
    required String quality,
    required String failedRoute,
  }) async {
    if (item.episodeVid(vidIndexOverride, vidOverride).isEmpty) {
      final pending = _episodes.existing((item.seriesId, item.contentType));
      if (pending != null) {
        try {
          // Reuse an already requested episode list rather than fetching it twice.
          final bundle = await pending.timeout(const Duration(milliseconds: 300));
          vidOverride = bundle.episodes.where((e) => e.index == vidIndexOverride).firstOrNull?.vid;
        } catch (_) {
          // Index lookup in the core is still available if the list is slow or failed.
        }
      }
    }
    final q = Uri(queryParameters: {
      ...playbackQuery(item, vidOverride: vidOverride, vidIndexOverride: vidIndexOverride,
          quality: quality, failedRoute: failedRoute),
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/play?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 20), fallbackError: '解析播放地址失败');
    if (data['success'] != true || '${data['url'] ?? ''}'.isEmpty) return null;
    final rawQualities = data['qualities'];
    final qualities = rawQualities is List
        ? rawQualities.map((e) => '$e').where((e) => e.isNotEmpty).toList()
        : const <String>[];
    return PlayInfo(
      seriesId: item.seriesId,
      episodeIndex: vidIndexOverride,
      routeId: '${data['routeId'] ?? ''}',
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
    String vid = '',
    String scope = 'episode',
    int offset = 0,
    int count = 20,
  }) async {
    final q = Uri(queryParameters: {
      'seriesId': seriesId,
      if (vid.isNotEmpty) 'vid': vid,
      if (scope != 'episode') 'scope': scope,
      'offset': '$offset',
      'count': '$count',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/comments?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取评论失败');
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
      score: '${data['score'] ?? ''}'.trim(),
      scoreCount: int.tryParse('${data['score_count'] ?? 0}') ?? 0,
      hasMore: data['has_more'] == true,
      nextOffset: int.tryParse('${data['next_offset'] ?? ''}'),
      items: items,
    );
  }

  Future<CommentsResult> fetchSeriesReplies({
    required String seriesId,
    required String commentId,
    String cursor = '',
    int count = 10,
  }) async {
    final q = Uri(queryParameters: {
      'seriesId': seriesId,
      'commentId': commentId,
      if (cursor.isNotEmpty) 'cursor': cursor,
      'count': '$count',
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/comments/replies?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取回复失败');
    if (data['success'] != true) {
      return CommentsResult(success: false, error: '${data['error'] ?? '回复加载失败'}');
    }
    final raw = data['items'];
    final items = raw is List
        ? raw.whereType<Map<String, dynamic>>().map(CommentItem.fromJson).toList()
        : const <CommentItem>[];
    return CommentsResult(
      success: true,
      total: int.tryParse('${data['total'] ?? items.length}') ?? items.length,
      hasMore: data['has_more'] == true,
      nextCursor: '${data['next_cursor'] ?? ''}',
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
    final data = await _getJson(uri, timeout: const Duration(seconds: 20), fallbackError: '获取弹幕失败');
    final raw = data['items'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map<String, dynamic>>()
        .map(DanmakuItem.fromJson)
        .where((e) => e.text.isNotEmpty)
        .toList();
  }

  Future<SeriesDetailBundle> fetchSeriesDetail(String seriesId) =>
      _details.get(seriesId, () => _readDetail(seriesId));

  Future<SeriesDetailBundle> _readDetail(String seriesId) async {
    final q = Uri(queryParameters: {
      'seriesId': seriesId,
      'token': '$_token',
    });
    final uri = Uri.parse('http://127.0.0.1:$_port/api/series/detail?${q.query}');
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取剧集详情失败');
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
    final data = await _getJson(uri, timeout: const Duration(seconds: 10), fallbackError: '读取偏好失败');
    final raw = data['prefs'];
    final map = raw is Map<String, dynamic> ? raw : <String, dynamic>{};
    _cachedPrefs = map;
    if (map.containsKey('hwdecMode')) {
      _cachedHwdecMode = '${map['hwdecMode']}' == 'no' ? 'no' : 'auto-safe';
    }
    return map;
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
    final data = _decodeJsonResponse(resp, fallbackError: '保存偏好失败', checkSuccess: true);
    final raw = data['prefs'];
    final map = raw is Map<String, dynamic> ? raw : <String, dynamic>{};
    _cachedPrefs = map;
    if (map.containsKey('hwdecMode')) {
      _cachedHwdecMode = '${map['hwdecMode']}' == 'no' ? 'no' : 'auto-safe';
    }
    return map;
  }

  Future<AccountStatus> fetchAccountStatus() async {
    final revision = _accountRevision;
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/status?token=$_token');
    final data = await _getJson(uri, fallbackError: '获取账号状态失败');
    return _accountStatus(data, revision: revision);
  }

  Future<QrStartResult> startAccountQrLogin() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/qr/start?token=$_token');
    final data = await _postJson(uri, timeout: const Duration(seconds: 18), fallbackError: '获取二维码失败');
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
    final data = await _getJson(uri, timeout: const Duration(seconds: 18), fallbackError: '轮询登录状态失败');
    final status = '${data['status'] ?? 'pending'}';
    return QrPollResult(
      status: status,
      error: '${data['error'] ?? ''}',
      account: status == 'signed-in' ? _accountStatus(data) : null,
    );
  }

  Future<AccountSyncResult?> syncAccount() async {
    final revision = _accountRevision;
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/sync?token=$_token');
    final data = await _postJson(uri, timeout: const Duration(seconds: 30), fallbackError: '同步账号失败');
    if (data['success'] != true || revision != _accountRevision ||
        (data['recommendationScope'] ?? _scope) != _scope) {
      return null;
    }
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

  Future<bool> setCloudFavorite(String seriesId, {required bool add}) async {
    try {
      final uri = Uri.parse('http://127.0.0.1:$_port/api/account/favorite?token=$_token');
      final resp = await _http
          .post(
            uri,
            headers: const {'Content-Type': 'application/json; charset=utf-8'},
            body: jsonEncode({'seriesId': seriesId, 'add': add}),
          )
          .timeout(const Duration(seconds: 15));
      final data = jsonDecode(resp.body) as Map<String, dynamic>;
      return data['success'] == true;
    } catch (e) {
      AppLogger.warn('Core', 'setCloudFavorite($seriesId) failed: $e');
      return false;
    }
  }

  Future<bool> setCloudReservation(String seriesId, {required bool reserved}) async {
    try {
      final uri = Uri.parse('http://127.0.0.1:$_port/api/account/reservation?token=$_token');
      final resp = await _http
          .post(
            uri,
            headers: const {'Content-Type': 'application/json; charset=utf-8'},
            body: jsonEncode({'seriesId': seriesId, 'reserved': reserved}),
          )
          .timeout(const Duration(seconds: 15));
      final data = jsonDecode(resp.body) as Map<String, dynamic>;
      return data['success'] == true;
    } catch (e) {
      AppLogger.warn('Core', 'setCloudReservation($seriesId) failed: $e');
      return false;
    }
  }

  Future<bool> uploadCloudProgress({
    required String seriesId,
    required String vid,
    required int vidIndex,
    required int positionSec,
    required int durationSec,
    int total = 0,
  }) async {
    try {
      final uri = Uri.parse('http://127.0.0.1:$_port/api/account/progress?token=$_token');
      final resp = await _http
          .post(
            uri,
            headers: const {'Content-Type': 'application/json; charset=utf-8'},
            body: jsonEncode({
              'seriesId': seriesId,
              'vid': vid,
              'vidIndex': vidIndex,
              'positionSec': positionSec,
              'durationSec': durationSec,
              'total': total,
            }),
          )
          .timeout(const Duration(seconds: 15));
      final data = jsonDecode(resp.body) as Map<String, dynamic>;
      return data['success'] == true;
    } catch (e) {
      AppLogger.warn('Core', 'uploadCloudProgress($seriesId) failed: $e');
      return false;
    }
  }

  Future<String?> saveCoverImage(DramaItem drama) async {
    if (drama.cover.isEmpty) return null;
    try {
      final uri = Uri.parse(coverUrl(drama.cover));
      final resp = await _http.get(uri).timeout(const Duration(seconds: 15));
      if (resp.statusCode != 200 || resp.bodyBytes.isEmpty) return null;
      final safeName = drama.title.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_').trim();
      final ct = resp.headers['content-type'] ?? '';
      final ext = ct.contains('png') ? 'png' : (ct.contains('jpeg') || ct.contains('jpg') ? 'jpg' : 'webp');
      final home = Platform.environment['USERPROFILE'] ?? Directory.systemTemp.path;
      final dir = Directory('$home\\Downloads\\红果映');
      if (!dir.existsSync()) dir.createSync(recursive: true);
      final file = File('${dir.path}\\${safeName.isNotEmpty ? safeName : drama.seriesId}.$ext');
      await file.writeAsBytes(resp.bodyBytes);
      return file.path;
    } catch (e) {
      AppLogger.warn('Core', 'saveCoverImage(${drama.seriesId}) failed: $e');
      return null;
    }
  }

  Future<AccountStatus> logoutAccount() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/logout?token=$_token');
    final resp = await _http.post(uri).timeout(const Duration(seconds: 12));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return _accountStatus(data);
  }

  Future<({List<DownloadTaskItem> items, String downloadDir, String defaultDir})> fetchDownloadState() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/download/list?token=$_token');
    final data = await _getJson(uri, timeout: const Duration(seconds: 10), fallbackError: '读取下载列表失败');
    final raw = data['items'];
    final items = raw is List
        ? raw.whereType<Map<String, dynamic>>().map(DownloadTaskItem.fromJson).toList()
        : const <DownloadTaskItem>[];
    return (
      items: items,
      downloadDir: '${data['downloadDir'] ?? ''}',
      defaultDir: '${data['defaultDir'] ?? ''}',
    );
  }

  Future<List<DownloadTaskItem>> fetchDownloads() async {
    final res = await fetchDownloadState();
    return res.items;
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

  Future<bool> retryDownload(String id) async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/download/retry?token=$_token');
    try {
      final data = await _postJson(uri, body: {'id': id}, fallbackError: '重试下载失败');
      return data['success'] == true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> deleteDownload(String id) async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/download/delete?token=$_token');
    try {
      final data = await _postJson(uri, body: {'id': id}, timeout: const Duration(seconds: 10), fallbackError: '删除任务失败');
      return data['success'] == true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> clearFinishedDownloads() => deleteDownload('__clear_done__');

  void dispose() {
    _clearMediaCache();
    onRecommendationScopeChanged = null;
    _http.close();
    _process?.kill();
    _process = null;
    _port = null;
    _token = null;
  }
}
