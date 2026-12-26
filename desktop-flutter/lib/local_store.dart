import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'core_client.dart';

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
  final File? _overrideFile;
  final List<HistoryEntry> _history = [];
  final List<DramaItem> _following = [];
  final List<DramaItem> _reservations = [];
  final Set<String> _likedKeys = {};
  bool _loaded = false;

  LocalLibraryStore({File? overrideFile}) : _overrideFile = overrideFile;

  List<HistoryEntry> get history => List.unmodifiable(_history);
  List<DramaItem> get following => List.unmodifiable(_following);
  List<DramaItem> get reservations => List.unmodifiable(_reservations);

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
      if (rawL is List) {
        _likedKeys
          ..clear()
          ..addAll(rawL.map((e) => '$e').where((e) => e.isNotEmpty));
      }
    } catch (_) {
      // 忽略损坏缓存，保持空状态可继续使用
    }
  }

  void _save() {
    try {
      final payload = {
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
      _storeFile().writeAsStringSync(jsonEncode(payload));
    } catch (_) {}
  }

  bool isFollowing(String seriesId) => _following.any((d) => d.seriesId == seriesId);

  String _likeKey(String seriesId, String vid) => vid.isNotEmpty ? '$seriesId:$vid' : seriesId;

  bool isLiked(String seriesId, String vid) => _likedKeys.contains(_likeKey(seriesId, vid));

  bool toggleLike(String seriesId, String vid) {
    final key = _likeKey(seriesId, vid);
    final added = _likedKeys.add(key);
    if (!added) _likedKeys.remove(key);
    _save();
    notifyListeners();
    return added;
  }

  void toggleFollow(DramaItem drama) {
    final idx = _following.indexWhere((d) => d.seriesId == drama.seriesId);
    if (idx >= 0) {
      _following.removeAt(idx);
    } else {
      _following.insert(0, drama);
    }
    _save();
    notifyListeners();
  }

  void recordHistory(
    DramaItem drama, {
    required String vid,
    required int episodeIndex,
    required int positionSec,
    required int durationSec,
  }) {
    if (drama.seriesId.isEmpty) return;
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
  }

  void removeHistory(String seriesId) {
    _history.removeWhere((e) => e.drama.seriesId == seriesId);
    _save();
    notifyListeners();
  }

  void clearHistory() {
    if (_history.isEmpty) return;
    _history.clear();
    _save();
    notifyListeners();
  }

  bool isReserved(String seriesId) => _reservations.any((d) => d.seriesId == seriesId);

  void toggleReservation(DramaItem drama) {
    final idx = _reservations.indexWhere((d) => d.seriesId == drama.seriesId);
    if (idx >= 0) {
      _reservations.removeAt(idx);
    } else {
      _reservations.insert(0, drama);
    }
    _save();
    notifyListeners();
  }

  /// 将云端拉取的观看历史、收藏与预约列表合并入本地缓存（按 seriesId 去重，不覆盖本地更新记录）。
  void mergeCloudData({
    required List<Map<String, dynamic>> cloudHistory,
    required List<Map<String, dynamic>> cloudFavorites,
    List<Map<String, dynamic>> cloudReservations = const [],
  }) {
    var changed = false;
    final existingFav = _following.map((e) => e.seriesId).toSet();
    for (final raw in cloudFavorites) {
      final item = DramaItem.fromJson(raw);
      if (item.seriesId.isEmpty || existingFav.contains(item.seriesId)) continue;
      _following.add(item);
      existingFav.add(item.seriesId);
      changed = true;
    }

    final existingRes = _reservations.map((e) => e.seriesId).toSet();
    for (final raw in cloudReservations) {
      final item = DramaItem.fromJson(raw);
      if (item.seriesId.isEmpty || existingRes.contains(item.seriesId)) continue;
      _reservations.add(item);
      existingRes.add(item.seriesId);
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
