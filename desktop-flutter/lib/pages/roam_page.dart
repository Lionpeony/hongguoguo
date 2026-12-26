import 'dart:async';
import 'dart:math' as math;
import 'dart:ui';
import 'package:figma_squircle/figma_squircle.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:forui/forui.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import '../widgets/cinema_surface.dart';
import '../widgets/emoji_map.dart';
import '../widgets/press_scale.dart';

/// 景深环形卡片漫游页（默认即图 1 同款「环内包围 5 卡剧场幕墙」，满血 GPU 合成层性能优化）
class RoamPage extends StatefulWidget {
  final HongguoCoreClient core;
  final bool active;
  final ValueChanged<DramaItem> onPlay;
  final ValueChanged<DramaItem> onOpenDetail;

  const RoamPage({
    super.key,
    required this.core,
    this.active = true,
    required this.onPlay,
    required this.onOpenDetail,
  });

  @override
  State<RoamPage> createState() => _RoamPageState();
}

class _RoamPageState extends State<RoamPage> with TickerProviderStateMixin {
  static const int _targetCount = 22;
  static const double _cardW = 192;
  static const double _cardH = 316;
  static const double _cardGap = 24;

  String _mode = 'all'; // all | live | comic
  bool _loading = true;
  bool _shuffling = false;
  String _error = '';
  List<DramaItem> _livePool = const [];
  List<DramaItem> _comicPool = const [];
  List<DramaItem> _deck = const [];
  int _livePage = 1;
  int _comicPage = 1;
  bool _liveHasMore = true;
  bool _comicHasMore = true;
  final Set<String> _seenIds = <String>{};

  // 默认进入即图 1 的「环内包围」视角（一屏 5 张，左右更大向外张开形成环抱感）
  bool _isInner = true;
  bool _showControls = false;
  double _innerPerspective = 820;
  double _outerPerspective = 1500;
  double _glassEdgeWidth = 140;
  double _dispersion = 0.25;
  double _maxBlur = 8; // 克制默认值，兼顾景深与 Windows 核显满帧
  double _farFade = 0.45;
  double _cardRadius = 26;

  // 连续旋转位置（张数索引）
  double _pos = 0.0;
  double _vel = 0.0;
  DateTime _lastWheel = DateTime.fromMillisecondsSinceEpoch(0);
  DateTime _lastWheelSample = DateTime.fromMillisecondsSinceEpoch(0);
  double _wheelAccum = 0.0;
  int _poolGen = 0;

  late final AnimationController _tickerCtrl;
  late final AnimationController _curveCtrl; // 0 = 环外(+1), 1 = 环内(-1)
  late final AnimationController _snapCtrl;
  double _snapFrom = 0;
  double _snapTo = 0;

  @override
  void initState() {
    super.initState();
    // 按需驱动：仅在惯性滑动中才 tick，静止看封面零 CPU/GPU 空转！
    _tickerCtrl = AnimationController(vsync: this, duration: const Duration(seconds: 10))
      ..addListener(_onTick);
    _curveCtrl = AnimationController(vsync: this, value: 1.0, duration: const Duration(milliseconds: 560));
    _snapCtrl = AnimationController(vsync: this, duration: const Duration(milliseconds: 340))
      ..addListener(() {
        final t = Curves.easeOutCubic.transform(_snapCtrl.value);
        setState(() => _pos = _snapFrom + (_snapTo - _snapFrom) * t);
      });
    _loadPools();
  }

  void _onTick() {
    if (!mounted) return;
    if (_vel.abs() > 0.0015) {
      _pos += _vel;
      _vel *= 0.89;
      setState(() {});
      if (_vel.abs() <= 0.0025) {
        _vel = 0;
        _snapToNearest();
      }
    } else if (_tickerCtrl.isAnimating) {
      _tickerCtrl.stop();
    }
  }

  void _ensureTicking() {
    if (!_tickerCtrl.isAnimating) {
      _tickerCtrl.repeat();
    }
  }

  @override
  void dispose() {
    _tickerCtrl.dispose();
    _curveCtrl.dispose();
    _snapCtrl.dispose();
    super.dispose();
  }

  List<DramaItem> _dedupeItems(Iterable<DramaItem> items) {
    final seen = <String>{};
    final out = <DramaItem>[];
    for (final item in items) {
      if (item.seriesId.isEmpty) continue;
      if (seen.add(item.seriesId)) {
        out.add(item);
      }
    }
    return out;
  }

  List<DramaItem> _currentPool() {
    if (_mode == 'live') return _livePool;
    if (_mode == 'comic') return _comicPool;
    return _dedupeItems([..._livePool, ..._comicPool]);
  }

  Future<void> _loadPools() async {
    final gen = ++_poolGen;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      // 同时拉取热播榜与片库首页，保证三个模式首屏都有充足不重复短剧
      final results = await Future.wait([
        widget.core.fetchBrowseWithGenres(category: 'hot-real-drama', page: 1),
        widget.core.fetchBrowseWithGenres(category: 'real-drama', page: 1),
        widget.core.fetchBrowseWithGenres(category: 'hot-comic-drama', page: 1),
        widget.core.fetchBrowseWithGenres(category: 'comic-drama', page: 1),
      ]);
      if (!mounted || gen != _poolGen) return;
      _livePool = _dedupeItems([...results[0].items, ...results[1].items]);
      _comicPool = _dedupeItems([...results[2].items, ...results[3].items]);
      _livePage = 1;
      _comicPage = 1;
      _liveHasMore = results[1].hasMore;
      _comicHasMore = results[3].hasMore;
      _seenIds.clear();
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

  Future<void> _fetchNextPoolPagesIfNeeded({required bool forceMore}) async {
    final pool = _currentPool();
    final unseenCount = pool.where((e) => !_seenIds.contains(e.seriesId)).length;
    if (!forceMore && unseenCount >= _targetCount) return;

    final gen = _poolGen;
    final tasks = <Future<void>>[];
    if ((_mode == 'all' || _mode == 'live') && _liveHasMore) {
      final nextPage = _livePage + 1;
      tasks.add(
        widget.core.fetchBrowseWithGenres(category: 'real-drama', page: nextPage).then((res) {
          if (!mounted || gen != _poolGen) return;
          _livePage = nextPage;
          _liveHasMore = res.hasMore && res.items.isNotEmpty;
          _livePool = _dedupeItems([..._livePool, ...res.items]);
        }),
      );
    }
    if ((_mode == 'all' || _mode == 'comic') && _comicHasMore) {
      final nextPage = _comicPage + 1;
      tasks.add(
        widget.core.fetchBrowseWithGenres(category: 'comic-drama', page: nextPage).then((res) {
          if (!mounted || gen != _poolGen) return;
          _comicPage = nextPage;
          _comicHasMore = res.hasMore && res.items.isNotEmpty;
          _comicPool = _dedupeItems([..._comicPool, ...res.items]);
        }),
      );
    }
    if (tasks.isNotEmpty) {
      try {
        await Future.wait(tasks);
      } catch (_) {
        // 翻页失败时静默回退现有去重池，避免打断漫游体验
      }
    }
  }

  Future<void> _handleShuffle() async {
    if (_shuffling) return;
    setState(() => _shuffling = true);
    try {
      await _fetchNextPoolPagesIfNeeded(forceMore: true);
    } finally {
      if (mounted) {
        setState(() {
          _rebuildDeck();
          _shuffling = false;
        });
      }
    }
  }

  void _rebuildDeck() {
    final rng = math.Random();
    final pool = _currentPool();
    if (pool.isEmpty) {
      _deck = const [];
      _pos = 0;
      _vel = 0;
      return;
    }

    // 严格按 seriesId 去重且取消取模硬凑：宁可少于 22 张也不重复展示同一部剧
    final unseen = pool.where((e) => !_seenIds.contains(e.seriesId)).toList()..shuffle(rng);
    List<DramaItem> out;
    if (unseen.length >= _targetCount) {
      out = unseen.take(_targetCount).toList();
    } else if (unseen.isEmpty) {
      _seenIds.clear();
      final fresh = [...pool]..shuffle(rng);
      out = fresh.take(_targetCount).toList();
    } else {
      final seenRest = pool.where((e) => _seenIds.contains(e.seriesId)).toList()..shuffle(rng);
      out = [...unseen, ...seenRest].take(_targetCount).toList();
    }

    _seenIds.addAll(out.map((e) => e.seriesId));
    _deck = out;
    _pos = 0;
    _vel = 0;
  }

  void _resetParams() {
    setState(() {
      _innerPerspective = 820;
      _outerPerspective = 1500;
      _glassEdgeWidth = 140;
      _dispersion = 0.25;
      _maxBlur = 8;
      _farFade = 0.45;
      _cardRadius = 26;
    });
  }

  void _toggleViewMode(bool inner) {
    if (_isInner == inner) return;
    setState(() => _isInner = inner);
    if (inner) {
      _curveCtrl.animateTo(1.0, curve: Curves.easeInOutCubic);
    } else {
      _curveCtrl.animateTo(0.0, curve: Curves.easeInOutCubic);
    }
  }

  int get _activeIndex {
    if (_deck.isEmpty) return 0;
    final n = _deck.length;
    return ((_pos.round() % n) + n) % n;
  }

  void _animateToPos(double target) {
    _vel = 0;
    _snapFrom = _pos;
    _snapTo = target;
    _snapCtrl.forward(from: 0);
  }

  void _snapToNearest() => _animateToPos(_pos.roundToDouble());

  void _stepCard(int delta) {
    if (_deck.isEmpty) return;
    _animateToPos(_pos.roundToDouble() + delta);
  }

  void _onWheel(PointerSignalEvent event) {
    if (!widget.active || _deck.length <= 1) return;
    if (event is PointerScrollInertiaCancelEvent) {
      _wheelAccum = 0.0;
      return;
    }
    if (event is! PointerScrollEvent) return;
    final now = DateTime.now();
    if (now.difference(_lastWheel).inMilliseconds < 280) {
      _wheelAccum = 0.0;
      return;
    }
    final dy = event.scrollDelta.dy;
    if (dy.abs() < 0.5) return;
    if (now.difference(_lastWheelSample).inMilliseconds > 360 ||
        (_wheelAccum != 0.0 && _wheelAccum.sign != dy.sign)) {
      _wheelAccum = 0.0;
    }
    _lastWheelSample = now;
    _wheelAccum += dy;
    if (_wheelAccum.abs() >= 32.0) {
      final dir = _wheelAccum > 0 ? 1 : -1;
      _wheelAccum = 0.0;
      _lastWheel = now;
      _stepCard(dir);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    if (_loading) {
      return Center(child: CircularProgressIndicator(color: colors.foreground, strokeWidth: 2));
    }
    if (_error.isNotEmpty || _deck.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error.isNotEmpty ? _error : '暂无可翻阅短剧', style: TextStyle(color: colors.mutedForeground)),
            const SizedBox(height: 12),
            OutlinedButton(onPressed: _loadPools, child: const Text('重新加载')),
          ],
        ),
      );
    }

    final current = _deck[_activeIndex];
    final p = context.appPalette;
    final isDark = p.isDark;

    return Focus(
      autofocus: widget.active,
      onKeyEvent: (_, event) {
        if (!widget.active || event is! KeyDownEvent) return KeyEventResult.ignored;
        if (event.logicalKey == LogicalKeyboardKey.arrowRight) {
          _stepCard(1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.arrowLeft) {
          _stepCard(-1);
          return KeyEventResult.handled;
        }
        if (event.logicalKey == LogicalKeyboardKey.enter || event.logicalKey == LogicalKeyboardKey.space) {
          widget.onPlay(current);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Listener(
        onPointerSignal: _onWheel,
        child: GestureDetector(
          behavior: HitTestBehavior.translucent,
          onHorizontalDragStart: (_) {
            _snapCtrl.stop();
            _vel = 0;
          },
          onHorizontalDragUpdate: (d) {
            setState(() => _pos -= d.delta.dx / (_cardW + _cardGap));
          },
          onHorizontalDragEnd: (d) {
            final vx = -d.velocity.pixelsPerSecond.dx / 2600.0;
            if (vx.abs() > 0.04) {
              _vel = vx.clamp(-0.5, 0.5);
              _ensureTicking();
            } else {
              _snapToNearest();
            }
          },
          child: Stack(
            fit: StackFit.expand,
            children: [
              // 1. RepaintBoundary 隔离氛围背景，拖动/旋转卡片期间零重绘！
              RepaintBoundary(
                child: ColoredBox(
                  color: p.bg,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      AnimatedSwitcher(
                        duration: const Duration(milliseconds: 420),
                        child: current.cover.isNotEmpty
                            ? ClipRect(
                                key: ValueKey(current.seriesId),
                                child: Transform.scale(
                                  scale: 1.2,
                                  child: ImageFiltered(
                                    imageFilter: ImageFilter.blur(sigmaX: 46, sigmaY: 46),
                                    child: Opacity(
                                      opacity: isDark ? 0.22 : 0.14,
                                      child: Image.network(
                                        widget.core.coverUrl(current.cover),
                                        fit: BoxFit.cover,
                                        width: double.infinity,
                                        height: double.infinity,
                                        cacheWidth: 120,
                                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                                      ),
                                    ),
                                  ),
                                ),
                              )
                            : const SizedBox.shrink(),
                      ),
                      DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: RadialGradient(
                            radius: 1.15,
                            colors: isDark
                                ? const [Color(0x280A0A0B), Color(0xF00A0A0B)]
                                : [
                                    p.bg.withValues(alpha: 0.22),
                                    p.bg.withValues(alpha: 0.92),
                                  ],
                          ),
                        ),
                      ),
                      CinemaFilmGrain(opacity: isDark ? 0.018 : 0.008),
                    ],
                  ),
                ),
              ),

              // 2. 核心 3D 环形幕墙（ClipRect 防止环内边缘大卡溢出遮挡左栏）
              ClipRect(
                child: AnimatedBuilder(
                  animation: _curveCtrl,
                  builder: (_, _) {
                    final tCurve = _curveCtrl.value; // 0=环外, 1=环内
                    final curvature = 1.0 - 2.0 * tCurve;
                    final perspective = lerpDouble(_outerPerspective, _innerPerspective, tCurve)!;
                    return LayoutBuilder(
                      builder: (_, box) => _buildRingStage(
                        box.maxWidth,
                        box.maxHeight,
                        curvature: curvature,
                        tCurve: tCurve,
                        perspective: perspective,
                      ),
                    );
                  },
                ),
              ),

              // 3. 环内模式专属：极轻量光学色散边缘（无每帧 BackdropFilter 拖慢核显）
              AnimatedBuilder(
                animation: _curveCtrl,
                builder: (_, _) {
                  final innerAlpha = _curveCtrl.value;
                  if (!isDark || innerAlpha <= 0.02 || _glassEdgeWidth <= 2 || _dispersion <= 0.01) {
                    return const SizedBox.shrink();
                  }
                  return IgnorePointer(
                    child: Opacity(
                      opacity: innerAlpha,
                      child: Stack(
                        children: [
                          Positioned(
                            left: 0,
                            top: 0,
                            bottom: 0,
                            width: _glassEdgeWidth,
                            child: _GlassEdgeOverlay(isLeft: true, dispersion: _dispersion),
                          ),
                          Positioned(
                            right: 0,
                            top: 0,
                            bottom: 0,
                            width: _glassEdgeWidth,
                            child: _GlassEdgeOverlay(isLeft: false, dispersion: _dispersion),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),

              // 4. 顶部极简控制栏
              Positioned(
                top: 18,
                left: 28,
                right: 28,
                child: Row(
                  children: [
                    _TinySegGroup<String>(
                      options: const [('all', '全部'), ('live', '真人剧'), ('comic', '漫剧')],
                      value: _mode,
                      onSelect: (m) {
                        if (_mode == m) return;
                        setState(() {
                          _mode = m;
                          _rebuildDeck();
                        });
                      },
                    ),
                    const SizedBox(width: 12),
                    _TinySegGroup<bool>(
                      options: const [(true, '环内包围'), (false, '环外景深')],
                      value: _isInner,
                      onSelect: _toggleViewMode,
                    ),
                    const Spacer(),
                    _TopPillBtn(
                      icon: LucideIcons.shuffle,
                      label: _shuffling ? '换剧中…' : '换一批',
                      onTap: _handleShuffle,
                    ),
                    const SizedBox(width: 8),
                    _TopPillBtn(
                      icon: LucideIcons.slidersHorizontal,
                      label: '参数',
                      active: _showControls,
                      onTap: () => setState(() => _showControls = !_showControls),
                    ),
                  ],
                ),
              ),

              // 5. 右上可折叠参数调节面板
              if (_showControls)
                Positioned(
                  top: 62,
                  right: 28,
                  child: _buildParameterPanel(colors),
                ),

              // 6. 底部极简焦点剧信息条
              Positioned(
                left: 36,
                right: 36,
                bottom: 24,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Expanded(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Text(
                                '${(_activeIndex + 1).toString().padLeft(2, '0')} / ${_deck.length.toString().padLeft(2, '0')}',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  color: colors.mutedForeground,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                              if (current.categoryLabel.isNotEmpty) ...[
                                const SizedBox(width: 10),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: p.surfaceElevated.withValues(alpha: isDark ? 0.55 : 0.90),
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(color: p.borderStrong),
                                  ),
                                  child: Text(
                                    current.categoryLabel,
                                    style: TextStyle(fontSize: 10.5, color: p.textSecondary),
                                  ),
                                ),
                              ],
                              if (current.total > 0) ...[
                                const SizedBox(width: 10),
                                Text('全 ${current.total} 集', style: TextStyle(fontSize: 11.5, color: p.textMuted)),
                              ],
                            ],
                          ),
                          const SizedBox(height: 6),
                          Text(
                            current.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 24,
                              fontWeight: FontWeight.w600,
                              letterSpacing: 0.2,
                              color: p.textPrimary,
                            ),
                          ),
                          if (current.description.isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              replaceBracketEmojiWithUnicode(current.description),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 12.5, color: p.textSecondary),
                            ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(width: 24),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(
                          onPressed: () => _stepCard(-1),
                          icon: Icon(LucideIcons.chevronLeft, size: 18, color: p.textSecondary),
                          tooltip: '上一张 (←)',
                        ),
                        IconButton(
                          onPressed: () => _stepCard(1),
                          icon: Icon(LucideIcons.chevronRight, size: 18, color: p.textSecondary),
                          tooltip: '下一张 (→)',
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: () => widget.onOpenDetail(current),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: p.textPrimary,
                            side: BorderSide(color: p.borderStrong),
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
                          ),
                          child: const Text('查看详情', style: TextStyle(fontSize: 12.5)),
                        ),
                        const SizedBox(width: 10),
                        PressScale(
                          pressedScale: 0.96,
                          child: FilledButton.icon(
                            onPressed: () => widget.onPlay(current),
                            icon: const Icon(LucideIcons.play, size: 15),
                            label: const Text('立即播放', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500)),
                            style: FilledButton.styleFrom(
                              backgroundColor: p.accent,
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 11),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
                            ),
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
      ),
    );
  }

  Widget _buildRingStage(
    double width,
    double height, {
    required double curvature,
    required double tCurve,
    required double perspective,
  }) {
    final n = _deck.length;
    final maxVisible = tCurve > 0.5 ? 3.5 : 4.5;
    final radius = lerpDouble(680.0, 960.0, tCurve)!;
    // 更柔和的每格倾角，保证 ±2 依然宽幅饱满向外张开
    final stepRad = lerpDouble(0.24, 0.20, tCurve)!;
    // 目标恒定屏幕缝隙（像素），彻底消除透视放大导致的 ±1 / ±2 之间裂开大洞
    const double screenGap = 18.0;

    final rawList = <_CardRenderItem>[];
    for (var i = 0; i < n; i++) {
      var rel = i - _pos;
      while (rel > n / 2) {
        rel -= n;
      }
      while (rel < -n / 2) {
        rel += n;
      }
      if (rel.abs() > maxVisible) continue;

      final theta = rel * stepRad;
      final cosT = math.cos(theta);
      final z = curvature * radius * (cosT - 1.0);
      final rotY = -curvature * theta;
      // 真实透视缩放系数与水平投影宽度
      final pScale = (perspective / (perspective - z)).clamp(0.45, 2.2);
      final projW = (_cardW * cosT.abs().clamp(0.35, 1.0)) * pScale;

      final normDist = (rel.abs() / maxVisible).clamp(0.0, 1.0);
      final blurSigma = (curvature > 0.25 && normDist > 0.35)
          ? ((normDist - 0.35) / 0.65 * _maxBlur * curvature).clamp(0.0, _maxBlur)
          : 0.0;
      final opacity = curvature > 0
          ? (1.0 - normDist * _farFade).clamp(0.28, 1.0)
          : (1.0 - (normDist * 0.14)).clamp(0.82, 1.0);

      rawList.add(_CardRenderItem(
        index: i,
        rel: rel,
        x: 0,
        z: z,
        rotY: rotY,
        blur: blurSigma,
        opacity: opacity,
        pScale: pScale,
        projW: projW,
      ));
    }

    // 按 rel 从中心向左右两侧累计屏幕位置，再反除 pScale 得到世界 x —— 保证所有相邻缝隙恒定锁定 18px！
    final byRel = [...rawList]..sort((a, b) => a.rel.compareTo(b.rel));
    final items = <_CardRenderItem>[];
    if (byRel.isNotEmpty) {
      // 找到最接近 0 的锚点索引
      var anchorIdx = 0;
      var bestAbs = 999.0;
      for (var k = 0; k < byRel.length; k++) {
        if (byRel[k].rel.abs() < bestAbs) {
          bestAbs = byRel[k].rel.abs();
          anchorIdx = k;
        }
      }
      final screenXs = List<double>.filled(byRel.length, 0);
      final a = byRel[anchorIdx];
      screenXs[anchorIdx] = a.rel * (_cardW + screenGap);
      for (var k = anchorIdx + 1; k < byRel.length; k++) {
        final prev = byRel[k - 1];
        final cur = byRel[k];
        screenXs[k] = screenXs[k - 1] + prev.projW * 0.5 + screenGap + cur.projW * 0.5;
      }
      for (var k = anchorIdx - 1; k >= 0; k--) {
        final next = byRel[k + 1];
        final cur = byRel[k];
        screenXs[k] = screenXs[k + 1] - next.projW * 0.5 - screenGap - cur.projW * 0.5;
      }
      for (var k = 0; k < byRel.length; k++) {
        final it = byRel[k];
        final worldX = screenXs[k] / it.pScale;
        items.add(it.copyWithX(worldX));
      }
    }

    // 远→近排序绘制
    items.sort((a, b) => a.z.compareTo(b.z));

    return Stack(
      alignment: Alignment.center,
      clipBehavior: Clip.none,
      children: [
        for (final it in items)
          _buildSingleCard(it, perspective),
      ],
    );
  }

  Widget _buildSingleCard(_CardRenderItem it, double perspective) {
    final p = context.appPalette;
    final drama = _deck[it.index];
    final isCenter = it.rel.abs() < 0.35;
    final matrix = Matrix4.identity()
      ..setEntry(3, 2, -1.0 / perspective)
      ..translateByDouble(it.x, -26.0, it.z, 1.0)
      ..rotateY(it.rotY);

    final smoothRadius = SmoothBorderRadius(cornerRadius: _cardRadius, cornerSmoothing: 0.72);
    Widget cardFace = ClipSmoothRect(
      radius: smoothRadius,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (drama.cover.isNotEmpty)
            Image.network(
              widget.core.coverUrl(drama.cover),
              fit: BoxFit.cover,
              cacheWidth: 420,
              errorBuilder: (_, _, _) => Container(color: p.surfaceElevated),
            )
          else
            Container(color: p.surfaceElevated),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Colors.transparent, Colors.transparent, Color(0xBA09090B)],
                stops: [0.0, 0.58, 1.0],
              ),
            ),
          ),
          Positioned(
            left: 14,
            right: 14,
            bottom: 14,
            child: Text(
              drama.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w500,
                color: Color(0xFFF4EFE6),
              ),
            ),
          ),
          Container(
            decoration: ShapeDecoration(
              shape: SmoothRectangleBorder(
                borderRadius: smoothRadius,
                side: BorderSide(
                  color: p.isDark
                      ? (isCenter ? const Color(0x38FFFFFF) : const Color(0x14FFFFFF))
                      : (isCenter ? const Color(0x2A000000) : const Color(0x14000000)),
                ),
              ),
            ),
          ),
        ],
      ),
    );

    if (it.blur > 0.8) {
      cardFace = ClipSmoothRect(
        radius: smoothRadius,
        child: ImageFiltered(
          imageFilter: ImageFilter.blur(sigmaX: it.blur, sigmaY: it.blur),
          child: cardFace,
        ),
      );
    }

    return RepaintBoundary(
      key: ValueKey('ring-${it.index}'),
      child: Transform(
        alignment: Alignment.center,
        transform: matrix,
        child: Opacity(
          opacity: it.opacity,
          child: GestureDetector(
            onTap: () {
              if (isCenter) {
                widget.onPlay(drama);
              } else {
                _animateToPos(_pos + it.rel);
              }
            },
            child: DecoratedBox(
              decoration: p.isDark
                  ? const BoxDecoration()
                  : ShapeDecoration(
                      shape: SmoothRectangleBorder(borderRadius: smoothRadius),
                      shadows: [
                        BoxShadow(
                          color: Colors.black.withValues(alpha: isCenter ? 0.16 : 0.08),
                          blurRadius: isCenter ? 24 : 14,
                          offset: const Offset(0, 10),
                        ),
                      ],
                    ),
              child: SizedBox(
                width: _cardW,
                height: _cardH,
                child: cardFace,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildParameterPanel(FColors colors) {
    Widget sliderRow(String label, String valText, double val, double min, double max, ValueChanged<double> onChanged) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Text(label, style: TextStyle(fontSize: 11, color: colors.mutedForeground)),
                const Spacer(),
                Text(
                  valText,
                  style: TextStyle(
                    fontSize: 11,
                    color: colors.foreground,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
            SizedBox(
              height: 22,
              child: SliderTheme(
                data: SliderTheme.of(context).copyWith(
                  trackHeight: 2,
                  thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 4.5),
                  overlayShape: const RoundSliderOverlayShape(overlayRadius: 9),
                  activeTrackColor: colors.foreground,
                  inactiveTrackColor: colors.border,
                  thumbColor: colors.foreground,
                ),
                child: Slider(value: val.clamp(min, max), min: min, max: max, onChanged: onChanged),
              ),
            ),
          ],
        ),
      );
    }

    final p = context.appPalette;
    return OpticalGlassBox(
      width: 268,
      borderRadius: 12,
      color: p.surface.withValues(alpha: 0.94),
      borderColor: p.borderStrong,
      shadowColor: Colors.black.withValues(alpha: p.isDark ? 0.36 : 0.12),
      padding: const EdgeInsets.all(14),
      elevated: true,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text('景深参数', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.textPrimary)),
              const Spacer(),
              TextButton(
                onPressed: _resetParams,
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                child: Text('恢复默认', style: TextStyle(fontSize: 11, color: p.textSecondary)),
              ),
            ],
          ),
          Divider(color: colors.border, height: 14),
          sliderRow('环内透视', '${_innerPerspective.round()}px', _innerPerspective, 500, 1400,
              (v) => setState(() => _innerPerspective = v)),
          sliderRow('环外透视', '${_outerPerspective.round()}px', _outerPerspective, 900, 2400,
              (v) => setState(() => _outerPerspective = v)),
          sliderRow('玻璃边宽', '${_glassEdgeWidth.round()}px', _glassEdgeWidth, 0, 220,
              (v) => setState(() => _glassEdgeWidth = v)),
          sliderRow('边缘色散', '${(_dispersion * 100).round()}%', _dispersion, 0, 0.6,
              (v) => setState(() => _dispersion = v)),
          sliderRow('最大模糊', '${_maxBlur.round()}px', _maxBlur, 0, 16,
              (v) => setState(() => _maxBlur = v)),
          sliderRow('远处淡化', '${(_farFade * 100).round()}%', _farFade, 0, 0.85,
              (v) => setState(() => _farFade = v)),
          sliderRow('连续圆角', '${_cardRadius.round()}px', _cardRadius, 8, 44,
              (v) => setState(() => _cardRadius = v)),
        ],
      ),
    );
  }
}

class _CardRenderItem {
  final int index;
  final double rel;
  final double x;
  final double z;
  final double rotY;
  final double blur;
  final double opacity;
  final double pScale;
  final double projW;

  const _CardRenderItem({
    required this.index,
    required this.rel,
    required this.x,
    required this.z,
    required this.rotY,
    required this.blur,
    required this.opacity,
    required this.pScale,
    required this.projW,
  });

  _CardRenderItem copyWithX(double newX) => _CardRenderItem(
        index: index,
        rel: rel,
        x: newX,
        z: z,
        rotY: rotY,
        blur: blur,
        opacity: opacity,
        pScale: pScale,
        projW: projW,
      );
}

/// 零 BackdropFilter 负担的光学色散渐变边缘
class _GlassEdgeOverlay extends StatelessWidget {
  final bool isLeft;
  final double dispersion;

  const _GlassEdgeOverlay({required this.isLeft, required this.dispersion});

  @override
  Widget build(BuildContext context) {
    final begin = isLeft ? Alignment.centerLeft : Alignment.centerRight;
    final end = isLeft ? Alignment.centerRight : Alignment.centerLeft;
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: begin,
          end: end,
          colors: [
            const Color(0xFFFF4D6D).withValues(alpha: dispersion * 0.24),
            const Color(0xFF4CC9F0).withValues(alpha: dispersion * 0.16),
            Colors.transparent,
          ],
          stops: const [0.0, 0.30, 1.0],
        ),
      ),
    );
  }
}

class _TinySegGroup<T> extends StatelessWidget {
  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onSelect;

  const _TinySegGroup({
    required this.options,
    required this.value,
    required this.onSelect,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: p.surface.withValues(alpha: p.isDark ? 0.85 : 0.94),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: p.borderStrong),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: options.map((opt) {
          final active = opt.$1 == value;
          return InkWell(
            borderRadius: BorderRadius.circular(6),
            onTap: () => onSelect(opt.$1),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 140),
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
              decoration: BoxDecoration(
                color: active ? p.surfaceElevated : Colors.transparent,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                opt.$2,
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: active ? FontWeight.w500 : FontWeight.w400,
                  color: active ? p.textPrimary : p.textSecondary,
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}

class _TopPillBtn extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _TopPillBtn({
    required this.icon,
    required this.label,
    this.active = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: active ? p.surfaceElevated : p.surface.withValues(alpha: p.isDark ? 0.82 : 0.94),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: p.borderStrong),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 13.5, color: active ? p.textPrimary : p.textSecondary),
            const SizedBox(width: 5),
            Text(
              label,
              style: TextStyle(
                fontSize: 11.5,
                color: active ? p.textPrimary : p.textSecondary,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
