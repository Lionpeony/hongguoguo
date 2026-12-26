import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

/// 桌面端横向滚动增强容器（P0）：
/// - 鼠标悬停时自动将滚轮转为平滑横向滚动（不再需要 Shift+滚轮）；
/// - 两侧溢出时在悬停态浮现克制的左/右翻页箭头；
/// - 触控/移动端依然保留原生横向滑动手感。
class DesktopHorizontalScroll extends StatefulWidget {
  final double height;
  final double stepPx;
  final bool showEdgeArrows;
  final Widget Function(BuildContext context, ScrollController controller) builder;

  const DesktopHorizontalScroll({
    super.key,
    required this.height,
    this.stepPx = 320,
    this.showEdgeArrows = true,
    required this.builder,
  });

  @override
  State<DesktopHorizontalScroll> createState() => _DesktopHorizontalScrollState();
}

class _DesktopHorizontalScrollState extends State<DesktopHorizontalScroll> {
  final ScrollController _ctrl = ScrollController();
  bool _hovered = false;
  bool _canLeft = false;
  bool _canRight = false;

  @override
  void initState() {
    super.initState();
    _ctrl.addListener(_syncEdges);
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncEdges());
  }

  void _syncEdges() {
    if (!mounted || !_ctrl.hasClients) return;
    final pos = _ctrl.position;
    final nextLeft = pos.pixels > 2;
    final nextRight = pos.pixels < pos.maxScrollExtent - 2;
    if (nextLeft != _canLeft || nextRight != _canRight) {
      setState(() {
        _canLeft = nextLeft;
        _canRight = nextRight;
      });
    }
  }

  void _scrollBy(double delta) {
    if (!_ctrl.hasClients) return;
    final target = (_ctrl.offset + delta).clamp(0.0, _ctrl.position.maxScrollExtent);
    _ctrl.animateTo(
      target,
      duration: const Duration(milliseconds: 240),
      curve: Curves.easeOutCubic,
    );
  }

  void _onPointerSignal(PointerSignalEvent event) {
    if (event is! PointerScrollEvent || !_ctrl.hasClients) return;
    final pos = _ctrl.position;
    if (pos.maxScrollExtent <= 0) return;
    final delta = event.scrollDelta.dx.abs() > event.scrollDelta.dy.abs()
        ? event.scrollDelta.dx
        : event.scrollDelta.dy;
    final next = (_ctrl.offset + delta).clamp(0.0, pos.maxScrollExtent);
    if ((next - _ctrl.offset).abs() > 0.5) {
      _ctrl.jumpTo(next);
    }
  }

  @override
  void dispose() {
    _ctrl.removeListener(_syncEdges);
    _ctrl.dispose();
    super.dispose();
  }

  Widget _arrowBtn({required bool isLeft}) {
    final visible = widget.showEdgeArrows && _hovered && (isLeft ? _canLeft : _canRight);
    return Positioned(
      left: isLeft ? 4 : null,
      right: isLeft ? null : 4,
      top: 0,
      bottom: 0,
      child: Center(
        child: AnimatedOpacity(
          duration: const Duration(milliseconds: 140),
          opacity: visible ? 1.0 : 0.0,
          child: IgnorePointer(
            ignoring: !visible,
            child: Material(
              color: const Color(0xDC141418),
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: () => _scrollBy(isLeft ? -widget.stepPx : widget.stepPx),
                child: Container(
                  width: 28,
                  height: 28,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: const Color(0x22FFFFFF)),
                  ),
                  child: Icon(
                    isLeft ? LucideIcons.chevronLeft : LucideIcons.chevronRight,
                    size: 15,
                    color: const Color(0xFFF4EFE6),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return MouseRegion(
      onEnter: (_) {
        _syncEdges();
        setState(() => _hovered = true);
      },
      onExit: (_) => setState(() => _hovered = false),
      child: Listener(
        onPointerSignal: _onPointerSignal,
        child: SizedBox(
          height: widget.height,
          child: Stack(
            children: [
              NotificationListener<ScrollMetricsNotification>(
                onNotification: (_) {
                  _syncEdges();
                  return false;
                },
                child: widget.builder(context, _ctrl),
              ),
              _arrowBtn(isLeft: true),
              _arrowBtn(isLeft: false),
            ],
          ),
        ),
      ),
    );
  }
}

/// 轻量化一次性下拉渐显组件：
/// - 仅在首次进入视口时播放（通过 `seenKeys` 记录，来回滚动不重复闪烁）；
/// - 纯 GPU `Opacity(0.35 -> 1.0)` + `Transform.translate(12 -> 0)`，零 ScrollController 监听；
/// - 错峰延迟按当前行内列序号计算（`index % maxStagger * 28ms`），避免深滚动延迟过长。
class ScrollRevealItem extends StatefulWidget {
  final String revealKey;
  final Set<String> seenKeys;
  final int index;
  final int maxStagger;
  final Widget child;

  const ScrollRevealItem({
    super.key,
    required this.revealKey,
    required this.seenKeys,
    required this.index,
    this.maxStagger = 7,
    required this.child,
  });

  @override
  State<ScrollRevealItem> createState() => _ScrollRevealItemState();
}

class _ScrollRevealItemState extends State<ScrollRevealItem>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;
  Animation<double>? _curve;
  Timer? _delayTimer;

  @override
  void initState() {
    super.initState();
    final alreadySeen = widget.seenKeys.contains(widget.revealKey);
    if (!alreadySeen) {
      widget.seenKeys.add(widget.revealKey);
      final ctrl = AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 240),
      );
      _ctrl = ctrl;
      _curve = CurvedAnimation(parent: ctrl, curve: Curves.easeOutCubic);
      final delayMs = (widget.index % widget.maxStagger) * 28;
      if (delayMs == 0) {
        ctrl.forward();
      } else {
        _delayTimer = Timer(Duration(milliseconds: delayMs), () {
          if (mounted) ctrl.forward();
        });
      }
    }
  }

  @override
  void dispose() {
    _delayTimer?.cancel();
    _ctrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final curve = _curve;
    if (curve == null) return widget.child;
    return AnimatedBuilder(
      animation: curve,
      builder: (_, child) {
        final t = curve.value;
        return Opacity(
          opacity: 0.35 + 0.65 * t,
          child: Transform.translate(
            offset: Offset(0, 12.0 * (1.0 - t)),
            child: child,
          ),
        );
      },
      child: widget.child,
    );
  }
}
