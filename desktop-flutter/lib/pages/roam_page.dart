import 'dart:math' as math;
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core_client.dart';

class RoamPage extends StatefulWidget {
  final HongguoCoreClient core;
  final ValueChanged<DramaItem> onPlay;
  final ValueChanged<DramaItem> onOpenDetail;

  const RoamPage({
    super.key,
    required this.core,
    required this.onPlay,
    required this.onOpenDetail,
  });

  @override
  State<RoamPage> createState() => _RoamPageState();
}

class _RoamPageState extends State<RoamPage> with SingleTickerProviderStateMixin {
  String _mode = 'all';
  bool _loading = true;
  String _error = '';
  List<DramaItem> _livePool = const [];
  List<DramaItem> _comicPool = const [];
  List<DramaItem> _deck = const [];
  int _activeIndex = 0;

  double _dragX = 0;
  double _dragY = 0;
  DateTime _lastWheel = DateTime.fromMillisecondsSinceEpoch(0);
  late final AnimationController _snapCtrl;
  double _snapFromX = 0;
  double _snapToX = 0;
  int _pendingStep = 0;

  @override
  void initState() {
    super.initState();
    _snapCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 220),
    )
      ..addListener(() {
        setState(() {
          final t = Curves.easeOutCubic.transform(_snapCtrl.value);
          _dragX = _snapFromX + (_snapToX - _snapFromX) * t;
          _dragY = _dragY * (1 - t);
        });
      })
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed && _pendingStep != 0) {
          final delta = _pendingStep;
          _pendingStep = 0;
          setState(() {
            _activeIndex = (_activeIndex + delta + _deck.length) % _deck.length;
            _dragX = 0;
            _dragY = 0;
          });
        }
      });
    _loadPools();
  }

  @override
  void dispose() {
    _snapCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadPools() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final results = await Future.wait([
        widget.core.fetchBrowse(category: 'hot-real-drama', page: 1),
        widget.core.fetchBrowse(category: 'hot-comic-drama', page: 1),
      ]);
      if (!mounted) return;
      _livePool = results[0];
      _comicPool = results[1];
      _rebuildDeck();
      setState(() => _loading = false);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '加载漫游片单失败：$e';
      });
    }
  }

  void _rebuildDeck() {
    final rng = math.Random();
    List<DramaItem> pool;
    if (_mode == 'live') {
      pool = [..._livePool];
    } else if (_mode == 'comic') {
      pool = [..._comicPool];
    } else {
      pool = [..._livePool, ..._comicPool];
    }
    pool.shuffle(rng);
    _deck = pool.take(10).toList();
    _activeIndex = 0;
    _dragX = 0;
    _dragY = 0;
  }

  void _stepCard(int delta) {
    if (_deck.length <= 1 || _snapCtrl.isAnimating) return;
    setState(() {
      _activeIndex = (_activeIndex + delta + _deck.length) % _deck.length;
      _dragX = 0;
      _dragY = 0;
    });
  }

  void _onDragEnd(DragEndDetails details) {
    final vx = details.velocity.pixelsPerSecond.dx;
    if (_dragX.abs() > 72 || vx.abs() > 420) {
      final goNext = _dragX < 0 || (_dragX.abs() <= 72 && vx < 0);
      _pendingStep = goNext ? 1 : -1;
      _snapFromX = _dragX;
      _snapToX = goNext ? -320 : 320;
      _snapCtrl.forward(from: 0);
    } else {
      _pendingStep = 0;
      _snapFromX = _dragX;
      _snapToX = 0;
      _snapCtrl.forward(from: 0);
    }
  }

  void _onWheel(PointerSignalEvent event) {
    if (event is! PointerScrollEvent || _deck.length <= 1) return;
    final now = DateTime.now();
    if (now.difference(_lastWheel).inMilliseconds < 170) return;
    if (event.scrollDelta.dy.abs() < 12) return;
    _lastWheel = now;
    _stepCard(event.scrollDelta.dy > 0 ? 1 : -1);
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(
        child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
      );
    }
    if (_error.isNotEmpty || _deck.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error.isNotEmpty ? _error : '暂无可翻阅短剧', style: const TextStyle(color: Color(0xFFA1A1AA))),
            const SizedBox(height: 12),
            OutlinedButton(onPressed: _loadPools, child: const Text('重新加载')),
          ],
        ),
      );
    }

    final current = _deck[_activeIndex % _deck.length];
    final offsets = const [-2, 2, -1, 1, 0];

    return Focus(
      autofocus: true,
      onKeyEvent: (_, event) {
        if (event is! KeyDownEvent) return KeyEventResult.ignored;
        if (event.logicalKey == LogicalKeyboardKey.arrowRight) {
          _stepCard(1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowLeft) {
          _stepCard(-1);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Listener(
        onPointerSignal: _onWheel,
        child: Stack(
          fit: StackFit.expand,
          children: [
            // 动态电影氛围背景
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 420),
              child: current.cover.isNotEmpty
                  ? Opacity(
                      key: ValueKey(current.seriesId),
                      opacity: 0.20,
                      child: Image.network(
                        widget.core.coverUrl(current.cover),
                        fit: BoxFit.cover,
                        width: double.infinity,
                        height: double.infinity,
                        cacheWidth: 240,
                        errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                      ),
                    )
                  : const SizedBox.shrink(),
            ),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.centerLeft,
                  end: Alignment.centerRight,
                  colors: [
                    Color(0x880B0B0D),
                    Color(0xCC0B0B0D),
                    Color(0xF50B0B0D),
                  ],
                  stops: [0.0, 0.52, 1.0],
                ),
              ),
            ),

            // 主分栏
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 40, vertical: 24),
              child: Row(
                children: [
                  // 左侧：120Hz 原生扇形卡叠
                  Expanded(
                    flex: 12,
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        SizedBox(
                          height: 440,
                          child: Stack(
                            alignment: Alignment.center,
                            clipBehavior: Clip.none,
                            children: [
                              for (final off in offsets)
                                _buildCard(off),
                            ],
                          ),
                        ),
                        const SizedBox(height: 18),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            IconButton(
                              onPressed: () => _stepCard(-1),
                              icon: const Icon(Icons.chevron_left_rounded),
                            ),
                            for (int i = 0; i < _deck.length; i++)
                              GestureDetector(
                                onTap: () => setState(() => _activeIndex = i),
                                child: AnimatedContainer(
                                  duration: const Duration(milliseconds: 200),
                                  margin: const EdgeInsets.symmetric(horizontal: 3),
                                  width: i == _activeIndex ? 20 : 6,
                                  height: 6,
                                  decoration: BoxDecoration(
                                    borderRadius: BorderRadius.circular(999),
                                    color: i == _activeIndex
                                        ? const Color(0xFFC41E27)
                                        : const Color(0x3DFFFFFF),
                                  ),
                                ),
                              ),
                            IconButton(
                              onPressed: () => _stepCard(1),
                              icon: const Icon(Icons.chevron_right_rounded),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${(_activeIndex + 1).toString().padLeft(2, '0')} / ${_deck.length.toString().padLeft(2, '0')} · 拖拽甩卡 · 滚轮 · 方向键 ← →',
                          style: const TextStyle(fontSize: 11, color: Color(0x70F5F5F7)),
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(width: 40),

                  // 右侧：当前焦点剧信息台
                  Expanded(
                    flex: 9,
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(
                              (_activeIndex + 1).toString().padLeft(2, '0'),
                              style: const TextStyle(
                                fontSize: 30,
                                fontWeight: FontWeight.w600,
                                color: Color(0x38FFFFFF),
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                            const SizedBox(width: 12),
                            if (current.categoryLabel.isNotEmpty)
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                                decoration: BoxDecoration(
                                  color: const Color(0x1AFFFFFF),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x28FFFFFF)),
                                ),
                                child: Text(
                                  current.categoryLabel,
                                  style: const TextStyle(fontSize: 11, color: Color(0xFFF5F5F7)),
                                ),
                              ),
                            if (current.total > 0) ...[
                              const SizedBox(width: 10),
                              Text('全 ${current.total} 集', style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                            ],
                          ],
                        ),
                        const SizedBox(height: 12),
                        Text(
                          current.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 36,
                            fontWeight: FontWeight.w700,
                            height: 1.2,
                            color: Color(0xFFF5F5F7),
                          ),
                        ),
                        const SizedBox(height: 14),
                        Text(
                          current.description.isNotEmpty
                              ? current.description
                              : '点击「立即播放」体验原生 libmpv 硬解秒开，或点击「查看详情」浏览完整选集。',
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 14, height: 1.7, color: Color(0xB3F5F5F7)),
                        ),
                        const SizedBox(height: 24),
                        Wrap(
                          spacing: 10,
                          runSpacing: 10,
                          children: [
                            FilledButton.icon(
                              onPressed: () => widget.onPlay(current),
                              icon: const Icon(Icons.play_arrow_rounded, size: 18),
                              label: const Text('立即播放'),
                              style: FilledButton.styleFrom(
                                backgroundColor: const Color(0xFFC41E27),
                                foregroundColor: Colors.white,
                                padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
                                shape: const StadiumBorder(),
                              ),
                            ),
                            OutlinedButton(
                              onPressed: () => widget.onOpenDetail(current),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: const Color(0xFFF5F5F7),
                                side: const BorderSide(color: Color(0x28FFFFFF)),
                                padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
                                shape: const StadiumBorder(),
                              ),
                              child: const Text('查看详情'),
                            ),
                          ],
                        ),
                        const SizedBox(height: 28),
                        const Divider(color: Color(0x14FFFFFF)),
                        const SizedBox(height: 16),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            for (final (slug, label) in const [
                              ('all', '全部'),
                              ('live', '真人剧'),
                              ('comic', '漫剧'),
                            ])
                              ChoiceChip(
                                label: Text(label),
                                selected: _mode == slug,
                                onSelected: (_) {
                                  if (_mode == slug) return;
                                  setState(() {
                                    _mode = slug;
                                    _rebuildDeck();
                                  });
                                },
                                selectedColor: const Color(0x24FFFFFF),
                                backgroundColor: const Color(0xFF141418),
                                side: BorderSide(
                                  color: _mode == slug ? const Color(0x40FFFFFF) : const Color(0x14FFFFFF),
                                ),
                                labelStyle: TextStyle(
                                  fontSize: 12,
                                  color: _mode == slug ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                                ),
                              ),
                            OutlinedButton.icon(
                              onPressed: () => setState(_rebuildDeck),
                              icon: const Icon(Icons.refresh_rounded, size: 14),
                              label: const Text('再抽一组', style: TextStyle(fontSize: 12)),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: const Color(0xFFF5F5F7),
                                side: const BorderSide(color: Color(0x22FFFFFF)),
                                shape: const StadiumBorder(),
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildCard(int offset) {
    final idx = (_activeIndex + offset + _deck.length) % _deck.length;
    final item = _deck[idx];
    final isFront = offset == 0;

    final baseDx = offset * 102.0;
    final baseDy = offset.abs() * 14.0;
    final baseAngle = offset * 0.12;
    final baseScale = 1.0 - offset.abs() * 0.09;

    final dx = isFront ? _dragX : baseDx;
    final dy = isFront ? _dragY : baseDy;
    final angle = isFront ? (_dragX / 1200.0).clamp(-0.24, 0.24) : baseAngle;
    final scale = isFront ? 1.0 : baseScale;
    final card = AnimatedContainer(
      duration: isFront ? Duration.zero : const Duration(milliseconds: 280),
      curve: const Cubic(0.23, 1.0, 0.32, 1.0),
      width: 268,
      height: 400,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(18),
        border: Border.all(
          color: isFront ? const Color(0x3DFFFFFF) : const Color(0x1CFFFFFF),
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: isFront ? 0.65 : 0.42),
            blurRadius: isFront ? 36 : 22,
            offset: const Offset(0, 18),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        fit: StackFit.expand,
        children: [
          const ColoredBox(color: Color(0xFF141418)),
          if (item.cover.isNotEmpty)
            Image.network(
              widget.core.coverUrl(item.cover),
              fit: BoxFit.cover,
              cacheWidth: 420,
              errorBuilder: (_, _, _) => const SizedBox.shrink(),
            ),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Colors.transparent, Color(0xCC0B0B0D)],
                stops: [0.55, 1.0],
              ),
            ),
          ),
          // 统一 GPU 遮罩压暗替代整卡 Opacity/filter（对齐 spec P0）
          IgnorePointer(
            child: AnimatedOpacity(
              duration: const Duration(milliseconds: 260),
              curve: const Cubic(0.23, 1.0, 0.32, 1.0),
              opacity: isFront ? 0.0 : (offset.abs() == 1 ? 0.28 : 0.52),
              child: const ColoredBox(color: Colors.black),
            ),
          ),
          Positioned(
            left: 16,
            right: 16,
            bottom: 16,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: Colors.white,
                  ),
                ),
                if (item.total > 0) ...[
                  const SizedBox(height: 3),
                  Text('全 ${item.total} 集', style: const TextStyle(fontSize: 11, color: Color(0xB8FFFFFF))),
                ],
              ],
            ),
          ),
        ],
      ),
    );

    return AnimatedContainer(
      key: ValueKey('roam-${item.seriesId}'),
      duration: isFront ? Duration.zero : const Duration(milliseconds: 280),
      curve: const Cubic(0.23, 1.0, 0.32, 1.0),
      transform: Matrix4.identity()
        ..translateByDouble(dx, dy, 0, 1)
        ..rotateZ(angle)
        ..scaleByDouble(scale, scale, 1, 1),
      transformAlignment: Alignment.center,
      child: isFront
          ? GestureDetector(
              onPanUpdate: (d) => setState(() {
                _dragX += d.delta.dx;
                _dragY += d.delta.dy * 0.16;
              }),
              onPanEnd: _onDragEnd,
              onTap: () => widget.onOpenDetail(item),
              child: card,
            )
          : GestureDetector(
              onTap: () => _stepCard(offset),
              child: card,
            ),
    );
  }
}
