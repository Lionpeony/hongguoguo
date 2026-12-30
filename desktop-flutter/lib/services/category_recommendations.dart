import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import '../local_store.dart';
import '../models/core_models.dart';

typedef CategoryReader = Future<BrowseResult> Function(
  String category,
  int page,
  String? sort,
);

/// One instance per channel and active account. Each source owns its cursor.
class CategoryRecommendations {
  static const int _maxPersistedSeen = 200;

  final String chart;
  final bool persist;
  final Random? _random;

  CategoryRecommendations(
    this.chart, {
    this.persist = false,
    Random? random,
  }) : _random = random;

  final _seen = <String>{};
  final _pending = List.generate(3, (_) => <DramaItem>[]);
  final _pages = [1, 1, 1];
  String? _latestSort;
  String? _loadedScope;
  String source = '';
  Future<void>? _tail;
  bool Function()? _tailValid;

  File? _stateFile(String scope) {
    final base = Platform.environment['LOCALAPPDATA'] ?? '';
    if (base.isEmpty) return null;
    final safeChart = chart.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');
    final safeScope = (scope.length > 16 ? scope.substring(0, 16) : scope)
        .replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');
    return File('$base\\hongguo-drama\\flutter-core\\category-seen-$safeChart-$safeScope.json');
  }

  Future<void> _loadSeenIfNeeded(String scope) async {
    if (!persist || _loadedScope == scope) return;
    _loadedScope = scope;
    final file = _stateFile(scope);
    if (file == null) return;
    try {
      if (!await file.exists()) return;
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is List) {
        for (final item in decoded) {
          final id = '$item'.trim();
          if (id.isNotEmpty) _seen.add(id);
        }
        _trimSeen();
        if (_seen.isNotEmpty && _random != null) {
          // 已有历史已刷记录时，随机错开片库起始页，避免每次冷启动都拉同一页
          _pages[0] = 1 + _random.nextInt(3);
        }
      }
    } catch (_) {}
  }

  void _trimSeen() {
    while (_seen.length > _maxPersistedSeen) {
      _seen.remove(_seen.first);
    }
  }

  Future<void> _saveSeen(String scope) async {
    if (!persist) return;
    final file = _stateFile(scope);
    if (file == null) return;
    try {
      await file.parent.create(recursive: true);
      await file.writeAsString(jsonEncode(_seen.toList(growable: false)));
    } catch (_) {}
  }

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
    await _loadSeenIfNeeded(scope);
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
      if (empty() && (refresh || received.any((r) => r != null && r.items.isNotEmpty))) {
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
        .mixCategory(_pending[0], _pending[1], _pending[2], random: _random)
        .take(20)
        .toList();
    _seen.addAll(items.map((e) => e.seriesId));
    _trimSeen();
    for (final pool in _pending) {
      pool.removeWhere((item) => _seen.contains(item.seriesId));
    }
    unawaited(_saveSeen(scope));
    return items;
  }
}
