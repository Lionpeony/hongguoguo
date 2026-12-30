import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/local_store.dart';
import 'package:hongguo_flutter/models/core_models.dart';

DramaItem _item(String id, String title) => DramaItem(
      seriesId: id,
      title: title,
      cover: '',
      description: '',
      firstVid: 'vid-$id',
      firstVidIndex: 1,
      total: 60,
      contentType: 'short_drama',
      heat: '',
      categoryLabel: '都市',
    );

void main() {
  test('LocalLibraryStore persists history and following with deduplication', () {
    final tempDir = Directory.systemTemp.createTempSync('hongguo_store_test_');
    final file = File('${tempDir.path}\\store.json');
    try {
      final store = LocalLibraryStore(overrideFile: file)..load();
      expect(store.history, isEmpty);
      expect(store.following, isEmpty);

      final d1 = _item('1', '剧A');
      final d2 = _item('2', '剧B');
      store.recordHistory(d1, vid: 'v1', episodeIndex: 1, positionSec: 12, durationSec: 90);
      store.recordHistory(d2, vid: 'v2', episodeIndex: 2, positionSec: 30, durationSec: 90);
      store.recordHistory(d1, vid: 'v3', episodeIndex: 3, positionSec: 45, durationSec: 90);
      expect(store.history.length, 2);
      expect(store.history.first.drama.seriesId, '1');
      expect(store.history.first.episodeIndex, 3);

      store.toggleFollow(d1);
      store.toggleFollow(d2);
      expect(store.following.length, 2);
      store.toggleFollow(d1);
      expect(store.following.length, 1);

      store.flushNow();
      expect(file.existsSync(), isTrue);

      final reloaded = LocalLibraryStore(overrideFile: file)..load();
      expect(reloaded.history.length, 2);
      expect(reloaded.history.first.positionSec, 45);
      expect(reloaded.following.length, 1);
      expect(reloaded.following.first.seriesId, '2');

      reloaded.clearHistory();
      expect(reloaded.history, isEmpty);
    } finally {
      if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
    }
  });
}
