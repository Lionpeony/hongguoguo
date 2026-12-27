import 'dart:ui' show FramePhase, FrameTiming;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

/// 全局开关：默认关闭，关闭时不注册 FrameTimings 回调，零运行时开销。
final ValueNotifier<bool> showPerfHud = ValueNotifier<bool>(false);

/// 实时渲染帧率与单帧耗时诊断浮标（FPS / CPU Build / GPU Raster）
class PerfHudOverlay extends StatefulWidget {
  const PerfHudOverlay({super.key});

  @override
  State<PerfHudOverlay> createState() => _PerfHudOverlayState();
}

class _PerfHudOverlayState extends State<PerfHudOverlay> {
  final List<FrameTiming> _recent = <FrameTiming>[];
  double _fps = 0;
  double _buildMs = 0;
  double _rasterMs = 0;
  bool _listening = false;

  @override
  void initState() {
    super.initState();
    showPerfHud.addListener(_syncListener);
    _syncListener();
  }

  void _syncListener() {
    final need = showPerfHud.value;
    if (need && !_listening) {
      _recent.clear();
      _fps = 0;
      _buildMs = 0;
      _rasterMs = 0;
      SchedulerBinding.instance.addTimingsCallback(_onTimings);
      _listening = true;
    } else if (!need && _listening) {
      SchedulerBinding.instance.removeTimingsCallback(_onTimings);
      _listening = false;
      _recent.clear();
    }
    if (mounted) setState(() {});
  }

  void _onTimings(List<FrameTiming> timings) {
    if (!mounted || !showPerfHud.value || timings.isEmpty) return;
    _recent.addAll(timings);
    const maxSamples = 24;
    if (_recent.length > maxSamples) {
      _recent.removeRange(0, _recent.length - maxSamples);
    }

    double sumBuild = 0;
    double sumRaster = 0;
    for (final t in _recent) {
      sumBuild += t.buildDuration.inMicroseconds / 1000.0;
      sumRaster += t.rasterDuration.inMicroseconds / 1000.0;
    }
    final count = _recent.length;
    final avgBuild = sumBuild / count;
    final avgRaster = sumRaster / count;

    double fps = 0;
    if (count >= 2) {
      final firstUs = _recent.first.timestampInMicroseconds(FramePhase.rasterFinish);
      final lastUs = _recent.last.timestampInMicroseconds(FramePhase.rasterFinish);
      final spanUs = lastUs - firstUs;
      if (spanUs > 0) {
        fps = ((count - 1) * 1000000.0 / spanUs).clamp(0, 360);
      }
    }

    setState(() {
      _fps = fps;
      _buildMs = avgBuild;
      _rasterMs = avgRaster;
    });
  }

  @override
  void dispose() {
    showPerfHud.removeListener(_syncListener);
    if (_listening) {
      SchedulerBinding.instance.removeTimingsCallback(_onTimings);
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<bool>(
      valueListenable: showPerfHud,
      builder: (context, visible, _) {
        if (!visible) return const SizedBox.shrink();
        final fpsColor = _fps >= 100
            ? const Color(0xFF4ADE80)
            : _fps >= 55
                ? const Color(0xFFFACC15)
                : const Color(0xFFF87171);
        return Positioned(
          left: 100,
          bottom: 14,
          child: IgnorePointer(
            child: RepaintBoundary(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: const Color(0xD90E0E10),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0x2EFFFFFF)),
                ),
                child: DefaultTextStyle(
                  style: const TextStyle(
                    fontSize: 11,
                    fontFamily: 'Consolas',
                    color: Color(0xFFECECEE),
                    height: 1.25,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        '${_fps.toStringAsFixed(0)} FPS',
                        style: TextStyle(
                          color: fpsColor,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(width: 10),
                      Text(
                        'CPU ${_buildMs.toStringAsFixed(1)}ms',
                        style: const TextStyle(color: Color(0xFFD4D4D8)),
                      ),
                      const SizedBox(width: 10),
                      Text(
                        'GPU ${_rasterMs.toStringAsFixed(1)}ms',
                        style: const TextStyle(color: Color(0xFFD4D4D8)),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
