import 'dart:math';

import '../models/core_models.dart';

/// Keep only ranking signals. The shared library has no reliable account attribution.
class RecommendationProfile {
  final Map<String, Map<String, dynamic>> _signals = {};

  RecommendationProfile([Object? data]) {
    if (data is Map<String, dynamic>) {
      for (final entry in data.entries) {
        if (entry.value is Map<String, dynamic>) {
          _signals[entry.key] = entry.value;
        }
      }
    }
  }

  Map<String, dynamic> toJson() => _signals;

  static String _genre(DramaItem item) {
    if (item.categoryLabel.isNotEmpty) return item.categoryLabel;
    return RegExp('悬疑|古装|重生|甜宠|复仇|穿越|逆袭|都市|爱情|家庭|职场|战神|萌宝|闪婚|总裁|玄幻|喜剧')
            .firstMatch('${item.title} ${item.description}')
            ?.group(0) ??
        '';
  }

  void update(DramaItem item, {int? watched, bool? liked, bool? followed}) {
    final signal = _signals.remove(item.seriesId) ?? {};
    final genre = _genre(item);
    if (genre.isNotEmpty) signal['genre'] = genre;
    if (watched != null && (signal['watched'] != 2 || watched == 2)) {
      signal['watched'] = watched;
    }
    if (liked != null) signal['liked'] = liked;
    if (followed != null) signal['followed'] = followed;
    _signals[item.seriesId] = signal;
    if (_signals.length > 300) _signals.remove(_signals.keys.first);
  }

  void forgetWatch([String? id]) {
    for (final key in _signals.keys.toList()) {
      if (id != null && key != id) continue;
      final row = _signals[key]!..remove('watched');
      if (row['liked'] != true && row['followed'] != true) _signals.remove(key);
    }
  }

  static int _weight(Map<String, dynamic> signal) =>
      (signal['followed'] == true ? 4 : 0) +
      (signal['liked'] == true ? 3 : 0) +
      (signal['watched'] == 2
          ? 2
          : signal['watched'] == -1
          ? -1
          : 0);

  Map<String, int> _weights() {
    final weights = <String, int>{};
    for (final signal in _signals.values) {
      final genre = signal['genre'];
      if (genre is! String || genre.isEmpty) continue;
      weights[genre] = (weights[genre] ?? 0) + _weight(signal);
    }
    return weights;
  }

  List<DramaItem> rank(List<DramaItem> candidates) {
    final weights = _weights();
    final seen = <String>{};
    final watched = <DramaItem>[];
    final explore = <DramaItem>[];
    final preferred = <({DramaItem item, int score, int order})>[];
    for (final item in candidates) {
      if (item.seriesId.isEmpty || !seen.add(item.seriesId)) continue;
      final score = weights[_genre(item)] ?? 0;
      if (_signals[item.seriesId]?['watched'] != null) {
        watched.add(item);
      } else if (score > 0) {
        preferred.add((item: item, score: score, order: preferred.length));
      } else {
        explore.add(item);
      }
    }
    preferred.sort(
      (a, b) => a.score == b.score
          ? a.order.compareTo(b.order)
          : b.score.compareTo(a.score),
    );
    final result = <DramaItem>[];
    var next = 0;
    for (final row in preferred) {
      if (result.length % 5 == 4 && next < explore.length) {
        result.add(explore[next++]);
      }
      result.add(row.item);
    }
    return result
      ..addAll(explore.skip(next))
      ..addAll(watched);
  }

  List<DramaItem> mixCategory(
    List<DramaItem> catalog,
    List<DramaItem> hot,
    List<DramaItem> latest, {
    Random? random,
  }) {
    final all = <String, DramaItem>{};
    for (final item in [...catalog, ...hot, ...latest]) {
      if (item.seriesId.isEmpty) continue;
      all.putIfAbsent(item.seriesId, () => item);
    }
    // Cloud records sometimes only have titles. Match their IDs to richer catalog tags.
    final weights = _weights();
    for (final item in all.values) {
      final signal = _signals[item.seriesId];
      if (signal == null || signal['genre'] != null) continue;
      final genre = _genre(item);
      if (genre.isNotEmpty) {
        weights[genre] = (weights[genre] ?? 0) + _weight(signal);
      }
    }
    int score(DramaItem item) => weights[_genre(item)] ?? 0;
    bool watched(DramaItem item) => _signals[item.seriesId]?['watched'] != null;
    final fresh = all.values.where((e) => !watched(e)).toList();
    final preferred = fresh.where((e) => score(e) > 0).toList()
      ..shuffle(random);
    preferred.sort((a, b) => score(b).compareTo(score(a)));
    final discovery =
        catalog.where((e) => score(e) == 0 && !watched(e)).toList()
          ..shuffle(random);
    final fallback = [...fresh];
    if (preferred.isEmpty) fallback.shuffle(random);
    fallback.sort(
      (a, b) => (score(a) < 0 ? 1 : 0).compareTo(score(b) < 0 ? 1 : 0),
    );
    final queues = [
      preferred.iterator,
      hot.where((e) => !watched(e)).iterator,
      latest.where((e) => !watched(e)).iterator,
      discovery.iterator,
      fallback.iterator,
    ];
    final used = <String>{};
    final result = <DramaItem>[];
    bool take(int source) {
      final queue = queues[source];
      while (queue.moveNext()) {
        final id = queue.current.seriesId;
        if (id.isNotEmpty && used.add(id)) {
          result.add(all[id]!);
          return true;
        }
      }
      return false;
    }

    // Six matches, two chart positions, one new release and one discovery.
    const slots = [0, 0, 1, 0, 2, 0, 0, 1, 0, 3];
    while (result.length < fresh.length) {
      final slot = slots[result.length % slots.length];
      if (!take(slot) && !take(0) && !take(4)) break;
    }
    return result..addAll(all.values.where(watched));
  }
}
