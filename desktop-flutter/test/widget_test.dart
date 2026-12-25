import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/core_client.dart';
import 'package:hongguo_flutter/local_store.dart';

void main() {
  test('DramaItem parses fallback fields safely', () {
    final item = DramaItem.fromJson({
      'id': '7716027118269778969',
      'title': '测试短剧',
      'episode_count': '80',
      'tags': ['都市'],
      'first_episode': {'vid': '123456', 'vid_index': 2},
    });
    expect(item.seriesId, '7716027118269778969');
    expect(item.title, '测试短剧');
    expect(item.total, 80);
    expect(item.firstVid, '123456');
    expect(item.firstVidIndex, 2);
    expect(item.categoryLabel, '都市');
  });

  test('LocalLibraryStore tracks follow, reservation and history', () {
    final tempDir = Directory.systemTemp.createTempSync('hg_store_test_');
    addTearDown(() {
      if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
    });
    final store = LocalLibraryStore(overrideFile: File('${tempDir.path}\\store.json'));
    const drama = DramaItem(
      seriesId: '999000111',
      title: '单元测试剧',
      cover: '',
      description: '',
      firstVid: '111',
      firstVidIndex: 1,
      total: 10,
      contentType: 'short_drama',
      heat: '',
    );

    expect(store.isFollowing(drama.seriesId), false);
    store.toggleFollow(drama);
    expect(store.isFollowing(drama.seriesId), true);
    store.toggleReservation(drama);
    expect(store.isReserved(drama.seriesId), true);

    store.recordHistory(
      drama,
      vid: '111',
      episodeIndex: 3,
      positionSec: 45,
      durationSec: 120,
    );
    expect(store.history.length, 1);
    expect(store.history.first.episodeIndex, 3);
    store.clearHistory();
    expect(store.history, isEmpty);
  });
}
