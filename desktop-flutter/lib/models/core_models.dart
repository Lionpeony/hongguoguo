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

  String episodeVid(int? index, [String? vid]) {
    if (vid != null && vid.isNotEmpty) return vid;
    return index == null || index == firstVidIndex ? firstVid : '';
  }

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
  final String seriesId;
  final int episodeIndex;
  final String routeId;
  final String url;
  final String vid;
  final String codec;
  final String quality;
  final List<String> qualities;
  final int width;
  final int height;
  final bool encrypted;

  const PlayInfo({
    required this.seriesId,
    required this.episodeIndex,
    this.routeId = '',
    required this.url,
    required this.vid,
    required this.codec,
    required this.quality,
    this.qualities = const [],
    required this.width,
    required this.height,
    required this.encrypted,
  });

  bool matchesEpisode(DramaItem item, int index) =>
      seriesId == item.seriesId && episodeIndex == index;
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

class RecommendationBatch {
  final List<DramaItem> items;
  final String sourceLabel;

  const RecommendationBatch(this.items, this.sourceLabel);

  factory RecommendationBatch.fromJson(Map<String, dynamic> data) {
    final raw = data['items'];
    final items = raw is List
        ? raw.whereType<Map<String, dynamic>>().map(DramaItem.fromJson)
            .where((item) => item.seriesId.isNotEmpty).toList()
        : <DramaItem>[];
    final source = data['recommendationSource'] ?? data['fallback'];
    final reason = data['fallbackReason'] == 'empty' ? '无新内容' : '上游暂不可用';
    return RecommendationBatch(items, switch (source) {
      'hot-real-drama' => '热门榜兜底（$reason，${data['pages'] ?? 1} 页）',
      'upstream' => '上游推荐',
      _ => '来源未知',
    });
  }
}

class AccountStatus {
  final String recommendationScope;
  final bool signedIn;
  final String nickname;
  final String uidMasked;
  final int? lastSyncAtMs;
  final bool dpapiAvailable;

  const AccountStatus({
    this.recommendationScope = 'guest',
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
      recommendationScope: '${data['recommendationScope'] ?? 'guest'}',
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

