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

  DramaItem copyWith({
    String? title,
    String? cover,
    String? description,
    int? total,
    String? heat,
    String? categoryLabel,
  }) =>
      DramaItem(
        seriesId: seriesId,
        title: title ?? this.title,
        cover: cover ?? this.cover,
        description: description ?? this.description,
        firstVid: firstVid,
        firstVidIndex: firstVidIndex,
        total: total ?? this.total,
        contentType: contentType,
        heat: heat ?? this.heat,
        categoryLabel: categoryLabel ?? this.categoryLabel,
      );

  factory DramaItem.fromJson(Map<String, dynamic> json) {
    final ep = json['first_episode'] is Map<String, dynamic>
        ? json['first_episode'] as Map<String, dynamic>
        : const <String, dynamic>{};
    final tags = json['tags'] is List ? json['tags'] as List : const [];
    final metricRe = RegExp(r'^\d+(?:\.\d+)?[万亿]?(?:热度|播放|次|推荐|赞|追剧)?$');
    String cleanCat = '${json['category_label'] ?? json['genre'] ?? ''}'.trim();
    if (cleanCat.isEmpty || metricRe.hasMatch(cleanCat)) {
      cleanCat = '';
      for (final t in tags) {
        final s = '$t'.trim();
        if (s.isNotEmpty && !metricRe.hasMatch(s)) {
          cleanCat = s;
          break;
        }
      }
    }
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
      categoryLabel: cleanCat,
    );
  }
}

class EpisodeItem {
  final String vid;
  final int index;
  final String title;
  final int likeCount;

  const EpisodeItem({
    required this.vid,
    required this.index,
    this.title = '',
    this.likeCount = 0,
  });

  factory EpisodeItem.fromJson(Map<String, dynamic> json) {
    return EpisodeItem(
      vid: '${json['vid'] ?? ''}',
      index: int.tryParse('${json['vid_index'] ?? json['index'] ?? 1}') ?? 1,
      title: '${json['title'] ?? ''}',
      likeCount: (double.tryParse('${json['like_count'] ?? json['digg_count'] ?? 0}') ?? 0).round(),
    );
  }
}

class EpisodeListResult {
  final List<EpisodeItem> episodes;
  final int likeCount;
  final int favoriteCount;
  final String description;

  const EpisodeListResult({
    this.episodes = const [],
    this.likeCount = 0,
    this.favoriteCount = 0,
    this.description = '',
  });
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
  final String rating;
  final String replyTo;

  const CommentItem({
    required this.id,
    required this.author,
    required this.avatar,
    required this.content,
    required this.likes,
    required this.replies,
    this.createdAtMs,
    this.rating = '',
    this.replyTo = '',
  });

  factory CommentItem.fromJson(Map<String, dynamic> j) => CommentItem(
        id: '${j['id'] ?? ''}',
        author: '${j['author'] ?? '红果用户'}',
        avatar: '${j['avatar'] ?? ''}',
        content: '${j['content'] ?? ''}',
        likes: int.tryParse('${j['likes'] ?? 0}') ?? 0,
        replies: int.tryParse('${j['replies'] ?? 0}') ?? 0,
        createdAtMs: int.tryParse('${j['createdAt'] ?? ''}'),
        rating: j['rating'] == null ? '' : '${j['rating']}'.trim(),
        replyTo: '${j['replyTo'] ?? ''}'.trim(),
      );
}

class CommentsResult {
  final bool success;
  final String error;
  final int total;
  final String score;
  final int scoreCount;
  final bool hasMore;
  final int? nextOffset;
  final String nextCursor;
  final List<CommentItem> items;

  const CommentsResult({
    required this.success,
    this.error = '',
    this.total = 0,
    this.score = '',
    this.scoreCount = 0,
    this.hasMore = false,
    this.nextOffset,
    this.nextCursor = '',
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
  final bool upcoming;
  final String statusText;
  final bool isCurrent;

  const SeasonItem({
    required this.drama,
    required this.seasonNumber,
    required this.seasonBadge,
    this.upcoming = false,
    this.statusText = '',
    this.isCurrent = false,
  });

  factory SeasonItem.fromJson(Map<String, dynamic> j) {
    final drama = DramaItem.fromJson(j);
    final numVal = int.tryParse('${j['seasonNumber'] ?? j['season_number'] ?? 0}') ?? 0;
    final badge = '${j['seasonBadge'] ?? j['season_badge'] ?? (numVal > 0 ? '第 $numVal 季' : drama.title)}';
    final isUpcoming = j['upcoming'] == true || drama.total == 0;
    final status = '${j['statusText'] ?? (isUpcoming ? '待上线' : '')}'.trim();
    return SeasonItem(
      drama: drama,
      seasonNumber: numVal,
      seasonBadge: badge,
      upcoming: isUpcoming,
      statusText: status,
      isCurrent: j['current'] == true,
    );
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

class FilterOptionModel {
  final String value;
  final String label;
  final bool selected;

  const FilterOptionModel({
    required this.value,
    required this.label,
    this.selected = false,
  });
}

class FilterRowModel {
  final String key;
  final List<FilterOptionModel> items;

  const FilterRowModel({required this.key, this.items = const []});
}

class RankOptionModel {
  final String id;
  final String name;
  final bool selected;

  const RankOptionModel({
    required this.id,
    required this.name,
    this.selected = false,
  });
}

class RankResult {
  final List<RankOptionModel> contents;
  final List<RankOptionModel> boards;
  final List<DramaItem> items;
  final bool hasMore;

  const RankResult({
    this.contents = const [],
    this.boards = const [],
    this.items = const [],
    this.hasMore = false,
  });
}

class BrowseResult {
  final List<DramaItem> items;
  final List<GenreTag> genres;
  final List<FilterRowModel> filterRows;
  final bool hasMore;

  const BrowseResult({
    this.items = const [],
    this.genres = const [],
    this.filterRows = const [],
    this.hasMore = false,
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
  String _cachedHwdecMode = 'auto-safe';
  String get cachedHwdecMode => _cachedHwdecMode;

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
    try {
      await completer.future.timeout(const Duration(seconds: 12));
    } catch (_) {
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
      r'd:\AI\hongguoguo\src-tauri\target\release\hongguo-drama.exe',
      r'F:\AI\红果电脑端\hongguo-drama-二创\src-tauri\target\release\hongguo-drama.exe',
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

  Future<List<DramaItem>> fetchRecommend({int count = 14, bool reset = false}) async {
    final uri = Uri.parse(
      'http://127.0.0.1:$_port/api/recommend?count=$count&reset=$reset&token=$_token',
    );
    final data = await _getJson(
      uri,
      timeout: const Duration(seconds: 18),
      fallbackError: '获取推荐失败',
    );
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

  Future<EpisodeListResult> fetchEpisodeBundle(DramaItem item) async {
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
    final data = await _getJson(uri, timeout: const Duration(seconds: 20), fallbackError: '解析播放地址失败');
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

  Future<SeriesDetailBundle> fetchSeriesDetail(String seriesId) async {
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
    if (map.containsKey('hwdecMode')) {
      _cachedHwdecMode = '${map['hwdecMode']}' == 'no' ? 'no' : 'auto-safe';
    }
    return map;
  }

  Future<AccountStatus> fetchAccountStatus() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/status?token=$_token');
    final data = await _getJson(uri, fallbackError: '获取账号状态失败');
    return AccountStatus.fromJson(data);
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
      account: status == 'signed-in' ? AccountStatus.fromJson(data) : null,
    );
  }

  Future<AccountSyncResult?> syncAccount() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/sync?token=$_token');
    final data = await _postJson(uri, timeout: const Duration(seconds: 30), fallbackError: '同步账号失败');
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
    } catch (_) {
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
    } catch (_) {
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
      final dir = Directory('$home\\Downloads\\红果短剧');
      if (!dir.existsSync()) dir.createSync(recursive: true);
      final file = File('${dir.path}\\${safeName.isNotEmpty ? safeName : drama.seriesId}.$ext');
      await file.writeAsBytes(resp.bodyBytes);
      return file.path;
    } catch (_) {
      return null;
    }
  }

  Future<AccountStatus> logoutAccount() async {
    final uri = Uri.parse('http://127.0.0.1:$_port/api/account/logout?token=$_token');
    final resp = await _http.post(uri).timeout(const Duration(seconds: 12));
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return AccountStatus.fromJson(data);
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
    _http.close();
    _process?.kill();
    _process = null;
    _port = null;
    _token = null;
  }
}
