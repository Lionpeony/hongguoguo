import 'dart:math' as math;
import 'dart:ui';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/physics.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../theme/app_theme.dart';
import '../widgets/cinema_surface.dart';
import '../widgets/comment_text.dart';
import '../widgets/studio_motion.dart';
import '../widgets/studio_skeleton.dart';

/// 极简漫游发现页：左侧斜向错落叠卡舞台 + 右侧留白信息面板 + 弹簧惯性翻卡。
class RoamPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore? store;
  final bool active;
  final ValueChanged<DramaItem> onPlay;
  final ValueChanged<DramaItem> onOpenDetail;

  const RoamPage({
    super.key,
    required this.core,
    this.store,
    this.active = true,
    required this.onPlay,
    required this.onOpenDetail,
  });

  @override
  State<RoamPage> createState() => _RoamPageState();
}

class _RoamPageState extends State<RoamPage>
    with SingleTickerProviderStateMixin {
  static const int _targetCount = 22;
  static const double _dragUnit = 220.0;

  String _mode = 'all'; // all | live | comic | ai
  bool _loading = true;
  bool _shuffling = false;
  String _error = '';
  List<DramaItem> _livePool = const [];
  List<DramaItem> _comicPool = const [];
  List<DramaItem> _aiPool = const [];
  List<DramaItem> _deck = const [];
  int _livePage = 1;
  int _comicPage = 1;
  int _aiPage = 1;
  bool _liveHasMore = true;
  bool _comicHasMore = true;
  bool _aiHasMore = true;
  final Set<String> _seenIds = <String>{};
  int _poolGen = 0;

  // 连续卡位 + 弹簧惯性驱动（通过 ValueNotifier 局部刷新舞台）
  final ValueNotifier<double> _posNotifier = ValueNotifier<double>(0.0);
  late final AnimationController _springCtrl = AnimationController.unbounded(vsync: this)
    ..addListener(() {
      if (!mounted) return;
      _posNotifier.value = _springCtrl.value;
    });
  DateTime _lastWheel = DateTime.fromMillisecondsSinceEpoch(0);
  double _wheelAccum = 0.0;
  int _activeIdx = 0;
  int? _hoveredDeckIdx;
  final ValueNotifier<Offset> _frontTilt = ValueNotifier<Offset>(Offset.zero);

  @override
  void initState() {
    super.initState();
    _loadPools();
  }

  @override
  void dispose() {
    _springCtrl.dispose();
    _posNotifier.dispose();
    _frontTilt.dispose();
    super.dispose();
  }

  List<DramaItem> _dedupeItems(Iterable<DramaItem> items) {
    final seen = <String>{};
    final out = <DramaItem>[];
    for (final item in items) {
      if (item.seriesId.isEmpty) continue;
      if (seen.add(item.seriesId)) out.add(item);
    }
    return out;
  }

  List<DramaItem> _currentPool() {
    if (_mode == 'live') return _livePool;
    if (_mode == 'comic') return _comicPool;
    if (_mode == 'ai') return _aiPool;
    return _dedupeItems([..._livePool, ..._comicPool, ..._aiPool]);
  }

  Future<void> _loadPools() async {
    final gen = ++_poolGen;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final emptyRes = BrowseResult(items: const [], genres: const [], filterRows: const [], hasMore: false);
      Future<BrowseResult> safeBrowse(String category) => widget.core
          .fetchBrowseWithGenres(category: category, page: 1)
          .catchError((_) => emptyRes);
      final results = await Future.wait([
        safeBrowse('hot-real-drama'),
        safeBrowse('real-drama'),
        safeBrowse('hot-comic-drama'),
        safeBrowse('comic-drama'),
        safeBrowse('hot-ai-drama'),
        safeBrowse('ai-drama'),
      ]);
      if (!mounted || gen != _poolGen) return;
      _livePool = _dedupeItems([...results[0].items, ...results[1].items]);
      _comicPool = _dedupeItems([...results[2].items, ...results[3].items]);
      _aiPool = _dedupeItems([...results[4].items, ...results[5].items]);
      if (_livePool.isEmpty && _comicPool.isEmpty && _aiPool.isEmpty) {
        setState(() {
          _loading = false;
          _error = '加载漫游片单失败，请检查网络后重试';
        });
        return;
      }
      _livePage = 1;
      _comicPage = 1;
      _aiPage = 1;
      _liveHasMore = results[1].hasMore;
      _comicHasMore = results[3].hasMore;
      _aiHasMore = results[5].hasMore;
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
    if ((_mode == 'all' || _mode == 'ai') && _aiHasMore) {
      final nextPage = _aiPage + 1;
      tasks.add(
        widget.core.fetchBrowseWithGenres(category: 'ai-drama', page: nextPage).then((res) {
          if (!mounted || gen != _poolGen) return;
          _aiPage = nextPage;
          _aiHasMore = res.hasMore && res.items.isNotEmpty;
          _aiPool = _dedupeItems([..._aiPool, ...res.items]);
        }),
      );
    }
    if (tasks.isNotEmpty) {
      try {
        await Future.wait(tasks);
      } catch (_) {}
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
      _activeIdx = 0;
      _posNotifier.value = 0;
      return;
    }

    var unseen = pool.where((e) => !_seenIds.contains(e.seriesId)).toList()..shuffle(rng);
    if (unseen.length < 6) {
      _seenIds.clear();
      unseen = List<DramaItem>.from(pool)..shuffle(rng);
    }
    final out = unseen.take(_targetCount).toList();
    for (final d in out) {
      _seenIds.add(d.seriesId);
    }
    _deck = out;
    _activeIdx = 0;
    _springCtrl.stop();
    _posNotifier.value = 0;
  }

  void _animateToIndex(int targetIdx, {double velocity = 0}) {
    if (_deck.isEmpty) return;
    final clamped = targetIdx.clamp(0, _deck.length - 1);
    if (_activeIdx != clamped) {
      setState(() => _activeIdx = clamped);
    }
    // 临界阻尼（c >= 2*sqrt(k)）：丝滑直达目标档位，零过冲回弹
    const spring = SpringDescription(mass: 1.0, stiffness: 220, damping: 30);
    final sim = SpringSimulation(
      spring,
      _posNotifier.value,
      clamped.toDouble(),
      velocity,
    );
    _springCtrl.animateWith(sim);
  }

  void _stepCard(int delta) {
    if (_deck.isEmpty) return;
    _animateToIndex(_activeIdx + delta);
  }

  void _onWheel(PointerSignalEvent event) {
    if (!widget.active || event is! PointerScrollEvent || _deck.isEmpty) return;
    final now = DateTime.now();
    if (now.difference(_lastWheel).inMilliseconds < 180) return;
    final raw = event.scrollDelta.dy.abs() >= event.scrollDelta.dx.abs()
        ? event.scrollDelta.dy
        : event.scrollDelta.dx;
    if (raw.abs() < 1) return;
    _wheelAccum += raw;
    if (_wheelAccum.abs() >= 36) {
      final dir = _wheelAccum > 0 ? 1 : -1;
      _wheelAccum = 0;
      _lastWheel = now;
      _stepCard(dir);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final isDark = p.isDark;

    if (_loading) {
      return const StudioRoamSkeleton();
    }

    if (_error.isNotEmpty || _deck.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              _error.isNotEmpty ? _error : '暂无可翻阅短剧',
              style: TextStyle(color: p.textSecondary),
            ),
            const SizedBox(height: 12),
            OutlinedButton(onPressed: _loadPools, child: const Text('重新加载')),
          ],
        ),
      );
    }

    final current = _deck[_activeIdx.clamp(0, _deck.length - 1)];
    final total = _deck.length;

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
        if (event.logicalKey == LogicalKeyboardKey.enter ||
            event.logicalKey == LogicalKeyboardKey.space) {
          widget.onPlay(current);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Listener(
        onPointerSignal: _onWheel,
        child: GestureDetector(
          behavior: HitTestBehavior.translucent,
          onHorizontalDragStart: (_) => _springCtrl.stop(),
          onHorizontalDragUpdate: (d) {
            final next = (_posNotifier.value - d.delta.dx / _dragUnit)
                .clamp(-0.35, (total - 1) + 0.35);
            _posNotifier.value = next;
          },
          onHorizontalDragEnd: (d) {
            final vx = -d.velocity.pixelsPerSecond.dx / _dragUnit;
            var target = _posNotifier.value.round();
            if (vx > 0.9) {
              target = _posNotifier.value.ceil();
            } else if (vx < -0.9) {
              target = _posNotifier.value.floor();
            }
            _animateToIndex(target, velocity: vx.clamp(-6.0, 6.0));
          },
          child: Stack(
            fit: StackFit.expand,
            children: [
              // 动态封面流体环境光晕（RepaintBoundary 隔离，拖卡零重绘，随当前剧柔和呼吸）
              RepaintBoundary(
                child: ColoredBox(
                  color: p.bg,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      AnimatedSwitcher(
                        duration: const Duration(milliseconds: 520),
                        switchInCurve: Curves.easeOutCubic,
                        switchOutCurve: Curves.easeInCubic,
                        child: current.cover.isNotEmpty
                            ? ClipRect(
                                key: ValueKey(current.seriesId),
                                child: Transform.scale(
                                  scale: 1.24,
                                  child: ImageFiltered(
                                    imageFilter: ImageFilter.blur(sigmaX: 34, sigmaY: 34),
                                    child: Opacity(
                                      opacity: isDark ? 0.24 : 0.19,
                                      child: Image.network(
                                        widget.core.coverUrl(current.cover),
                                        fit: BoxFit.cover,
                                        width: double.infinity,
                                        height: double.infinity,
                                        cacheWidth: 96,
                                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                                      ),
                                    ),
                                  ),
                                ),
                              )
                            : const SizedBox.shrink(),
                      ),
                      // 双层柔和遮罩：卡片背后留出透光情绪雾，四周平滑归于纯净画布
                      DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: RadialGradient(
                            center: const Alignment(-0.18, -0.04),
                            radius: 0.92,
                            colors: [
                              p.bg.withValues(alpha: isDark ? 0.24 : 0.34),
                              p.bg.withValues(alpha: isDark ? 0.78 : 0.84),
                              p.bg.withValues(alpha: 0.97),
                            ],
                            stops: const [0.0, 0.58, 1.0],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              // 主体布局：居中紧凑咬合舞台 + 底部悬浮胶囊 Dock（1:1 复刻视频空间重心）
              Padding(
                padding: const EdgeInsets.fromLTRB(32, 20, 32, 22),
                child: Column(
                  children: [
                    // 1. 中央居中咬合舞台（最大宽 980px 居中，右悬浮卡直接轻压在第 5–7 张实卡之上）
                    Expanded(
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 980),
                          child: LayoutBuilder(
                            builder: (context, constraints) {
                              final wide = constraints.maxWidth >= 740;
                              final cardH = (constraints.maxHeight * 0.78).clamp(320.0, 440.0);
                              final cardW = (cardH * 0.62).clamp(210.0, 274.0);

                              if (!wide) {
                                return Column(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    SizedBox(
                                      height: cardH,
                                      child: _buildDeckStage(cardW, cardH, stageWidth: constraints.maxWidth),
                                    ),
                                    const SizedBox(height: 16),
                                    _buildInfoPanel(current, total, p, isDark, width: constraints.maxWidth),
                                  ],
                                );
                              }

                              final infoW = (constraints.maxWidth * 0.30).clamp(284.0, 316.0);
                              final infoMinH = cardH * 0.74;
                              final infoMaxH = cardH * 0.88;
                              return Stack(
                                clipBehavior: Clip.none,
                                alignment: Alignment.center,
                                children: [
                                  Positioned.fill(
                                    child: _buildDeckStage(
                                      cardW,
                                      cardH,
                                      stageWidth: constraints.maxWidth,
                                    ),
                                  ),
                                  // 右卡自适应高度（短简介不空洞、长简介不溢出），第 5–8 张卡从右下方阶梯探出
                                  Positioned(
                                    right: 16,
                                    top: (constraints.maxHeight - cardH) / 2 - 36,
                                    child: _buildInfoPanel(
                                      current,
                                      total,
                                      p,
                                      isDark,
                                      width: infoW,
                                      minHeight: infoMinH,
                                      maxHeight: infoMaxH,
                                    ),
                                  ),
                                ],
                              );
                            },
                          ),
                        ),
                      ),
                    ),

                    const SizedBox(height: 14),
                    // 2. 底部悬浮胶囊 Dock 栏（分类筛选 + 换一批 + 进度计数）
                    Center(
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        decoration: BoxDecoration(
                          color: isDark ? const Color(0xFF1A1A1F) : Colors.white,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(
                            color: isDark ? const Color(0x24FFFFFF) : const Color(0x16000000),
                            width: 0.9,
                          ),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: isDark ? 0.42 : 0.08),
                              blurRadius: 24,
                              offset: const Offset(0, 8),
                            ),
                          ],
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            // 水银滑动胶囊分段器（全部 / 真人剧 / 漫剧 / AI剧）
                            SizedBox(
                              width: 248,
                              height: 30,
                              child: Stack(
                                children: [
                                  AnimatedAlign(
                                    duration: const Duration(milliseconds: 260),
                                    curve: Curves.easeOutCubic,
                                    alignment: switch (_mode) {
                                      'live' => const Alignment(-1 / 3, 0),
                                      'comic' => const Alignment(1 / 3, 0),
                                      'ai' => Alignment.centerRight,
                                      _ => Alignment.centerLeft,
                                    },
                                    child: Container(
                                      width: 62,
                                      height: 30,
                                      decoration: BoxDecoration(
                                        color: isDark ? const Color(0xFFECECEE) : const Color(0xFF141416),
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                    ),
                                  ),
                                  Row(
                                    children: [
                                      for (final (slug, label) in const [
                                        ('all', '全部'),
                                        ('live', '真人剧'),
                                        ('comic', '漫剧'),
                                        ('ai', 'AI剧'),
                                      ])
                                        Expanded(
                                          child: MouseRegion(
                                            cursor: SystemMouseCursors.click,
                                            child: GestureDetector(
                                              behavior: HitTestBehavior.opaque,
                                              onTap: () {
                                                if (_mode == slug) return;
                                                setState(() {
                                                  _mode = slug;
                                                  _hoveredDeckIdx = null;
                                                  _rebuildDeck();
                                                });
                                              },
                                              child: Center(
                                                child: AnimatedDefaultTextStyle(
                                                  duration: const Duration(milliseconds: 200),
                                                  style: TextStyle(
                                                    fontSize: 12.5,
                                                    fontFamily: kAppFontFamily,
                                                    fontFamilyFallback: kAppFontFallback,
                                                    fontWeight: _mode == slug ? FontWeight.w600 : FontWeight.w500,
                                                    color: _mode == slug
                                                        ? (isDark ? const Color(0xFF0F0F11) : Colors.white)
                                                        : p.textSecondary,
                                                  ),
                                                  child: Text(label),
                                                ),
                                              ),
                                            ),
                                          ),
                                        ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                            Container(
                              width: 1,
                              height: 16,
                              margin: const EdgeInsets.symmetric(horizontal: 8),
                              color: p.border,
                            ),
                            InkWell(
                              borderRadius: BorderRadius.circular(999),
                              onTap: _shuffling ? null : _handleShuffle,
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(LucideIcons.refreshCw, size: 13, color: p.textSecondary),
                                    const SizedBox(width: 5),
                                    Text(
                                      _shuffling ? '换片中…' : '换一批',
                                      style: TextStyle(fontSize: 12, color: p.textSecondary),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            Container(
                              width: 1,
                              height: 16,
                              margin: const EdgeInsets.symmetric(horizontal: 8),
                              color: p.border,
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 8),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    width: 6,
                                    height: 6,
                                    decoration: BoxDecoration(
                                      color: p.accent,
                                      shape: BoxShape.circle,
                                    ),
                                  ),
                                  const SizedBox(width: 7),
                                  Text(
                                    '${(_activeIdx + 1).toString().padLeft(2, '0')} / ${total.toString().padLeft(2, '0')}',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: p.textPrimary,
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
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

  Widget _buildDeckStage(double cardW, double cardH, {required double stageWidth}) {
    final p = context.appPalette;
    final isDark = p.isDark;
    final cardSurface = isDark ? const Color(0xFF1A1A1F) : Colors.white;

    return ValueListenableBuilder<double>(
      valueListenable: _posNotifier,
      builder: (context, pos, _) {
        final baseIdx = pos.floor();
        final visibleIndices = <int>[];
        for (int i = baseIdx + 7; i >= baseIdx - 1; i--) {
          if (i >= 0 && i < _deck.length) visibleIndices.add(i);
        }

        return LayoutBuilder(
          builder: (context, box) {
            const startLeft = 18.0;
            // 让第 5–7 张卡自然延伸到右侧悬浮信息卡的下方，形成紧密咬合
            final stepX = ((stageWidth - startLeft - cardW * 0.72) / 6.2).clamp(72.0, 112.0);

            return Stack(
              clipBehavior: Clip.none,
              alignment: Alignment.centerLeft,
              children: [
                for (final idx in visibleIndices)
                  Builder(
                    builder: (_) {
                      final rel = idx - pos; // 0=主卡, >0=后排队列, <0=左侧滑出
                      final item = _deck[idx];
                      double tx;
                      double ty;
                      double scale;
                      double opacity;
                      double rotZ;
                      double rotY;

                      if (rel < 0) {
                        tx = rel * (cardW * 0.78);
                        ty = rel.abs() * 14.0;
                        scale = (1.0 + rel * 0.06).clamp(0.88, 1.0);
                        opacity = (1.0 + rel * 1.25).clamp(0.0, 1.0);
                        rotZ = rel * 0.04;
                        rotY = 0;
                      } else {
                        final depth = rel.clamp(0.0, 7.0);
                        // 曲线递减间距：近处舒展，远处自然收拢到右卡正下方
                        tx = depth * stepX * (1.0 - depth * 0.028);
                        // 平滑折扇弧线（无尖点突变）：第 2 张温和低过主卡底边，第 3–8 张柔和向上收起
                        final smoothStep = depth <= 1.0
                            ? Curves.easeInOutSine.transform(depth)
                            : 1.0;
                        ty = depth <= 1.0
                            ? (-8.0 + smoothStep * 22.0) // 0 -> -8, 1 -> +14（平滑无顿挫）
                            : (14.0 - (depth - 1.0) * 9.5);
                        scale = (1.0 - depth * 0.048).clamp(0.64, 1.0);
                        // 保持纯白实体卡质感，仅最远边缘略淡出
                        opacity = depth <= 5.8 ? 1.0 : (1.0 - (depth - 5.8) * 0.45).clamp(0.30, 1.0);
                        // 折扇展开倾角：主卡微左倾(-0.8°)，后排逐张向右展开(+1.6° -> +5.2°)
                        rotZ = depth <= 1.0
                            ? (-0.014 + depth * 0.042)
                            : (0.028 + (depth - 1.0) * 0.010);
                        rotY = -depth * 0.032;
                      }

                      final isFront = rel.abs() < 0.35;
                      final isBackHovered = !isFront && _hoveredDeckIdx == idx;
                      // 连续跟随位移插值透明度，彻底消除翻卡后剧名慢半拍闪烁
                      final frontFade = (1.0 - rel.abs() * 1.45).clamp(0.0, 1.0);
                      final cardNo = (idx + 1).toString().padLeft(2, '0');
                      final pillBlackBg = isDark ? const Color(0xFFECECEE) : const Color(0xFF141416);
                      final pillBlackFg = isDark ? const Color(0xFF0F0F11) : Colors.white;
                      final kindBadge = (item.contentType == 'ai_drama' || item.contentType == 'ai_series' || item.contentType == 'ai_playlet')
                          ? 'AI剧'
                          : (item.contentType == 'comic_drama' ? '漫剧' : '短剧');
                      return Positioned(
                        left: startLeft + tx,
                        top: (box.maxHeight - cardH) / 2 - 26 + ty,
                        child: Opacity(
                          opacity: opacity,
                          child: ValueListenableBuilder<Offset>(
                            valueListenable: _frontTilt,
                            builder: (context, tilt, child) {
                              final extraRotX = isFront ? -tilt.dy * 0.075 : 0.0;
                              final extraRotY = isFront ? tilt.dx * 0.075 : 0.0;
                              return Transform(
                                alignment: Alignment.center,
                                transform: Matrix4.identity()
                                  ..setEntry(3, 2, 0.0012)
                                  ..rotateX(extraRotX)
                                  ..rotateY(rotY + extraRotY)
                                  ..rotateZ(rotZ)
                                  ..scaleByDouble(scale, scale, 1.0, 1.0),
                                child: child,
                              );
                            },
                            child: MouseRegion(
                              cursor: SystemMouseCursors.click,
                              onEnter: (_) {
                                if (!isFront && _hoveredDeckIdx != idx) {
                                  setState(() => _hoveredDeckIdx = idx);
                                }
                              },
                              onHover: (e) {
                                if (!isFront) return;
                                final nx = ((e.localPosition.dx / cardW) * 2 - 1).clamp(-1.0, 1.0);
                                final ny = ((e.localPosition.dy / cardH) * 2 - 1).clamp(-1.0, 1.0);
                                _frontTilt.value = Offset(nx, ny);
                              },
                              onExit: (_) {
                                if (isFront) {
                                  _frontTilt.value = Offset.zero;
                                } else if (_hoveredDeckIdx == idx) {
                                  setState(() => _hoveredDeckIdx = null);
                                }
                              },
                              child: GestureDetector(
                                onTap: () {
                                  if (isFront) {
                                    widget.onPlay(item);
                                  } else {
                                    setState(() => _hoveredDeckIdx = null);
                                    _animateToIndex(idx);
                                  }
                                },
                                // 后排卡黑胶唱片架悬停探头（平滑上浮 -14px）
                                child: AnimatedContainer(
                                  duration: const Duration(milliseconds: 180),
                                  curve: Curves.easeOutCubic,
                                  transform: Matrix4.translationValues(0, isBackHovered ? -14.0 : 0.0, 0),
                                  width: cardW,
                                  height: cardH,
                                  padding: const EdgeInsets.fromLTRB(11, 11, 11, 14),
                                  decoration: BoxDecoration(
                                    color: cardSurface,
                                    borderRadius: BorderRadius.circular(18),
                                    boxShadow: [
                                      BoxShadow(
                                        color: Colors.black.withValues(
                                          alpha: isDark
                                              ? (isFront ? 0.56 : (isBackHovered ? 0.48 : 0.38))
                                              : (isFront ? 0.14 : (isBackHovered ? 0.15 : 0.09)),
                                        ),
                                        blurRadius: isFront ? 30 : (isBackHovered ? 26 : 20),
                                        offset: Offset(isFront ? -2 : 4, isFront ? 14 : (isBackHovered ? 16 : 10)),
                                      ),
                                    ],
                                    border: Border.all(
                                      color: isDark
                                          ? (isFront ? const Color(0x28FFFFFF) : const Color(0x18FFFFFF))
                                          : (isFront ? const Color(0x14000000) : const Color(0x12000000)),
                                      width: 0.85,
                                    ),
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      // 上半部分 72% 海报画面，下部留出 28% 干净白底（既压住花哨画面又不留白肚皮）
                                      Expanded(
                                        flex: 72,
                                        child: ClipRRect(
                                          borderRadius: BorderRadius.circular(12),
                                          child: Stack(
                                            fit: StackFit.expand,
                                            children: [
                                              ColoredBox(color: p.surfaceElevated),
                                              StudioFadeImage(
                                                url: item.cover.isNotEmpty
                                                    ? widget.core.coverUrl(item.cover)
                                                    : '',
                                                cacheWidth: 420,
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                      const SizedBox(height: 12),
                                      Expanded(
                                        flex: 28,
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            // 随卡位连续淡入，翻卡零闪烁、后排不露半截字
                                            Opacity(
                                              opacity: frontFade,
                                              child: Text(
                                                item.title,
                                                maxLines: 2,
                                                overflow: TextOverflow.ellipsis,
                                                style: TextStyle(
                                                  fontSize: 15,
                                                  height: 1.28,
                                                  fontWeight: FontWeight.w700,
                                                  fontFamily: kAppFontFamily,
                                                  fontFamilyFallback: kAppFontFallback,
                                                  color: p.textPrimary,
                                                ),
                                              ),
                                            ),
                                            const Spacer(),
                                            Row(
                                              children: [
                                                Opacity(
                                                  opacity: frontFade,
                                                  child: Text(
                                                    cardNo,
                                                    style: TextStyle(
                                                      fontSize: 11.5,
                                                      fontWeight: FontWeight.w600,
                                                      color: p.textMuted,
                                                      fontFeatures: const [FontFeature.tabularFigures()],
                                                    ),
                                                  ),
                                                ),
                                                const Spacer(),
                                                // 主卡底部高对比黑胶囊视觉锚点（与右侧「立即播放」呼应）
                                                Opacity(
                                                  opacity: frontFade,
                                                  child: Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                                                    decoration: BoxDecoration(
                                                      color: pillBlackBg,
                                                      borderRadius: BorderRadius.circular(999),
                                                    ),
                                                    child: Text(
                                                      item.total > 0 ? '${item.total}集' : kindBadge,
                                                      style: TextStyle(
                                                        fontSize: 10,
                                                        fontWeight: FontWeight.w600,
                                                        color: pillBlackFg,
                                                        fontFeatures: const [FontFeature.tabularFigures()],
                                                      ),
                                                    ),
                                                  ),
                                                ),
                                                if (item.categoryLabel.isNotEmpty) ...[
                                                  const SizedBox(width: 6),
                                                  Container(
                                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                                    decoration: BoxDecoration(
                                                      color: p.surfaceElevated,
                                                      borderRadius: BorderRadius.circular(6),
                                                      border: Border.all(color: p.border, width: 0.7),
                                                    ),
                                                    child: Text(
                                                      item.categoryLabel,
                                                      style: TextStyle(
                                                        fontSize: 10.5,
                                                        fontWeight: FontWeight.w500,
                                                        color: p.textSecondary,
                                                      ),
                                                    ),
                                                  ),
                                                ],
                                              ],
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      );
                    },
                  ),
              ],
            );
          },
        );
      },
    );
  }

  Widget _buildInfoPanel(
    DramaItem current,
    int total,
    AppPalette p,
    bool isDark, {
    required double width,
    double? minHeight,
    double? maxHeight,
  }) {
    final cardSurface = isDark ? const Color(0xFF1A1A1F) : Colors.white;
    final meta = [
      if (current.total > 0) '全 ${current.total} 集',
      if (current.heat.isNotEmpty) current.heat,
    ].join(' · ');

    return Container(
      width: width,
      constraints: minHeight != null || maxHeight != null
          ? BoxConstraints(
              minHeight: minHeight ?? 0,
              maxHeight: maxHeight ?? double.infinity,
            )
          : null,
      padding: const EdgeInsets.all(22),
      decoration: BoxDecoration(
        color: cardSurface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: isDark ? const Color(0x26FFFFFF) : const Color(0x16000000),
          width: 0.9,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: isDark ? 0.52 : 0.12),
            blurRadius: 34,
            offset: const Offset(0, 14),
          ),
        ],
      ),
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 220),
        switchInCurve: Curves.easeOutCubic,
        switchOutCurve: Curves.easeInCubic,
        layoutBuilder: (child, prev) => Stack(
          alignment: Alignment.topLeft,
          children: [...prev, ?child],
        ),
        child: IntrinsicHeight(
          key: ValueKey(current.seriesId),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 顶行：红果绯红题材标 + 右上角「一键追剧 + 详情 ↗」
              Row(
                children: [
                  if (current.categoryLabel.isNotEmpty)
                    Text(
                      current.categoryLabel,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: p.accent,
                      ),
                    ),
                  const Spacer(),
                  if (widget.store != null)
                    ListenableBuilder(
                      listenable: widget.store!,
                      builder: (_, _) {
                        final followed = widget.store!.isFollowing(current.seriesId);
                        return Tooltip(
                          message: followed ? '取消追剧' : '加入追剧',
                          child: InkWell(
                            borderRadius: BorderRadius.circular(6),
                            onTap: () => widget.store!.toggleFollow(current),
                            child: Padding(
                              padding: const EdgeInsets.all(4),
                              child: Icon(
                                followed ? Icons.bookmark_rounded : Icons.bookmark_outline_rounded,
                                size: 16,
                                color: followed ? p.accent : p.textSecondary,
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  const SizedBox(width: 6),
                  InkWell(
                    borderRadius: BorderRadius.circular(6),
                    onTap: () => widget.onOpenDetail(current),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            '详情',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w500,
                              color: p.textSecondary,
                            ),
                          ),
                          const SizedBox(width: 3),
                          Icon(LucideIcons.arrowUpRight, size: 13, color: p.textSecondary),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),

              // 大剧名（20px + 微紧凑字距，消灭 12 字常见短剧名孤字换行）
              Text(
                current.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 20,
                  height: 1.28,
                  letterSpacing: -0.2,
                  fontWeight: FontWeight.w700,
                  fontFamily: kAppFontFamily,
                  fontFamilyFallback: kAppFontFallback,
                  color: p.textPrimary,
                ),
              ),

              // 简介
              if (current.description.isNotEmpty) ...[
                const SizedBox(height: 12),
                CommentRichText(
                  text: current.description,
                  maxLines: 4,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13,
                    height: 1.62,
                    color: p.textSecondary,
                  ),
                ),
              ],

              const SizedBox(height: 22),
              Divider(color: p.border, height: 1),
              const SizedBox(height: 14),

              if (meta.isNotEmpty) ...[
                Text(
                  meta,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: p.textMuted,
                  ),
                ),
                const SizedBox(height: 14),
              ],

              // 底行：左侧翻卡圆钮 + 右侧高对比「立即播放」主按钮
              Row(
                children: [
                  _StepCircleBtn(
                    icon: LucideIcons.chevronLeft,
                    enabled: _activeIdx > 0,
                    onTap: () => _stepCard(-1),
                  ),
                  const SizedBox(width: 8),
                  _StepCircleBtn(
                    icon: LucideIcons.chevronRight,
                    enabled: _activeIdx < total - 1,
                    onTap: () => _stepCard(1),
                  ),
                  const Spacer(),
                  FilledButton.icon(
                    onPressed: () => widget.onPlay(current),
                    icon: const Icon(Icons.play_arrow_rounded, size: 17),
                    label: const Text(
                      '立即播放',
                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                    ),
                    style: FilledButton.styleFrom(
                      backgroundColor: isDark ? const Color(0xFFECECEE) : const Color(0xFF141416),
                      foregroundColor: isDark ? const Color(0xFF0F0F11) : Colors.white,
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                      shape: const StadiumBorder(),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StepCircleBtn extends StatelessWidget {
  final IconData icon;
  final bool enabled;
  final VoidCallback onTap;

  const _StepCircleBtn({
    required this.icon,
    required this.enabled,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Material(
      color: Colors.transparent,
      shape: CircleBorder(side: BorderSide(color: enabled ? p.borderStrong : p.border)),
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: enabled ? onTap : null,
        child: SizedBox(
          width: 34,
          height: 34,
          child: Icon(
            icon,
            size: 16,
            color: enabled ? p.textPrimary : p.textMuted.withValues(alpha: 0.45),
          ),
        ),
      ),
    );
  }
}
