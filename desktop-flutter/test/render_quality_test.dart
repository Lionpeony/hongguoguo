import 'package:flutter_test/flutter_test.dart';
import 'package:hongguo_flutter/services/render_quality_controller.dart';

void main() {
  test('RenderQualityMode switches effective sigma cleanly', () {
    final ctrl = RenderQualityController(autoAttach: false);
    expect(ctrl.mode, RenderQualityMode.auto);
    expect(ctrl.effectiveTier, EffectiveBlurTier.full);
    expect(ctrl.effectiveSigma(28), 28);

    ctrl.setMode(RenderQualityMode.lite);
    expect(ctrl.effectiveTier, EffectiveBlurTier.off);
    expect(ctrl.blurEnabled, isFalse);
    expect(ctrl.effectiveSigma(28), 0.0);

    ctrl.setMode(RenderQualityMode.full);
    expect(ctrl.effectiveTier, EffectiveBlurTier.full);
    expect(ctrl.blurEnabled, isTrue);
    expect(ctrl.effectiveSigma(28), 28);
  });

  test('Auto mode steps down on slow frames and recovers after stable windows', () {
    final ctrl = RenderQualityController(autoAttach: false);
    const budget = Duration(microseconds: 8333); // 120 Hz
    final t0 = DateTime(2026, 12, 29, 20, 0, 0);

    // 30 slow frames -> full -> reduced
    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 16)),
      now: t0.add(const Duration(seconds: 3)),
      budgetOverride: budget,
    );
    expect(ctrl.effectiveTier, EffectiveBlurTier.reduced);
    expect(ctrl.effectiveSigma(28), 14);

    // Cooldown prevents instant double drop
    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 16)),
      now: t0.add(const Duration(seconds: 4)),
      budgetOverride: budget,
    );
    expect(ctrl.effectiveTier, EffectiveBlurTier.reduced);

    // After cooldown -> reduced -> off
    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 16)),
      now: t0.add(const Duration(seconds: 7)),
      budgetOverride: budget,
    );
    expect(ctrl.effectiveTier, EffectiveBlurTier.off);
    expect(ctrl.effectiveSigma(28), 0.0);

    // 2 consecutive fast windows after cooldown -> off -> reduced
    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 4)),
      now: t0.add(const Duration(seconds: 10)),
      budgetOverride: budget,
    );
    expect(ctrl.effectiveTier, EffectiveBlurTier.off);

    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 4)),
      now: t0.add(const Duration(seconds: 13)),
      budgetOverride: budget,
    );
    expect(ctrl.effectiveTier, EffectiveBlurTier.reduced);

    // 2 more fast windows after cooldown -> reduced -> full
    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 4)),
      now: t0.add(const Duration(seconds: 16)),
      budgetOverride: budget,
    );
    ctrl.recordFrameSpans(
      List.filled(30, const Duration(milliseconds: 4)),
      now: t0.add(const Duration(seconds: 19)),
      budgetOverride: budget,
    );
    expect(ctrl.effectiveTier, EffectiveBlurTier.full);
  });
}
