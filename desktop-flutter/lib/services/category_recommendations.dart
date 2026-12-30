import 'dart:async';

import '../local_store.dart';
import '../models/core_models.dart';

typedef CategoryReader = Future<BrowseResult> Function(
  String category,
  int page,
  String? sort,
);

/// One instance per channel and active account. Each source owns its cursor.
class CategoryRecommendations {
  final String chart;
  CategoryRecommendations(this.chart);

  final _seen = <String>{};
  final _pending = List.generate(3, (_) => <DramaItem>[]);
  final _pages = [1, 1, 1];
  String? _latestSort;
  String source = '';
  Future<void>? _tail;
  bool Function()? _tailValid;

  Future<List<DramaItem>> next(
    CategoryReader read,
    LocalLibraryStore store,
    bool Function() current, {
    bool refresh = false,
  }) async {
    final category = chart.substring('hot-'.length);
    final scope = store.recommendationScope;
    bool valid() => current() && scope == store.recommendationScope;
    if (!valid()) return [];
    bool empty() => _pending.every((pool) => pool.isEmpty);
    if (empty() && _tail != null && _tailValid?.call() == true) {
      await _tail;
      if (!valid()) return [];
    }
    if (refresh && empty() && !_pages.any((p) => p > 1)) {
      _pages.fillRange(0, 3, 1);
      _latestSort = null;
    }
    if (empty()) {
      final first = Completer<void>();
      final received = List<BrowseResult?>.filled(3, null);
      Future<void> request(int index, [String? sort]) async {
        if (_pages[index] == 0 || !valid()) return;
        final BrowseResult page;
        try {
          page = await read(
            index == 1 ? chart : category,
            _pages[index],
            sort,
          ).timeout(const Duration(seconds: 8));
        } catch (_) {
          return;
        }
        if (!valid()) return;
        received[index] = page;
        _pages[index] =
            page.hasMore && page.items.isNotEmpty && _pages[index] < 50
            ? _pages[index] + 1
            : 0;
        _pending[index].addAll(
          page.items.where((e) => !_seen.contains(e.seriesId)),
        );
        if (!first.isCompleted && _pending[index].isNotEmpty) first.complete();
      }

      Future<void> catalog() async {
        await request(0);
        if (!valid() || _latestSort != null) return;
        for (final row in received[0]?.filterRows ?? const <FilterRowModel>[]) {
          if (row.key != 'sort') continue;
          for (final option in row.items) {
            if (option.value.isNotEmpty && option.label.contains('最新')) {
              _latestSort = option.value;
              await request(2, option.value);
              return;
            }
          }
        }
      }

      final work =
          Future.wait([
            request(1),
            catalog(),
            if (_latestSort != null) request(2, _latestSort),
          ]).then<void>((_) {
            if (!first.isCompleted) first.complete();
          });
      _tail = work;
      _tailValid = valid;
      await first.future;
      if (!valid()) return [];
      // Give near-simultaneous sources one short window to mix. Late pages
      // remain in the channel pool without reordering the visible feed.
      await Future.any([
        work,
        Future<void>.delayed(const Duration(milliseconds: 60)),
      ]);
      if (!valid()) return [];
      if (empty() && refresh) {
        _seen.clear();
        for (var i = 0; i < received.length; i++) {
          _pending[i].addAll(received[i]?.items ?? const []);
        }
      }
    }
    const names = ['片库', '热播榜', '最新'];
    final labels = [
      for (var i = 0; i < 3; i++)
        if (_pending[i].isNotEmpty) names[i],
    ];
    if (labels.isEmpty) return [];
    source = '${labels.join('、')} · 本地排序';
    final items = store
        .mixCategory(_pending[0], _pending[1], _pending[2])
        .take(20)
        .toList();
    _seen.addAll(items.map((e) => e.seriesId));
    for (final pool in _pending) {
      pool.removeWhere((item) => _seen.contains(item.seriesId));
    }
    return items;
  }
}
