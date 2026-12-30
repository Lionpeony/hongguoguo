import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/services/request_cache.dart';

void main() {
  test(
    'retry clears every VID alias without touching other episodes',
    () async {
      final cache = RequestCache<(int, String), String>(
        4,
        const Duration(minutes: 1),
      );
      expect(cache.existing((1, '')), isNull);
      await cache.get((1, ''), () async => 'index');
      await cache.get((1, 'first'), () async => 'vid');
      await cache.get((2, 'next'), () async => 'next');
      cache.invalidateWhere((key) => key.$1 == 1);
      expect(cache.existing((1, '')), isNull);
      expect(cache.existing((1, 'first')), isNull);
      expect(await cache.existing((2, 'next')), 'next');
    },
  );
  test(
    'prefetch and click share work, including a short warm window',
    () async {
      final cache = RequestCache<String, String>(2, const Duration(minutes: 1));
      final waiting = Completer<String>();
      var calls = 0;
      Future<String> read() {
        calls++;
        return waiting.future;
      }

      final preview = cache.get('ep1', read);
      final click = cache.get('ep1', read);
      expect(calls, 1);
      waiting.complete('ready');
      expect(await preview, await click);
      expect(await cache.get('ep1', read), 'ready');
      expect(calls, 1);
      await cache.get('ep2', read);
      await cache.get('ep3', read);
      await cache.get('ep1', read);
      expect(calls, 4);
    },
  );

  test(
    'failures, empty results, stale requests and retries cannot poison cache',
    () async {
      final cache = RequestCache<int, String?>(2, const Duration(minutes: 1));
      await expectLater(
        cache.get(1, () async => throw StateError('failed')),
        throwsStateError,
      );
      expect(await cache.get(1, () async => null), isNull);
      final old = Completer<String?>();
      final previous = cache.get(1, () => old.future);
      cache.clear();
      expect(await cache.get(1, () async => 'new'), 'new');
      old.complete('old');
      await previous;
      expect(await cache.get(1, () async => 'wrong'), 'new');
      cache.invalidate(1);
      expect(await cache.get(1, () async => 'retry'), 'retry');
    },
  );

  test('expired values are reloaded', () async {
    final cache = RequestCache<int, int>(1, Duration.zero);
    await cache.get(1, () async => 1);
    expect(await cache.get(1, () async => 2), 2);
  });
}
