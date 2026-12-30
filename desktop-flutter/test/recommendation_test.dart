import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/local_store.dart';
import 'package:hongguo_flutter/core_client.dart';

DramaItem drama(String id, String genre) =>
    DramaItem.fromJson({'series_id': id, 'genre': genre});

void main() {
  test(
    'source reports fallback without inferring personalization from login',
    () {
      final batch = RecommendationBatch.fromJson({
        'recommendationSource': 'hot-real-drama',
        'fallbackReason': 'empty',
        'pages': 3,
        'items': [
          {'series_id': '1'},
          {'title': 'missing id'},
        ],
      });
      expect(batch.items.single.seriesId, '1');
      expect(batch.sourceLabel, contains('3 页'));
      expect(
        RecommendationBatch.fromJson({'recommendationSource': 'upstream'})
            .sourceLabel,
        '上游推荐',
      );
      expect(
        AccountStatus.fromJson({'recommendationScope': 'user-a'})
            .recommendationScope,
        'user-a',
      );
      expect(AccountStatus.fromJson({}).recommendationScope, 'guest');
    },
  );

  test('each signal promotes related shows and keeps an exploration slot', () {
    for (final signal in ['like', 'watch', 'follow']) {
      final dir = Directory.systemTemp.createTempSync('ranking_test');
      addTearDown(() => dir.deleteSync(recursive: true));
      final store = LocalLibraryStore(
        overrideFile: File('${dir.path}/data.json'),
      );
      final sample = drama('seed', '古装');
      if (signal == 'like') store.toggleLike('seed', 'vid', drama: sample);
      if (signal == 'follow') store.toggleFollow(sample);
      if (signal == 'watch') {
        store.recordHistory(
          sample,
          vid: 'vid',
          episodeIndex: 1,
          positionSec: 20,
          durationSec: 50,
        );
      }
      final explore = drama('explore', '喜剧');
      final candidates = [
        explore,
        for (var i = 0; i < 6; i++) drama('item$i', '古装'),
      ];
      expect(store.rankRecommendations(candidates)[4], explore, reason: signal);
      store.dispose();
    }
  });

  test(
    'ranking isolates users and persists signals without sharing library data',
    () {
      final dir = Directory.systemTemp.createTempSync('recommend_test');
      addTearDown(() => dir.deleteSync(recursive: true));
      final file = File('${dir.path}/library.json');
      final store = LocalLibraryStore(overrideFile: file)..load();
      final watched = drama('1', '悬疑');
      final match = drama('2', '悬疑');
      final other = drama('3', '古装');
      store.recordHistory(
        watched,
        vid: 'v',
        episodeIndex: 1,
        positionSec: 35,
        durationSec: 40,
      );
      store.toggleFollow(watched);
      store.toggleLike('1', 'v', drama: watched);
      final input = [watched, other, match, match];
      expect(store.rankRecommendations(input), [match, other, watched]);
      store.recommendationScope = 'another';
      expect(store.rankRecommendations(input), [watched, other, match]);
      store.dispose();
      final loaded = LocalLibraryStore(overrideFile: file)..load();
      expect(loaded.rankRecommendations(input), [match, other, watched]);
      loaded.dispose();
    },
  );
}
