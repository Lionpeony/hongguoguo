import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/core_client.dart';
import 'package:hongguo_flutter/local_store.dart';
import 'package:hongguo_flutter/services/category_recommendations.dart';

DramaItem card(String id, [String genre = '喜剧']) =>
    DramaItem.fromJson({'series_id': id, 'genre': genre});

void main() {
  late LocalLibraryStore store;
  setUp(() {
    final dir = Directory.systemTemp.createTempSync('category_test');
    store = LocalLibraryStore(overrideFile: File('${dir.path}/data.json'));
    addTearDown(() {
      store.dispose();
      dir.deleteSync(recursive: true);
    });
  });

  test(
    'a slow chart cannot block a usable catalog or lose its late items',
    () async {
      final chart = Completer<BrowseResult>();
      final feed = CategoryRecommendations('hot-real-drama');
      var calls = 0;
      Future<BrowseResult> read(String category, int page, String? sort) async {
        calls++;
        if (category.startsWith('hot-')) return chart.future;
        return BrowseResult(items: [card('early')]);
      }

      final first = await feed
          .next(read, store, () => true)
          .timeout(const Duration(seconds: 1));
      expect(first.single.seriesId, 'early');
      chart.complete(BrowseResult(items: [card('early'), card('late')]));
      final second = await feed.next(read, store, () => true);
      expect(second.single.seriesId, 'late');
      expect(calls, 2);
    },
  );

  test(
    'cloud signals affect only the current account and watched shows rank last',
    () {
      final pool = [
        card('seen', '古装'),
        card('other'),
        card('history', '古装'),
        card('match', '悬疑'),
      ];
      final cold = store.mixCategory(pool, [], [], random: Random(1));
      store.recommendationScope = 'a';
      store.mergeCloudData(
        cloudHistory: [
          {
            'series_id': 'seen',
            'series_title': '古装剧',
            'currentTime': 40,
            'duration': 50,
          },
        ],
        cloudFavorites: [
          {'series_id': 'favorite', 'series_title': '悬疑故事'},
        ],
      );
      final batch = store.mixCategory(pool, [], [], random: Random(1));
      expect(batch.first.seriesId, 'match');
      expect(batch[1].seriesId, 'history');
      expect(batch.last.seriesId, 'seen');
      store.recommendationScope = 'b';
      expect(store.mixCategory(pool, [], [], random: Random(1)), cold);
    },
  );

  test(
    'mix uses six interest, two hot, one latest and one exploration per ten',
    () {
      store.toggleFollow(card('fav', '悬疑'));
      final batch = store.mixCategory(
        [for (int i = 0; i < 12; i++) card('match$i', '悬疑'), card('explore')],
        [card('hot1'), card('hot2')],
        [card('new')],
        random: Random(4),
      );
      final ids = batch.take(10).map((e) => e.seriesId);
      expect(ids.where((id) => id.startsWith('match')), hasLength(6));
      expect(ids, containsAll(['hot1', 'hot2', 'new', 'explore']));
    },
  );

  test('each channel uses its own catalog, sort option and hot chart; pages deduplicate', () async {
    for (final slug in ['real-drama', 'comic-drama', 'ai-drama']) {
      final feed = CategoryRecommendations('hot-$slug');
      final requests = <String>[];
      Future<BrowseResult> read(String category, int page, String? sort) async {
        requests.add('$category/$page/$sort');
        return BrowseResult(
          items: [card('shared'), card('$category-$page-$sort')],
          hasMore: page == 1,
          filterRows: const [
            FilterRowModel(
              key: 'sort',
              items: [FilterOptionModel(value: 'recent', label: '最新')],
            ),
          ],
        );
      }

      final first = await feed.next(read, store, () => true);
      expect(
        requests,
        containsAll(['$slug/1/null', 'hot-$slug/1/null', '$slug/1/recent']),
      );
      expect(first.where((e) => e.seriesId == 'shared'), hasLength(1));
      final next = await feed.next(read, store, () => true);
      expect(
        next
            .map((e) => e.seriesId)
            .toSet()
            .intersection(first.map((e) => e.seriesId).toSet()),
        isEmpty,
      );
      expect(next, hasLength(3));
    }
  });

  test('pending candidates respond to new likes and early skips', () async {
    final feed = CategoryRecommendations('hot-real-drama');
    Future<BrowseResult> read(String category, int page, String? sort) async {
      if (category.startsWith('hot')) return const BrowseResult();
      return BrowseResult(
        items: [
          for (int i = 0; i < 50; i++) card('$i', i.isEven ? '古装' : '喜剧'),
        ],
      );
    }

    final first = await feed.next(read, store, () => true);
    final left = [
      for (int i = 0; i < 50; i++)
        if (!first.any((e) => e.seriesId == '$i')) i,
    ];
    final skip = left.firstWhere((i) => i.isEven);
    store.recordQuickSkip(card('$skip', '古装'));
    store.toggleLike('like', 'v', drama: card('like', '古装'));
    final second = await feed.next(read, store, () => true);
    expect(second.first.categoryLabel, '古装');
    expect(second.any((e) => e.seriesId == '$skip'), isFalse);
    expect(
      second.map((e) => e.seriesId),
      isNot(contains(first.first.seriesId)),
    );
  });

  test(
    'failed chart and stale response do not corrupt the category cursor',
    () async {
      final feed = CategoryRecommendations('hot-ai-drama');
      Future<BrowseResult> read(String category, int page, String? sort) async {
        if (category.startsWith('hot')) throw StateError('offline');
        expect(page, 1);
        expect(sort, isNull);
        return BrowseResult(items: [card('only')]);
      }

      expect(await feed.next(read, store, () => false), isEmpty);
      expect(
        (await feed.next(read, store, () => true)).single.seriesId,
        'only',
      );
    },
  );
}
