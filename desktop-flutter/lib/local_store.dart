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
  final List<HistoryEntry> _history = [];
  final List<DramaItem> _following = [];
  final List<DramaItem> _reservations = [];
  bool _loaded = false;

  List<HistoryEntry> get history => List.unmodifiable(_history);
  List<DramaItem> get following => List.unmodifiable(_following);
  List<DramaItem> get reservations => List.unmodifiable(_reservations);

  File _storeFile() {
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
    } catch (_) {
      // 忽略损坏缓存，保持空状态可继续使用
    }
  }

  void _save() {
    try {
      final payload = {
        'history': _history.take(120).map((e) => e.toJson()).toList(),
        'following': _following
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
      };
      _storeFile().writeAsStringSync(jsonEncode(payload));
    } catch (_) {}
  }

  bool isFollowing(String seriesId) => _following.any((d) => d.seriesId == seriesId);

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
}
