import 'dart:async';
import 'dart:ui';
import 'package:figma_squircle/figma_squircle.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:forui/forui.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:skeletonizer/skeletonizer.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../services/render_quality_controller.dart';
import '../theme/app_theme.dart';
import '../widgets/detail/detail_sections.dart';
import '../widgets/detail/detail_studio_view.dart';
import '../widgets/comment_text.dart';
import '../widgets/press_scale.dart';

/// 剧集详情页（无框沉浸 Hero + 7:3 桌面档案双栏，完全差异化于 MyDouyin 浅色单列布局）
/// 涵盖：核心信息、热度、官方剧情简介（可展开）、追剧/云端写回、预约提醒、
///       正/倒序纯网格选集、同源系列、整剧剧评（含评分与分页）、骨架屏与统一空/错误重试态。
class DetailPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final DramaItem drama;
  final VoidCallback onBack;
  final void Function(DramaItem drama, {String? vid, int? vidIndex}) onPlay;
  final ValueChanged<DramaItem>? onSelectDrama;

  const DetailPage({
    super.key,
    required this.core,
    required this.store,
    required this.drama,
    required this.onBack,
    required this.onPlay,
    this.onSelectDrama,
  });

  @override
  State<DetailPage> createState() => _DetailPageState();
}

class _DetailPageState extends State<DetailPage> {
  static const int _pageSize = 50;
  late DramaItem _current;

  bool _loading = true;
  bool _isUpcoming = false;
  String _error = '';
  List<EpisodeItem> _episodes = const [];
  int _seriesLikeCount = 0;
  int _seriesFavoriteCount = 0;
  bool _epDesc = false;
  int _rangePage = 0;
  bool _descExpanded = false;

  List<SeasonItem> _seasons = const [];
  List<DramaItem> _related = const [];
  bool _loadingBundle = true;

  List<CommentItem> _comments = const [];
  int _commentTotal = 0;
  String _seriesScore = '';
  int _seriesScoreCount = 0;
  bool _commentHasMore = false;
  int? _commentNextOffset;
  bool _loadingComments = false;
  bool _loadingMoreComments = false;
  final Set<String> _expandedReviewIds = {};
  final Map<String, _ReplyThreadState> _replyThreads = {};
  String _commentsError = '';

  String _notice = '';
  Timer? _noticeTimer;
  final TextEditingController _jumpCtrl = TextEditingController();
  bool _useStudioView = false;

  @override
  void initState() {
    super.initState();
    _current = widget.drama;
    widget.store.addListener(_onStoreChanged);
    _loadDetailViewMode();
    _loadAll(_current);
  }

  Future<void> _loadDetailViewMode() async {
    try {
      final prefs = widget.core.cachedPrefs ?? await widget.core.fetchPrefs();
      final isStudio = '${prefs['detailViewMode'] ?? 'classic'}' == 'studio';
      if (mounted && _useStudioView != isStudio) {
        setState(() => _useStudioView = isStudio);
      }
    } catch (_) {}
  }

  Future<void> _handleToggleFollow(DramaItem d) async {
    final (added, synced) = await widget.store.toggleFollowWithSync(d);
    if (!mounted) return;
    _showMsg(synced
        ? (added ? '已追剧并同步到云端' : '已取消追剧并同步')
        : (added ? '已本地追剧' : '已取消本地追剧'));
  }

  @override
  void didUpdateWidget(covariant DetailPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.drama.seriesId != widget.drama.seriesId) {
      _current = widget.drama;
      _descExpanded = false;
      _epDesc = false;
      _expandedReviewIds.clear();
      _replyThreads.clear();
      _commentsError = '';
      _loadAll(_current);
    }
  }

  @override
  void dispose() {
    widget.core.previewSelection(null);
    _noticeTimer?.cancel();
    widget.store.removeListener(_onStoreChanged);
    _jumpCtrl.dispose();
    super.dispose();
  }

  void _showMsg(String text) {
    _noticeTimer?.cancel();
    if (!mounted) return;
    setState(() => _notice = text);
    _noticeTimer = Timer(const Duration(milliseconds: 2200), () {
      if (mounted) setState(() => _notice = '');
    });
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _loadAll(DramaItem target, {bool upcoming = false}) async {
    _isUpcoming = upcoming;
    if (upcoming) {
      setState(() {
        _loading = false;
        _error = '';
        _episodes = const [];
      });
    } else {
      unawaited(_loadEpisodes(target));
    }
    unawaited(_loadBundle(target.seriesId));
    unawaited(_loadComments(target.seriesId, reset: true));
  }

  Future<void> _loadEpisodes(DramaItem target) async {
    setState(() {
      _loading = true;
      _error = '';
      _rangePage = 0;
    });
    try {
      final bundle = await widget.core.fetchEpisodeBundle(target);
      if (!mounted || _current.seriesId != target.seriesId) return;
      final list = bundle.episodes;
      final last = _historyEntryFor(target.seriesId);
      final targetPage = (last != null && last.episodeIndex > 0)
          ? ((last.episodeIndex - 1) ~/ _pageSize)
          : 0;
      setState(() {
        _episodes = list;
        _seriesLikeCount = bundle.likeCount;
        _seriesFavoriteCount = bundle.favoriteCount;
        if (bundle.description.isNotEmpty) {
          _current = _current.copyWith(description: bundle.description);
        }
        _loading = false;
        _rangePage = targetPage;
      });
    } catch (e) {
      if (!mounted || _current.seriesId != target.seriesId) return;
      setState(() {
        _loading = false;
        _error = '分集加载失败：$e';
      });
    }
  }

  Future<void> _loadBundle(String seriesId) async {
    setState(() => _loadingBundle = true);
    try {
      final bundle = await widget.core.fetchSeriesDetail(seriesId);
      if (!mounted || _current.seriesId != seriesId) return;
      setState(() {
        _seasons = bundle.seasons;
        _related = bundle.related;
        _loadingBundle = false;
      });
    } catch (_) {
      if (!mounted || _current.seriesId != seriesId) return;
      setState(() => _loadingBundle = false);
    }
  }

  Future<void> _loadComments(String seriesId, {required bool reset}) async {
    if (reset) {
      setState(() {
        _loadingComments = true;
        _commentsError = '';
      });
    } else {
      if (_loadingMoreComments || !_commentHasMore || _commentNextOffset == null) return;
      setState(() => _loadingMoreComments = true);
    }
    try {
      final res = await widget.core.fetchComments(
        seriesId: seriesId,
        scope: 'series',
        offset: reset ? 0 : (_commentNextOffset ?? 0),
        count: 20,
      );
      if (!mounted || _current.seriesId != seriesId) return;
      if (!res.success) {
        final msg = res.error.isNotEmpty ? res.error : '剧评加载失败，请稍后重试';
        setState(() {
          _loadingComments = false;
          _loadingMoreComments = false;
          if (reset) _commentsError = msg;
        });
        if (!reset) _showMsg(msg);
        return;
      }
      setState(() {
        _loadingComments = false;
        _loadingMoreComments = false;
        _commentTotal = res.total;
        if (reset && res.score.isNotEmpty) {
          _seriesScore = res.score;
          _seriesScoreCount = res.scoreCount;
        }
        _commentHasMore = res.hasMore;
        _commentNextOffset = res.nextOffset;
        _comments = reset ? res.items : [..._comments, ...res.items];
      });
    } catch (e) {
      if (!mounted || _current.seriesId != seriesId) return;
      final msg = '剧评加载失败：$e';
      setState(() {
        _loadingComments = false;
        _loadingMoreComments = false;
        if (reset) _commentsError = msg;
      });
      if (!reset) _showMsg(msg);
    }
  }

  HistoryEntry? _historyEntryFor(String seriesId) {
    for (final h in widget.store.history) {
      if (h.drama.seriesId == seriesId) return h;
    }
    return null;
  }

  void _switchDrama(DramaItem target, {bool upcoming = false}) {
    if (target.seriesId.isEmpty || target.seriesId == _current.seriesId) return;
    if (!upcoming && widget.onSelectDrama != null) {
      widget.onSelectDrama!(target);
      return;
    }
    setState(() {
      _current = target;
      _isUpcoming = upcoming;
      _episodes = const [];
      _comments = const [];
      _commentTotal = 0;
      _seriesScore = '';
      _seriesScoreCount = 0;
      _commentHasMore = false;
      _commentNextOffset = null;
      _commentsError = '';
      _seasons = const [];
      _related = const [];
      _rangePage = 0;
      _descExpanded = false;
    });
    _loadAll(target, upcoming: upcoming);
  }

  void _handleJump() {
    final target = int.tryParse(_jumpCtrl.text.trim());
    if (target == null || target < 1 || target > _episodes.length) {
      _showMsg('请输入 1-${_episodes.length} 之间的集数');
      return;
    }
    final ordered = _epDesc ? _episodes.reversed.toList() : _episodes;
    final pos = ordered.indexWhere((e) => e.index == target);
    if (pos < 0) return;
    _jumpCtrl.clear();
    setState(() => _rangePage = pos ~/ _pageSize);
    _showMsg('已定位至第 $target 集');
  }

  String _fmtCount(int n) {
    if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
    return '$n';
  }

  String _fmtTime(int? ms) {
    if (ms == null || ms <= 0) return '';
    final dt = DateTime.fromMillisecondsSinceEpoch(ms);
    final diff = DateTime.now().difference(dt);
    if (diff.inMinutes < 1) return '刚刚';
    if (diff.inHours < 1) return '${diff.inMinutes}分钟前';
    if (diff.inDays < 1) return '${diff.inHours}小时前';
    if (diff.inDays < 30) return '${diff.inDays}天前';
    return '${dt.year}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
  }

  Widget _buildCommentAvatar(CommentItem c, {double size = 30}) {
    final p = context.appPalette;
    final initial = c.author.trim().isNotEmpty ? c.author.trim()[0] : '红';
    final fallback = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: p.surfaceElevated, shape: BoxShape.circle),
      child: Text(
        initial,
        style: TextStyle(
          fontSize: size * 0.4,
          fontWeight: FontWeight.w500,
          color: p.textSecondary,
        ),
      ),
    );
    if (c.avatar.isEmpty) return fallback;
    return ClipOval(
      child: Image.network(
        widget.core.coverUrl(c.avatar),
        width: size,
        height: size,
        fit: BoxFit.cover,
        cacheWidth: (size * 2.4).round(),
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }

  Widget _toolIconBtn({
    required IconData icon,
    required String tooltip,
    required VoidCallback onTap,
    bool active = false,
  }) {
    final colors = context.theme.colors;
    return Tooltip(
      message: tooltip,
      waitDuration: const Duration(milliseconds: 200),
      child: PressScale(
        pressedScale: 0.92,
        child: InkWell(
          borderRadius: BorderRadius.circular(8),
          onTap: onTap,
          child: Container(
            width: 36,
            height: 36,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: active ? colors.secondary : Colors.transparent,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: active ? colors.foreground.withValues(alpha: 0.22) : colors.border),
            ),
            child: Icon(
              icon,
              size: 16,
              color: active ? colors.foreground : colors.mutedForeground,
            ),
          ),
        ),
      ),
    );
  }

  Widget _stateCard({
    required IconData icon,
    required String message,
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    final colors = context.theme.colors;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 16),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 22, color: colors.mutedForeground.withValues(alpha: 0.7)),
            const SizedBox(height: 8),
            Text(
              message,
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12.5, color: colors.mutedForeground),
            ),
            if (actionLabel != null && onAction != null) ...[
              const SizedBox(height: 10),
              OutlinedButton(
                onPressed: onAction,
                style: OutlinedButton.styleFrom(
                  foregroundColor: colors.foreground,
                  side: BorderSide(color: colors.border),
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  minimumSize: const Size(0, 32),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
                child: Text(actionLabel, style: const TextStyle(fontSize: 12)),
              ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.theme.colors;
    final d = _current;
    final last = _historyEntryFor(d.seriesId);
    final activeEpIndex = last?.episodeIndex ?? 0;
    final total = _episodes.isNotEmpty ? _episodes.length : d.total;
    final ordered = _epDesc ? _episodes.reversed.toList() : _episodes;
    final pageCount = ordered.isNotEmpty ? ((ordered.length - 1) ~/ _pageSize) + 1 : 1;
    final safePage = _rangePage.clamp(0, pageCount - 1);
    final start = safePage * _pageSize;
    final end = (start + _pageSize).clamp(0, ordered.length);
    final slice = ordered.isNotEmpty ? ordered.sublist(start, end) : const <EpisodeItem>[];

    return Focus(
      autofocus: true,
      onKeyEvent: (_, event) {
        if (event is! KeyDownEvent) return KeyEventResult.ignored;
        final focusedWidget = FocusManager.instance.primaryFocus?.context?.widget;
        if (focusedWidget is EditableText) return KeyEventResult.ignored;
        if (event.logicalKey == LogicalKeyboardKey.escape) {
          widget.onBack();
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Column(
      children: [
        // 顶部克制返回栏（空白处支持拖拽窗口与双击最大化）
        GestureDetector(
          behavior: HitTestBehavior.translucent,
          onPanStart: (_) => windowManager.startDragging(),
          onDoubleTap: () async {
            if (await windowManager.isMaximized()) {
              await windowManager.unmaximize();
            } else {
              await windowManager.maximize();
            }
          },
          child: Container(
          height: 52,
          padding: const EdgeInsets.fromLTRB(16, 0, 176, 0),
          decoration: BoxDecoration(
            color: colors.background,
            border: Border(bottom: BorderSide(color: colors.border)),
          ),
          child: Row(
            children: [
              IconButton(
                onPressed: widget.onBack,
                icon: Icon(LucideIcons.arrowLeft, size: 18, color: colors.foreground),
                tooltip: '返回 (Esc)',
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  d.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500, color: colors.foreground),
                ),
              ),
              // 经典版 / 画廊版 一键实时切换（持久化到 prefs['detailViewMode']）
              Container(
                padding: const EdgeInsets.all(2),
                decoration: BoxDecoration(
                  color: context.appPalette.surfaceElevated,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: context.appPalette.border),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final (isStudio, label) in const [(false, '经典版'), (true, '画廊版')])
                      MouseRegion(
                        cursor: SystemMouseCursors.click,
                        child: GestureDetector(
                          onTap: () {
                            if (_useStudioView != isStudio) {
                              setState(() => _useStudioView = isStudio);
                              unawaited(
                                widget.core
                                    .savePrefs({'detailViewMode': isStudio ? 'studio' : 'classic'})
                                    .catchError((_) => <String, dynamic>{}),
                              );
                            }
                          },
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 160),
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: _useStudioView == isStudio
                                  ? (context.appPalette.isDark
                                      ? const Color(0xFFECECEE)
                                      : const Color(0xFF141416))
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              label,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: _useStudioView == isStudio ? FontWeight.w600 : FontWeight.w500,
                                color: _useStudioView == isStudio
                                    ? (context.appPalette.isDark ? const Color(0xFF0F0F11) : Colors.white)
                                    : context.appPalette.textSecondary,
                              ),
                            ),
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

        Expanded(
          child: _useStudioView
              ? DetailStudioView(
                  drama: d,
                  coverUrl: d.cover.isNotEmpty ? widget.core.coverUrl(d.cover) : '',
                  totalEpisodes: total,
                  activeEpIndex: activeEpIndex,
                  likeCount: _seriesLikeCount,
                  favoriteCount: _seriesFavoriteCount,
                  score: _seriesScore,
                  isUpcoming: _isUpcoming,
                  followed: widget.store.isFollowing(d.seriesId),
                  reserved: widget.store.isReserved(d.seriesId),
                  descExpanded: _descExpanded,
                  onToggleDesc: () => setState(() => _descExpanded = !_descExpanded),
                  onPrimaryPlay: () {
                    if (last != null) {
                      widget.onPlay(d, vid: last.vid, vidIndex: last.episodeIndex);
                    } else if (_episodes.isNotEmpty) {
                      widget.onPlay(d, vid: _episodes.first.vid, vidIndex: _episodes.first.index);
                    } else {
                      widget.onPlay(d);
                    }
                  },
                  onToggleFollow: () => unawaited(_handleToggleFollow(d)),
                  onToggleReserve: () {
                    final wasReserved = widget.store.isReserved(d.seriesId);
                    widget.store.toggleReservation(d);
                    _showMsg(wasReserved ? '已取消预约' : '已加入新剧预约');
                  },
                  onShare: () {
                    final shareUrl = 'https://www.hongguoduanju.com/detail?series_id=${d.seriesId}';
                    Clipboard.setData(ClipboardData(text: '《${d.title}》 $shareUrl'));
                    _showMsg('已复制分享链接');
                  },
                  seasonsSection: _seasons.length > 1 ? _buildSeasonsRow(colors) : null,
                  episodesSection: _buildEpisodesSection(
                    colors,
                    d,
                    activeEpIndex,
                    ordered,
                    slice,
                    pageCount,
                    safePage,
                    insideCard: true,
                  ),
                  commentsSection: _buildCommentsSection(colors, d),
                  relatedSection: _related.isNotEmpty ? _buildRelatedSidebar(colors) : null,
                )
              : SingleChildScrollView(
            padding: const EdgeInsets.only(bottom: 48),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // 1. 无框沉浸氛围 Hero 头区（全宽暗雾渐隐，不再套硬矩形大框）
                _buildImmersiveHero(colors, d, last, activeEpIndex, total),

                // 2. 主体「7 : 3」桌面档案双栏（窄屏 < 960px 自动退回单列）
                Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1180),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
                      child: LayoutBuilder(
                        builder: (_, box) {
                          final wide = box.maxWidth >= 920;
                          final mainCol = Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              if (_seasons.length > 1) ...[
                                _buildSeasonsRow(colors),
                                const SizedBox(height: 28),
                              ],
                              _buildEpisodesSection(colors, d, activeEpIndex, ordered, slice, pageCount, safePage),
                              const SizedBox(height: 32),
                              Divider(color: colors.border, height: 1),
                              const SizedBox(height: 28),
                              _buildCommentsSection(colors, d),
                            ],
                          );
                          final sideCol = Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _buildRelatedSidebar(colors),
                            ],
                          );
                          if (!wide) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                mainCol,
                                const SizedBox(height: 32),
                                Divider(color: colors.border, height: 1),
                                const SizedBox(height: 24),
                                sideCol,
                              ],
                            );
                          }
                          return Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(flex: 7, child: mainCol),
                              const SizedBox(width: 36),
                              Expanded(flex: 3, child: sideCol),
                            ],
                          );
                        },
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    ),
    );
  }

  Widget _buildImmersiveHero(
    FColors colors,
    DramaItem d,
    HistoryEntry? last,
    int activeEpIndex,
    int total,
  ) {
    final posterRadius = SmoothBorderRadius(cornerRadius: 14, cornerSmoothing: 0.72);
    return Stack(
      children: [
        // 极轻封面氛围雾（全宽无硬边）
        if (d.cover.isNotEmpty)
          Positioned.fill(
            child: RepaintBoundary(
              child: ClipRect(
                child: Transform.scale(
                  scale: 1.18,
                  child: ListenableBuilder(
                    listenable: RenderQualityController.instance,
                    builder: (_, child) {
                      final sigma = RenderQualityController.instance.effectiveSigma(28);
                      if (sigma <= 0) return child!;
                      return ImageFiltered(
                        imageFilter: ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
                        child: child,
                      );
                    },
                    child: Opacity(
                      opacity: 0.18,
                      child: Image.network(
                        widget.core.coverUrl(d.cover),
                        fit: BoxFit.cover,
                        cacheWidth: 160,
                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  colors.background.withValues(alpha: 0.40),
                  colors.background.withValues(alpha: 0.85),
                  colors.background,
                ],
                stops: const [0.0, 0.72, 1.0],
              ),
            ),
          ),
        ),
        Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1180),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(32, 28, 32, 28),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // 连续圆角竖版海报
                  ClipSmoothRect(
                    radius: posterRadius,
                    child: SizedBox(
                      width: 158,
                      height: 222,
                      child: d.cover.isNotEmpty
                          ? Image.network(
                              widget.core.coverUrl(d.cover),
                              fit: BoxFit.cover,
                              cacheWidth: 380,
                              errorBuilder: (_, _, _) => ColoredBox(color: context.appPalette.surfaceElevated),
                            )
                          : ColoredBox(color: context.appPalette.surfaceElevated),
                    ),
                  ),
                  const SizedBox(width: 28),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.baseline,
                          textBaseline: TextBaseline.alphabetic,
                          children: [
                            Expanded(
                              child: Text(
                                d.title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 26,
                                  fontWeight: FontWeight.w600,
                                  letterSpacing: 0.2,
                                  height: 1.25,
                                  color: colors.foreground,
                                ),
                              ),
                            ),
                            if (_seriesLikeCount > 0 || _seriesFavoriteCount > 0) ...[
                              const SizedBox(width: 16),
                              Text(
                                [
                                  if (_seriesLikeCount > 0) '赞 ${_fmtCount(_seriesLikeCount)}',
                                  if (_seriesFavoriteCount > 0) '追剧 ${_fmtCount(_seriesFavoriteCount)}',
                                ].join('  ·  '),
                                style: TextStyle(
                                  fontSize: 12,
                                  color: colors.mutedForeground,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            if (d.heat.isNotEmpty) DetailMetaChip(label: d.heat, highlight: true),
                            if (d.categoryLabel.isNotEmpty) DetailMetaChip(label: d.categoryLabel),
                            if (total > 0) DetailMetaChip(label: '全 $total 集'),
                            if (activeEpIndex > 0) DetailMetaChip(label: '已看到第 $activeEpIndex 集'),
                          ],
                        ),
                        if (d.description.isNotEmpty) ...[
                          const SizedBox(height: 14),
                          GestureDetector(
                            onTap: () => setState(() => _descExpanded = !_descExpanded),
                            child: ClipRect(
                              child: AnimatedSize(
                                duration: const Duration(milliseconds: 200),
                                curve: Curves.easeOutCubic,
                                alignment: Alignment.topLeft,
                                child: LayoutBuilder(
                                  builder: (_, descBox) {
                                    final descStyle = TextStyle(
                                      fontSize: 13.5,
                                      height: 1.65,
                                      color: colors.foreground.withValues(alpha: 0.72),
                                    );
                                    final tp = TextPainter(
                                      text: TextSpan(text: d.description, style: descStyle),
                                      maxLines: 3,
                                      textDirection: TextDirection.ltr,
                                    )..layout(maxWidth: descBox.maxWidth);
                                    final overflows = tp.didExceedMaxLines;
                                    return Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        CommentRichText(
                                          text: d.description,
                                          maxLines: _descExpanded ? 10 : 3,
                                          overflow: TextOverflow.ellipsis,
                                          style: descStyle,
                                        ),
                                        if (overflows || _descExpanded)
                                          Padding(
                                            padding: const EdgeInsets.only(top: 4),
                                            child: Text(
                                              _descExpanded ? '收起简介' : '展开全文',
                                              style: TextStyle(fontSize: 11.5, color: colors.mutedForeground),
                                            ),
                                          ),
                                      ],
                                    );
                                  },
                                ),
                              ),
                            ),
                          ),
                        ],
                        const SizedBox(height: 22),
                        Wrap(
                          spacing: 10,
                          runSpacing: 10,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            PressScale(
                              pressedScale: _isUpcoming ? 1.0 : 0.96,
                              child: FilledButton.icon(
                                onPressed: _isUpcoming
                                    ? null
                                    : () {
                                        if (last != null) {
                                          widget.onPlay(d, vid: last.vid, vidIndex: last.episodeIndex);
                                        } else if (_episodes.isNotEmpty) {
                                          final first = _episodes.first;
                                          widget.onPlay(d, vid: first.vid, vidIndex: first.index);
                                        } else {
                                          widget.onPlay(d);
                                        }
                                      },
                                icon: Icon(_isUpcoming ? LucideIcons.clock : LucideIcons.play, size: 15),
                                label: Text(
                                  _isUpcoming
                                      ? '暂未上线'
                                      : (activeEpIndex > 0 ? '继续第 $activeEpIndex 集' : '立即播放'),
                                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
                                ),
                                style: FilledButton.styleFrom(
                                  backgroundColor: AppThemeController.instance.palette.isDark
                                      ? const Color(0xFFECECEE)
                                      : const Color(0xFF1C1C1E),
                                  foregroundColor: AppThemeController.instance.palette.isDark
                                      ? const Color(0xFF0F0F11)
                                      : Colors.white,
                                  disabledBackgroundColor: colors.secondary,
                                  disabledForegroundColor: colors.mutedForeground,
                                  padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 12),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                                ),
                              ),
                            ),
                            OutlinedButton.icon(
                              onPressed: () => unawaited(_handleToggleFollow(d)),
                              icon: Icon(
                                LucideIcons.bookmark,
                                size: 15,
                                color: widget.store.isFollowing(d.seriesId)
                                    ? colors.foreground
                                    : colors.mutedForeground,
                              ),
                              label: Text(
                                widget.store.isFollowing(d.seriesId) ? '已追剧' : '追剧',
                                style: const TextStyle(fontSize: 13),
                              ),
                              style: OutlinedButton.styleFrom(
                                backgroundColor: widget.store.isFollowing(d.seriesId)
                                    ? colors.secondary
                                    : Colors.transparent,
                                foregroundColor: colors.foreground,
                                side: BorderSide(color: colors.border),
                                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                              ),
                            ),
                            Container(
                              width: 1,
                              height: 20,
                              margin: const EdgeInsets.symmetric(horizontal: 2),
                              color: colors.border,
                            ),
                            if (activeEpIndex > 1 && _episodes.isNotEmpty)
                              _toolIconBtn(
                                icon: LucideIcons.rotateCcw,
                                tooltip: '从第 1 集播放',
                                onTap: () {
                                  final first = _episodes.first;
                                  widget.onPlay(d, vid: first.vid, vidIndex: first.index);
                                },
                              ),
                            _toolIconBtn(
                              icon: widget.store.isReserved(d.seriesId)
                                  ? LucideIcons.bellRing
                                  : LucideIcons.bell,
                              tooltip: widget.store.isReserved(d.seriesId) ? '取消预约' : '预约提醒',
                              active: widget.store.isReserved(d.seriesId),
                              onTap: () {
                                final wasReserved = widget.store.isReserved(d.seriesId);
                                widget.store.toggleReservation(d);
                                _showMsg(wasReserved ? '已取消预约' : '已加入新剧预约');
                              },
                            ),
                            _toolIconBtn(
                              icon: LucideIcons.share2,
                              tooltip: '复制分享链接',
                              onTap: () {
                                final shareUrl = 'https://www.hongguoduanju.com/detail?series_id=${d.seriesId}';
                                Clipboard.setData(ClipboardData(text: '《${d.title}》 $shareUrl'));
                                _showMsg('已复制分享链接');
                              },
                            ),
                          ],
                        ),
                        if (_notice.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          Text(_notice, style: TextStyle(fontSize: 12, color: colors.foreground.withValues(alpha: 0.8))),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  int _parseSeasonNumFromTitle(String title) {
    final m = RegExp(r'第\s*(\d+|[一二三四五六七八九十百]+)\s*季').firstMatch(title);
    if (m == null) return 0;
    final raw = m.group(1) ?? '';
    final digit = int.tryParse(raw);
    if (digit != null) return digit;
    const cn = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10};
    if (raw.length == 1) return cn[raw] ?? 0;
    if (raw.startsWith('十')) return 10 + (cn[raw.substring(1)] ?? 0);
    if (raw.contains('十')) {
      final parts = raw.split('十');
      return (cn[parts[0]] ?? 1) * 10 + (parts.length > 1 && parts[1].isNotEmpty ? (cn[parts[1]] ?? 0) : 0);
    }
    return 0;
  }

  Widget _buildSeasonsRow(FColors colors) => DetailSeasonsRow(
        seasons: _seasons,
        current: _current,
        isUpcoming: _isUpcoming,
        parseSeasonNumFromTitle: _parseSeasonNumFromTitle,
        onPreview: (item) => widget.core.previewSelection(item, detailsOnly: true),
        onSwitchDrama: _switchDrama,
      );

  Widget _buildEpisodesSection(
    FColors colors,
    DramaItem d,
    int activeEpIndex,
    List<EpisodeItem> ordered,
    List<EpisodeItem> slice,
    int pageCount,
    int safePage, {
    bool insideCard = false,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // 统一简洁工具栏
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text('选集', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: colors.foreground)),
            if (ordered.isNotEmpty)
              Text(
                '共 ${ordered.length} 集',
                style: TextStyle(
                  fontSize: 12,
                  color: colors.mutedForeground,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            const SizedBox(width: 6),
            _pillToggle(
              colors,
              icon: _epDesc ? LucideIcons.arrowDownWideNarrow : LucideIcons.arrowUpNarrowWide,
              label: _epDesc ? '倒序' : '正序',
              active: _epDesc,
              onTap: () => setState(() {
                _epDesc = !_epDesc;
                _rangePage = 0;
              }),
            ),
          ],
        ),
        const SizedBox(height: 12),

        // 分段胶囊 + 集数跳转
        if (ordered.isNotEmpty)
          Row(
            children: [
              Expanded(
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: List.generate(pageCount, (i) {
                      final s = i * _pageSize + 1;
                      final e = ((i + 1) * _pageSize).clamp(1, ordered.length);
                      final active = safePage == i;
                      return Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: () => setState(() => _rangePage = i),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                            decoration: BoxDecoration(
                              color: active ? colors.secondary : Colors.transparent,
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(
                                color: active ? colors.foreground.withValues(alpha: 0.22) : colors.border,
                              ),
                            ),
                            child: Text(
                              '$s-$e',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: active ? colors.foreground : colors.mutedForeground,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                            ),
                          ),
                        ),
                      );
                    }),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              SizedBox(
                width: 72,
                height: 30,
                child: TextField(
                  controller: _jumpCtrl,
                  onSubmitted: (_) => _handleJump(),
                  keyboardType: TextInputType.number,
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12, color: colors.foreground),
                  decoration: InputDecoration(
                    hintText: '集数',
                    hintStyle: TextStyle(fontSize: 11, color: colors.mutedForeground),
                    filled: true,
                    fillColor: colors.card,
                    contentPadding: EdgeInsets.zero,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(6),
                      borderSide: BorderSide(color: colors.border),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(6),
                      borderSide: BorderSide(color: colors.border),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              InkWell(
                borderRadius: BorderRadius.circular(6),
                onTap: _handleJump,
                child: Container(
                  height: 30,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: colors.secondary,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: colors.border),
                  ),
                  child: Text('定位', style: TextStyle(fontSize: 11.5, color: colors.foreground)),
                ),
              ),
            ],
          ),
        const SizedBox(height: 14),

        if (_isUpcoming)
          _stateCard(
            icon: LucideIcons.calendarClock,
            message: '该季暂未上线，可点击上方「预约提醒」第一时间追更',
          )
        else if (_loading)
          Skeletonizer(
            enabled: true,
            effect: ShimmerEffect(
              baseColor: colors.card,
              highlightColor: colors.secondary,
            ),
            child: GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                maxCrossAxisExtent: 76,
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
                childAspectRatio: 2.0,
              ),
              itemCount: 24,
              itemBuilder: (_, i) => Container(
                decoration: BoxDecoration(
                  color: colors.card,
                  borderRadius: BorderRadius.circular(8),
                ),
                alignment: Alignment.center,
                child: Text('${i + 1}'),
              ),
            ),
          )
        else if (_error.isNotEmpty)
          _stateCard(
            icon: LucideIcons.circleAlert,
            message: _error,
            actionLabel: '重新加载',
            onAction: () => _loadEpisodes(d),
          )
        else if (ordered.isEmpty)
          _stateCard(
            icon: LucideIcons.film,
            message: '暂无可播放剧集',
            actionLabel: '刷新',
            onAction: () => _loadEpisodes(d),
          )
        else
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
              maxCrossAxisExtent: 74,
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 1.95,
            ),
            itemCount: slice.length,
            itemBuilder: (_, idx) {
              final ep = slice[idx];
              final active = ep.index == activeEpIndex;
              final label = ep.index.toString().padLeft(2, '0');
              final p = context.appPalette;
              final tileBg = insideCard
                  ? (active
                      ? (p.isDark ? const Color(0xFF2C2C33) : const Color(0xFFE5E6EC))
                      : p.surfaceElevated)
                  : (active ? p.surfaceElevated : p.surface);
              return PressScale(
                pressedScale: 0.96,
                child: InkWell(
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => widget.onPlay(d, vid: ep.vid, vidIndex: ep.index),
                  child: Container(
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: tileBg,
                      borderRadius: BorderRadius.circular(8),
                      border: insideCard
                          ? Border.all(
                              color: active ? p.borderStrong : p.border,
                              width: active ? 1.0 : 0.7,
                            )
                          : null,
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Text(
                          label,
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                            color: active ? p.textPrimary : p.textSecondary,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                        if (active)
                          Container(
                            margin: const EdgeInsets.only(top: 2),
                            width: 12,
                            height: 2,
                            decoration: BoxDecoration(
                              color: p.textPrimary,
                              borderRadius: BorderRadius.circular(2),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
      ],
    );
  }

  void _toggleReplies(String seriesId, CommentItem c) {
    final th = _replyThreads.putIfAbsent(c.id, () => _ReplyThreadState());
    if (th.open) {
      setState(() => th.open = false);
      return;
    }
    setState(() => th.open = true);
    if (th.items.isEmpty && !th.loading) {
      unawaited(_loadReplies(seriesId, c.id, reset: true));
    }
  }

  Future<void> _loadReplies(String seriesId, String commentId, {required bool reset}) async {
    final th = _replyThreads.putIfAbsent(commentId, () => _ReplyThreadState());
    if (th.loading) return;
    setState(() {
      th.loading = true;
      th.error = '';
    });
    try {
      final res = await widget.core.fetchSeriesReplies(
        seriesId: seriesId,
        commentId: commentId,
        cursor: reset ? '' : th.nextCursor,
        count: 10,
      );
      if (!mounted || _current.seriesId != seriesId) return;
      if (!res.success) {
        setState(() {
          th.loading = false;
          th.error = res.error.isNotEmpty ? res.error : '回复加载失败';
        });
        return;
      }
      setState(() {
        th.loading = false;
        th.hasMore = res.hasMore;
        th.nextCursor = res.nextCursor;
        if (reset) {
          th.items = res.items;
        } else {
          final seen = th.items.map((e) => e.id).toSet();
          th.items = [...th.items, ...res.items.where((e) => seen.add(e.id))];
        }
      });
    } catch (e) {
      if (!mounted || _current.seriesId != seriesId) return;
      setState(() {
        th.loading = false;
        th.error = '回复加载失败：$e';
      });
    }
  }

  Widget _buildReplyMetaRow(FColors colors, String seriesId, CommentItem c) {
    final th = _replyThreads[c.id];
    final open = th?.open == true;
    final p = AppThemeController.instance.palette;
    return Row(
      children: [
        if (c.createdAtMs != null) ...[
          Text(
            _fmtTime(c.createdAtMs),
            style: TextStyle(fontSize: 11, color: p.textMuted),
          ),
          if (c.replies > 0) const SizedBox(width: 10),
        ],
        if (c.replies > 0)
          Material(
            color: open ? p.surfaceElevated : p.surface,
            shape: StadiumBorder(
              side: BorderSide(color: open ? p.borderStrong : p.border),
            ),
            child: InkWell(
              customBorder: const StadiumBorder(),
              onTap: () => _toggleReplies(seriesId, c),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3.5),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      LucideIcons.messageSquare,
                      size: 11.5,
                      color: open ? p.textPrimary : p.textSecondary,
                    ),
                    const SizedBox(width: 5),
                    Text(
                      open ? '收起回复' : '展开 ${c.replies} 条回复',
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                        color: open ? p.textPrimary : p.textPrimary.withValues(alpha: 0.85),
                      ),
                    ),
                    const SizedBox(width: 3),
                    Icon(
                      open ? LucideIcons.chevronUp : LucideIcons.chevronDown,
                      size: 13,
                      color: open ? p.textPrimary : p.textSecondary,
                    ),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildReplyThreadBox(FColors colors, String seriesId, CommentItem parent) {
    final th = _replyThreads[parent.id];
    if (th == null) return const SizedBox.shrink();
    final p = AppThemeController.instance.palette;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 10, 12, 10),
      decoration: BoxDecoration(
        color: p.surfaceElevated.withValues(alpha: 0.55),
        borderRadius: const BorderRadius.only(
          topRight: Radius.circular(10),
          bottomRight: Radius.circular(10),
        ),
        border: Border(
          left: BorderSide(color: p.borderStrong, width: 1.5),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (th.items.isEmpty && th.loading)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Text('正在加载回复…', style: TextStyle(fontSize: 12, color: colors.mutedForeground)),
            )
          else if (th.items.isEmpty && th.error.isNotEmpty)
            Row(
              children: [
                Text(th.error, style: TextStyle(fontSize: 12, color: colors.mutedForeground)),
                const SizedBox(width: 8),
                GestureDetector(
                  onTap: () => _loadReplies(seriesId, parent.id, reset: true),
                  child: Text('重试', style: TextStyle(fontSize: 12, color: p.textPrimary)),
                ),
              ],
            )
          else if (th.items.isEmpty)
            Text('暂无回复', style: TextStyle(fontSize: 12, color: colors.mutedForeground))
          else
            for (int i = 0; i < th.items.length; i++) ...[
              if (i > 0) const SizedBox(height: 12),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _buildCommentAvatar(th.items[i], size: 22),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                th.items[i].replyTo.isNotEmpty
                                    ? '${th.items[i].author}  ▸  ${th.items[i].replyTo}'
                                    : th.items[i].author,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w500,
                                  color: colors.foreground.withValues(alpha: 0.72),
                                ),
                              ),
                            ),
                            if (th.items[i].likes > 0) ...[
                              const SizedBox(width: 8),
                              Icon(LucideIcons.thumbsUp, size: 11, color: colors.mutedForeground),
                              const SizedBox(width: 3),
                              Text(
                                _fmtCount(th.items[i].likes),
                                style: TextStyle(
                                  fontSize: 10.5,
                                  color: colors.mutedForeground,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 3),
                        CommentRichText(
                          text: th.items[i].content,
                          style: TextStyle(
                            fontSize: 12.5,
                            height: 1.55,
                            color: colors.foreground.withValues(alpha: 0.90),
                          ),
                        ),
                        if (th.items[i].createdAtMs != null) ...[
                          const SizedBox(height: 3),
                          Text(
                            _fmtTime(th.items[i].createdAtMs),
                            style: TextStyle(
                              fontSize: 10.5,
                              color: colors.mutedForeground.withValues(alpha: 0.65),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ],
          if (th.items.isNotEmpty && th.hasMore) ...[
            const SizedBox(height: 10),
            Padding(
              padding: const EdgeInsets.only(left: 31),
              child: GestureDetector(
                onTap: th.loading ? null : () => _loadReplies(seriesId, parent.id, reset: false),
                child: Text(
                  th.loading ? '加载中…' : '查看更多回复',
                  style: TextStyle(fontSize: 11.5, color: colors.mutedForeground),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildCommentsSection(FColors colors, DramaItem d) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text('剧评', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: colors.foreground)),
            if (_seriesScore.isNotEmpty) ...[
              const SizedBox(width: 8),
              DetailMetaChip(label: '$_seriesScore 分', highlight: true),
            ],
            if (_seriesScoreCount > 0 || _commentTotal > 0) ...[
              const SizedBox(width: 8),
              Text(
                [
                  if (_seriesScoreCount > 0) '${_fmtCount(_seriesScoreCount)} 人评分',
                  if (_commentTotal > 0) '${_fmtCount(_commentTotal)} 条剧评',
                ].join(' · '),
                style: TextStyle(
                  fontSize: 12,
                  color: colors.mutedForeground,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
            const Spacer(),
            IconButton(
              onPressed: () => _loadComments(d.seriesId, reset: true),
              icon: Icon(LucideIcons.refreshCw, size: 14, color: colors.mutedForeground),
              tooltip: '刷新剧评',
              visualDensity: VisualDensity.compact,
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (_loadingComments)
          Skeletonizer(
            enabled: true,
            effect: ShimmerEffect(baseColor: colors.card, highlightColor: colors.secondary),
            child: Column(
              children: List.generate(
                4,
                (_) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const CircleAvatar(radius: 15),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: const [
                            Text('红果观众昵称', style: TextStyle(fontSize: 12)),
                            SizedBox(height: 6),
                            Text('这是一条加载占位剧评文本内容，用于保持布局零跳动。', style: TextStyle(fontSize: 13)),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          )
        else if (_commentsError.isNotEmpty)
          _stateCard(
            icon: LucideIcons.messageSquareOff,
            message: _commentsError,
            actionLabel: '重试加载剧评',
            onAction: () => _loadComments(d.seriesId, reset: true),
          )
        else if (_comments.isEmpty)
          _stateCard(
            icon: LucideIcons.messageCircle,
            message: '本剧暂无公开剧评',
          )
        else ...[
          ListView.separated(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: _comments.length,
            separatorBuilder: (_, _) => Divider(color: colors.border, height: 22),
            itemBuilder: (_, i) {
              final c = _comments[i];
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _buildCommentAvatar(c),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(
                              c.author,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w500,
                                color: colors.foreground.withValues(alpha: 0.78),
                              ),
                            ),
                            if (c.rating.isNotEmpty) ...[
                              const SizedBox(width: 8),
                              DetailMetaChip(label: '${c.rating}分', highlight: true),
                            ],
                            const Spacer(),
                            if (c.likes > 0) ...[
                              Icon(LucideIcons.thumbsUp, size: 12, color: colors.mutedForeground),
                              const SizedBox(width: 4),
                              Text(
                                _fmtCount(c.likes),
                                style: TextStyle(
                                  fontSize: 11,
                                  color: colors.mutedForeground,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 5),
                        Builder(
                          builder: (_) {
                            final isLong = c.content.length > 140 || c.content.split('\n').length > 4;
                            final expanded = _expandedReviewIds.contains(c.id);
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                CommentRichText(
                                  text: c.content,
                                  maxLines: (isLong && !expanded) ? 4 : null,
                                  overflow: (isLong && !expanded)
                                      ? TextOverflow.ellipsis
                                      : TextOverflow.visible,
                                  style: TextStyle(
                                    fontSize: 13.5,
                                    height: 1.65,
                                    color: colors.foreground.withValues(alpha: 0.92),
                                  ),
                                ),
                                if (isLong)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: GestureDetector(
                                      onTap: () => setState(() {
                                        if (expanded) {
                                          _expandedReviewIds.remove(c.id);
                                        } else {
                                          _expandedReviewIds.add(c.id);
                                        }
                                      }),
                                      child: Text(
                                        expanded ? '收起' : '展开全文',
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          color: colors.mutedForeground,
                                          fontWeight: FontWeight.w500,
                                        ),
                                      ),
                                    ),
                                  ),
                              ],
                            );
                          },
                        ),
                        if (c.createdAtMs != null || c.replies > 0) ...[
                          const SizedBox(height: 6),
                          _buildReplyMetaRow(colors, d.seriesId, c),
                        ],
                        if (_replyThreads[c.id]?.open == true) ...[
                          const SizedBox(height: 10),
                          _buildReplyThreadBox(colors, d.seriesId, c),
                        ],
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
          if (_commentHasMore) ...[
            const SizedBox(height: 16),
            Center(
              child: OutlinedButton(
                onPressed: _loadingMoreComments
                    ? null
                    : () => _loadComments(d.seriesId, reset: false),
                style: OutlinedButton.styleFrom(
                  foregroundColor: colors.foreground,
                  side: BorderSide(color: colors.border),
                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 9),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
                child: Text(
                  _loadingMoreComments ? '加载中…' : '加载更多剧评',
                  style: const TextStyle(fontSize: 12),
                ),
              ),
            ),
          ],
        ],
      ],
    );
  }

  Widget _buildRelatedSidebar(FColors colors) => DetailRelatedSidebar(
        core: widget.core,
        related: _related,
        loading: _loadingBundle,
        onSwitchDrama: _switchDrama,
      );

  Widget _pillToggle(
    FColors colors, {
    required IconData icon,
    required String label,
    bool active = false,
    required VoidCallback onTap,
  }) {
    final p = AppThemeController.instance.palette;
    final bg = active ? p.surfaceElevated : Colors.transparent;
    final bd = active ? p.borderStrong : p.border;
    final fg = active ? p.textPrimary : p.textSecondary;
    return InkWell(
      borderRadius: BorderRadius.circular(6),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: bd),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 12.5, color: fg),
            const SizedBox(width: 4),
            Text(label, style: TextStyle(fontSize: 11.5, color: fg)),
          ],
        ),
      ),
    );
  }
}

class _ReplyThreadState {
  bool open = false;
  bool loading = false;
  bool hasMore = false;
  String nextCursor = '';
  String error = '';
  List<CommentItem> items = const [];
}
