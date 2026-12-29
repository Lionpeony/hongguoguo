import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/widgets/smooth_wheel_scroll.dart';

void main() {
  testWidgets('SmoothScrollController interpolates smoothly with single start/end cycle', (tester) async {
    final ctrl = SmoothScrollController();
    addTearDown(ctrl.dispose);

    var starts = 0;
    var ends = 0;
    var updates = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NotificationListener<ScrollNotification>(
            onNotification: (n) {
              if (n is ScrollStartNotification) starts++;
              if (n is ScrollUpdateNotification) updates++;
              if (n is ScrollEndNotification) ends++;
              return false;
            },
            child: ListView.builder(
              controller: ctrl,
              itemExtent: 100,
              itemCount: 40,
              itemBuilder: (_, i) => Text('Item $i'),
            ),
          ),
        ),
      ),
    );

    expect(ctrl.offset, 0.0);

    final center = tester.getCenter(find.byType(ListView));
    final testPointer = TestPointer(1, PointerDeviceKind.mouse);
    await tester.sendEventToBinding(testPointer.hover(center));
    await tester.sendEventToBinding(testPointer.scroll(const Offset(0, 200)));

    await tester.pump(const Duration(milliseconds: 16));
    final midOffset = ctrl.offset;
    expect(midOffset, greaterThan(0.0));
    expect(midOffset, lessThan(200.0));
    expect(starts, 1);

    for (var i = 0; i < 60; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(ctrl.offset, closeTo(200.0, 1.0));
    expect(starts, 1);
    expect(ends, 1);
    expect(updates, greaterThan(5));

    // Verify scrollbar/user jumpTo immediately cancels any ongoing wheel smoothing
    await tester.sendEventToBinding(testPointer.scroll(const Offset(0, 300)));
    await tester.pump(const Duration(milliseconds: 16));
    ctrl.jumpTo(50.0);
    await tester.pump(const Duration(milliseconds: 100));
    expect(ctrl.offset, closeTo(50.0, 0.5));
  });
}
