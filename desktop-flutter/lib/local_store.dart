import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' show Random;
import 'package:flutter/foundation.dart';
import 'core_client.dart';
import 'services/recommendation_profile.dart';

class HistoryEntry {
  final DramaItem drama;
  final String vid;
  final int episodeIndex;
  final int positionSec;
  final int durationSec;
  final int updatedAtMs;

  const HistoryEntry({
    required this.drama,
    required this.vid,
    required this.episodeIndex,
    required this.positionSec,
    required this.durationSec,
    required this.updatedAtMs,
  });

  double get progress => durationSec > 0 ? (positionSec / durationSec).clamp(0.0, 1.0) : 0.0;

  Map<String, dynamic> toJson() => {
        'series_id': drama.seriesId,
        'series_title': drama.title,
        'cover': drama.cover,
        'description': drama.description,
        'total': drama.total,
        'content_type': drama.contentType,
        'category_label': drama.categoryLabel,
        'vid': vid,
        'episode_index': episodeIndex,
        'position_sec': positionSec,
        'duration_sec': durationSec,
        'updated_at_ms': updatedAtMs,
      };

  factory HistoryEntry.fromJson(Map<String, dynamic> j) => HistoryEntry(
        drama: DramaItem(
          seriesId: '${j['series_id'] ?? ''}',
          title: '${j['series_title'] ?? ''}',
          cover: '${j['cover'] ?? ''}',
          description: '${j['description'] ?? ''}',
          firstVid: '${j['vid'] ?? ''}',
          firstVidIndex: int.tryParse('${j['episode_index'] ?? 1}') ?? 1,
          total: int.tryParse('${j['total'] ?? 0}') ?? 0,
          contentType: '${j['content_type'] ?? 'short_drama'}',
          heat: '',
          categoryLabel: '${j['category_label'] ?? ''}',
        ),
        vid: '${j['vid'] ?? ''}',
        episodeIndex: int.tryParse('${j['episode_index'] ?? 1}') ?? 1,
        positionSec: int.tryParse('${j['position_sec'] ?? 0}') ?? 0,
        durationSec: int.tryParse('${j['duration_sec'] ?? 0}') ?? 0,
        updatedAtMs: int.tryParse('${j['updated_at_ms'] ?? 0}') ?? 0,
      );
}

/// 纯本地 JSON 持久化（追剧 + 观看历史），无第三方依赖、零导入/导出占位。
class LocalLibraryStore extends ChangeNotifier {
  String _recommendationScope = 'guest';
  String get recommendationScope => _recommendationScope;
  set recommendationScope(String scope) {
    if (scope == _recommendationScope) return;
    _recommendationScope = scope;
    notifyListeners();
  }
  final _profiles = <String, RecommendationProfile>{};
  RecommendationProfile get _profile =>
      _profiles.putIfAbsent(recommendationScope, () => RecommendationProfile());
  List<DramaItem> rankRecommendations(List<DramaItem> items) => _profile.rank(items);
  List<DramaItem> mixCategory(List<DramaItem> catalog, List<DramaItem> hot,
          List<DramaItem> latest, {Random? random}) =>
      _profile.mixCategory(catalog, hot, latest, random: random);

  int _watchSignal(int seconds, int duration) =>
      seconds >= 15 || (duration > 0 && seconds >= duration * .5) ? 2 : 1;

  void recordQuickSkip(DramaItem item) {
    _profile.update(item, watched: -1);
    _save();
  }
  final File? _overrideFile;
  final List<HistoryEntry> _history = [];
  final List<DramaItem> _following = [];
  final List<DramaItem> _reservations = [];
  final Set<String> _likedKeys = {};
  bool _loaded = false;
  Timer? _saveTimer;
  bool _dirty = false;
  Future<bool> Function(String seriesId, bool add)? onCloudFavoriteChanged;
  Future<bool> Function(String seriesId, bool reserved)? onCloudReservationChanged;
  Future<bool> Function({
    required String seriesId,
    required String vid,
    required int vidIndex,
    required int positionSec,
    required int durationSec,
    int total,
  })? onCloudProgressChanged;
  final Map<String, DateTime> _lastCloudProgressUpload = {};

  LocalLibraryStore({File? overrideFile}) : _overrideFile = overrideFile;

  List<HistoryEntry> get history => List.unmodifiable(_history);
  List<DramaItem> get following => List.unmodifiable(_following);
  List<DramaItem> get reservations => List.unmodifiable(_reservations);
  String get storageDirPath => _storeFile().parent.path;

  File _storeFile() {
    if (_overrideFile != null) return _overrideFile;
    final base = Platform.environment['LOCALAPPDATA'] ?? Directory.systemTemp.path;
    final dir = Directory('$base\\hongguo-drama');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return File('${dir.path}\\flutter-local-store.json');
  }

  void load() {
    if (_loaded) return;
    _loaded = true;
    try {
      final f = _storeFile();
      if (!f.existsSync()) return;
      final data = jsonDecode(f.readAsStringSync()) as Map<String, dynamic>;
      final rawH = data['history'];
      if (rawH is List) {
        _history
          ..clear()
          ..addAll(rawH.whereType<Map<String, dynamic>>().map(HistoryEntry.fromJson));
      }
      final rawF = data['following'];
      if (rawF is List) {
        _following
          ..clear()
          ..addAll(rawF.whereType<Map<String, dynamic>>().map(DramaItem.fromJson));
      }
      final rawR = data['reservations'];
      if (rawR is List) {
        _reservations
          ..clear()
          ..addAll(rawR.whereType<Map<String, dynamic>>().map(DramaItem.fromJson));
      }
      final rawL = data['likes'];
      final profiles = data['recommendationProfiles'];
      if (profiles is Map<String, dynamic>) {
        for (final entry in profiles.entries) {
          _profiles[entry.key] = RecommendationProfile(entry.value);
        }
      }
      if (rawL is List) {
        _likedKeys
          ..clear()
          ..addAll(rawL.map((e) => '$e').where((e) => e.isNotEmpty));
      }
    } catch (_) {
      // 忽略损坏缓存，保持空状态可继续使用
    }
  }

  Map<String, dynamic> _buildPayload() => {
        'recommendationProfiles': _profiles,
        'history': _history.take(120).map((e) => e.toJson()).toList(),
        'following': _following
            .take(1000)
            .map((d) => {
                  'series_id': d.seriesId,
                  'series_title': d.title,
                  'cover': d.cover,
                  'description': d.description,
                  'first_vid': d.firstVid,
                  'first_vid_index': d.firstVidIndex,
                  'total': d.total,
                  'content_type': d.contentType,
                  'category_label': d.categoryLabel,
                })
            .toList(),
        'reservations': _reservations
            .take(200)
            .map((d) => {
                  'series_id': d.seriesId,
                  'series_title': d.title,
                  'cover': d.cover,
                  'description': d.description,
                  'first_vid': d.firstVid,
                  'first_vid_index': d.firstVidIndex,
                  'total': d.total,
                  'content_type': d.contentType,
                  'category_label': d.categoryLabel,
                })
            .toList(),
        'likes': _likedKeys.take(1000).toList(),
      };

  /// 800ms 异步防抖写盘，避免频繁点赞/追剧/5秒存进度阻塞 UI 线程造成掉帧
  void _save() {
    _dirty = true;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 800), () async {
      if (!_dirty) return;
      _dirty = false;
      try {
        final jsonStr = jsonEncode(_buildPayload());
        await _storeFile().writeAsString(jsonStr);
      } catch (_) {}
    });
  }

  /// 退出前同步落盘未保存改动，确保最后一条观看进度不丢失
  void flushNow() {
    _saveTimer?.cancel();
    _saveTimer = null;
    if (!_dirty) return;
    _dirty = false;
    try {
      _storeFile().writeAsStringSync(jsonEncode(_buildPayload()));
    } catch (_) {}
  }

  @override
  void dispose() {
    flushNow();
    super.dispose();
  }

  bool isFollowing(String seriesId) => _following.any((d) => d.seriesId == seriesId);

  String _likeKey(String seriesId, String vid) => vid.isNotEmpty ? '$seriesId:$vid' : seriesId;

  bool isLiked(String seriesId, String vid) => _likedKeys.contains(_likeKey(seriesId, vid));

  bool toggleLike(String seriesId, String vid, {DramaItem? drama}) {
    final key = _likeKey(seriesId, vid);
    final added = _likedKeys.add(key);
    if (!added) _likedKeys.remove(key);
    if (drama != null) _profile.update(drama, liked: added);
    _save();
    notifyListeners();
    return added;
  }

  bool toggleFollow(DramaItem drama, {bool syncCloud = true}) {
    final idx = _following.indexWhere((d) => d.seriesId == drama.seriesId);
    final added = idx < 0;
    _profile.update(drama, followed: added);
    if (idx >= 0) {
      _following.removeAt(idx);
    } else {
      _following.insert(0, drama);
    }
    _save();
    notifyListeners();
    if (syncCloud && drama.seriesId.isNotEmpty && onCloudFavoriteChanged != null) {
      unawaited(onCloudFavoriteChanged!(drama.seriesId, added).catchError((_) => false));
    }
    return added;
  }

  /// 切换追剧并返回 (是否已追剧, 云端同步是否成功)，用于需要区分云端/本地提示的入口（不重复发请求）。
  Future<(bool added, bool synced)> toggleFollowWithSync(DramaItem drama) async {
    final added = toggleFollow(drama, syncCloud: false);
    if (drama.seriesId.isEmpty || onCloudFavoriteChanged == null) {
      return (added, false);
    }
    try {
      final ok = await onCloudFavoriteChanged!(drama.seriesId, added);
      return (added, ok);
    } catch (_) {
      return (added, false);
    }
  }

  void recordHistory(
    DramaItem drama, {
    required String vid,
    required int episodeIndex,
    required int positionSec,
    required int durationSec,
  }) {
    if (drama.seriesId.isEmpty) return;
    if (positionSec > 0) _profile.update(drama, watched: _watchSignal(positionSec, durationSec));
    _history.removeWhere((e) => e.drama.seriesId == drama.seriesId);
    _history.insert(
      0,
      HistoryEntry(
        drama: drama,
        vid: vid,
        episodeIndex: episodeIndex,
        positionSec: positionSec,
        durationSec: durationSec,
        updatedAtMs: DateTime.now().millisecondsSinceEpoch,
      ),
    );
    if (_history.length > 120) _history.removeRange(120, _history.length);
    _save();
    notifyListeners();
    if (onCloudProgressChanged != null && vid.isNotEmpty) {
      final now = DateTime.now();
      final last = _lastCloudProgressUpload[drama.seriesId];
      // 同一部剧每 15 秒最多异步上传一次云端进度，兼顾真实同步与低网络开销
      if (last == null || now.difference(last).inSeconds >= 15) {
        _lastCloudProgressUpload[drama.seriesId] = now;
        unawaited(
          onCloudProgressChanged!(
            seriesId: drama.seriesId,
            vid: vid,
            vidIndex: episodeIndex,
            positionSec: positionSec,
            durationSec: durationSec,
            total: drama.total,
          ).catchError((_) => false),
        );
      }
    }
  }

  void removeHistory(String seriesId) {
    _profile.forgetWatch(seriesId);
    _history.removeWhere((e) => e.drama.seriesId == seriesId);
    _save();
    notifyListeners();
  }

  void clearHistory() {
    for (final profile in _profiles.values) {
      profile.forgetWatch();
    }
    _history.clear();
    _save();
    notifyListeners();
  }

  bool isReserved(String seriesId) => _reservations.any((d) => d.seriesId == seriesId);

  void toggleReservation(DramaItem drama) {
    final idx = _reservations.indexWhere((d) => d.seriesId == drama.seriesId);
    final reserved = idx < 0;
    if (idx >= 0) {
      _reservations.removeAt(idx);
    } else {
      _reservations.insert(0, drama);
    }
    _save();
    notifyListeners();
    if (drama.seriesId.isNotEmpty && onCloudReservationChanged != null) {
      unawaited(
        onCloudReservationChanged!(drama.seriesId, reserved).catchError((_) => false),
      );
    }
  }

  /// 将云端拉取的观看历史、收藏与预约列表合并入本地缓存（按 seriesId 去重，不覆盖本地更新记录）。
  void mergeCloudData({
    required List<Map<String, dynamic>> cloudHistory,
    required List<Map<String, dynamic>> cloudFavorites,
    List<Map<String, dynamic>> cloudReservations = const [],
  }) {
    var changed = false;
    final existingFavIdx = {
      for (int i = 0; i < _following.length; i++) _following[i].seriesId: i,
    };
    for (final raw in cloudFavorites) {
      final item = DramaItem.fromJson(raw);
      if (item.seriesId.isEmpty) continue;
      _profile.update(item, followed: true);
      changed = true;
      final idx = existingFavIdx[item.seriesId];
      if (idx != null) {
        final curCover = _following[idx].cover.toLowerCase();
        if ((curCover.isEmpty || curCover.contains('.heic')) && item.cover.isNotEmpty) {
          _following[idx] = item;
          changed = true;
        }
        continue;
      }
      _following.add(item);
      existingFavIdx[item.seriesId] = _following.length - 1;
      changed = true;
    }

    final existingResIdx = {
      for (int i = 0; i < _reservations.length; i++) _reservations[i].seriesId: i,
    };
    for (final raw in cloudReservations) {
      final item = DramaItem.fromJson(raw);
      if (item.seriesId.isEmpty) continue;
      final idx = existingResIdx[item.seriesId];
      if (idx != null) {
        final curCover = _reservations[idx].cover.toLowerCase();
        if ((curCover.isEmpty || curCover.contains('.heic')) && item.cover.isNotEmpty) {
          _reservations[idx] = item;
          changed = true;
        }
        continue;
      }
      _reservations.add(item);
      existingResIdx[item.seriesId] = _reservations.length - 1;
      changed = true;
    }

    final existingHist = {for (final h in _history) h.drama.seriesId: h};
    for (final raw in cloudHistory) {
      final drama = DramaItem.fromJson(raw);
      if (drama.seriesId.isEmpty) continue;
      final epIdx = int.tryParse('${raw['vid_index'] ?? raw['last_episode_index'] ?? raw['episode_index'] ?? 1}') ?? 1;
      final posSec = (double.tryParse('${raw['currentTime'] ?? raw['position_sec'] ?? raw['progress_sec'] ?? 0}') ?? 0).round();
      final durSec = (double.tryParse('${raw['duration'] ?? raw['duration_sec'] ?? 0}') ?? 0).round();
      final tsMs = int.tryParse('${raw['updatedAt'] ?? raw['updated_at_ms'] ?? raw['read_timestamp_ms'] ?? raw['last_watch_time'] ?? 0}') ?? 0;
      final vid = '${raw['episode_id'] ?? raw['last_vid'] ?? raw['vid'] ?? drama.firstVid}';
      final prev = existingHist[drama.seriesId];
      if (posSec > 0) {
        _profile.update(drama, watched: _watchSignal(posSec, durSec));
        changed = true;
      }
      if (prev != null && prev.updatedAtMs >= tsMs) continue;
      _history.removeWhere((e) => e.drama.seriesId == drama.seriesId);
      final entry = HistoryEntry(
        drama: drama,
        vid: vid,
        episodeIndex: epIdx > 0 ? epIdx : 1,
        positionSec: posSec,
        durationSec: durSec,
        updatedAtMs: tsMs > 0 ? tsMs : DateTime.now().millisecondsSinceEpoch,
      );
      _history.add(entry);
      existingHist[drama.seriesId] = entry;
      changed = true;
    }

    if (changed) {
      _history.sort((a, b) => b.updatedAtMs.compareTo(a.updatedAtMs));
      if (_history.length > 120) _history.removeRange(120, _history.length);
      if (_following.length > 1000) _following.removeRange(1000, _following.length);
      _save();
      notifyListeners();
    }
  }
}
