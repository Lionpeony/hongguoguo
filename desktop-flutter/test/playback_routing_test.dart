import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/core_client.dart';
import 'package:hongguo_flutter/services/playback_retry.dart';

void main() {
  const item = DramaItem(
    seriesId: '12345678',
    title: 'test',
    cover: '',
    description: '',
    firstVid: '87654321',
    firstVidIndex: 3,
    total: 10,
    contentType: 'short_drama',
    heat: '',
  );

  test('feed handover rejects a different series or episode', () {
    const info = PlayInfo(
      seriesId: '12345678',
      episodeIndex: 3,
      url: 'local',
      vid: '87654321',
      codec: 'h264',
      quality: '720p',
      width: 720,
      height: 1280,
      encrypted: false,
    );
    final other = DramaItem.fromJson({'id': '23456789'});
    expect(info.matchesEpisode(item, 3), isTrue);
    expect(info.matchesEpisode(other, 3), isFalse);
    expect(info.matchesEpisode(item, 4), isFalse);
    expect(item.episodeVid(4, ''), isEmpty);
  });

  test(
    'missing episode VID delegates to index lookup only for another episode',
    () {
      expect(HongguoCoreClient.playbackQuery(item)['vid'], item.firstVid);
      final next = HongguoCoreClient.playbackQuery(item, vidIndexOverride: 4);
      expect(next['vid'], isEmpty);
      expect(next['vidIndex'], '4');
      expect(next.containsKey('failedRoute'), isFalse);
    },
  );

  test(
    'retry keeps the explicit episode and quality and reports the failed route',
    () {
      final query = HongguoCoreClient.playbackQuery(
        item,
        vidOverride: '87654322',
        vidIndexOverride: 4,
        quality: '720p',
        failedRoute: 'route-a',
      );
      expect(query['vid'], '87654322');
      expect(query['vidIndex'], '4');
      expect(query['quality'], '720p');
      expect(query['failedRoute'], 'route-a');
    },
  );

  test('stall and seek cannot cause a retry loop', () {
    final retry = PlaybackRetry();
    expect(retry.take(), isTrue);
    for (final seconds in [0, 0, 0, 50, 51, 52, 1, 2, 3, 4, 5]) {
      retry.observe(Duration(seconds: seconds));
      expect(retry.take(), isFalse);
    }
    retry.observe(const Duration(seconds: 6));
    expect(retry.take(), isTrue);
    expect(retry.take(), isFalse);
  });

  test('manual retry or changing episode starts a fresh retry budget', () {
    final retry = PlaybackRetry();
    expect(retry.take(), isTrue);
    expect(retry.take(), isFalse);
    retry.reset();
    expect(retry.take(), isTrue);
  });
}
