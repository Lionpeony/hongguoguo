import 'dart:ui' show ImageFilter;
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../core_client.dart';
import '../services/render_quality_controller.dart';
import 'comment_reply_thread.dart';
import 'comment_text.dart';
import 'studio_skeleton.dart';

/// 推荐流右侧悬浮评论抽屉：
/// - 恒定暗房光学磨砂玻璃材质（与播放页三大抽屉 100% 同源，浅色模式下绝不突兀贴白纸）
/// - 内置完整楼中楼回复（对齐剧集详情页：展开/收起回复 + 左侧竖线缩进楼层 + 分页 + 重试）
/// - 顶部预留 48px 安全区避让窗口控制键，滚动离顶浮现 1px 分隔线，底部 ShaderMask 羽化 + 3px 细滚轨
class CommentsDrawer extends StatefulWidget {
  final HongguoCoreClient core;
  final String seriesId;
  final String vid;
  final VoidCallback onClose;
  final EdgeInsetsGeometry padding;
  final ValueChanged<int>? onTotalChanged;

  const CommentsDrawer({
    super.key,
    required this.core,
    required this.seriesId,
    required this.vid,
    required this.onClose,
    this.padding = const EdgeInsets.fromLTRB(0, 62, 16, 16),
    this.onTotalChanged,
  });

  @override
  State<CommentsDrawer> createState() => _CommentsDrawerState();
}

class _CommentsDrawerState extends State<CommentsDrawer> {
  final ScrollController _scrollCtrl = ScrollController();
  int _reqSeq = 0;
  bool _loading = true;
  bool _loadingMore = false;
  bool _scrolled = false;
  bool _hasMoreBelow = false;
  String _error = '';
  int _total = 0;
  bool _hasMore = false;
  int? _nextOffset;
  List<CommentItem> _items = const [];

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  @override
  void dispose() {
    _scrollCtrl.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant CommentsDrawer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.seriesId != widget.seriesId || oldWidget.vid != widget.vid) {
      _load(reset: true);
    }
  }

  void _syncScrollEdge() {
    if (!mounted || !_scrollCtrl.hasClients) return;
    final pos = _scrollCtrl.position;
    final nextScrolled = pos.pixels > 2.0;
    final nextMore = pos.maxScrollExtent - pos.pixels > 6.0;
    if (nextScrolled != _scrolled || nextMore != _hasMoreBelow) {
      setState(() {
        _scrolled = nextScrolled;
        _hasMoreBelow = nextMore;
      });
    }
  }

  Future<void> _load({required bool reset}) async {
    final seq = ++_reqSeq;
    if (widget.seriesId.isEmpty || widget.vid.isEmpty) {
      setState(() {
        _loading = false;
        _loadingMore = false;
        _items = const [];
        _total = 0;
        _hasMore = false;
        _nextOffset = null;
        _error = '当前集暂未取得评论编号';
      });
      return;
    }
    if (reset) {
      setState(() {
        _loading = true;
        _loadingMore = false;
        _error = '';
        _items = const [];
        _total = 0;
        _hasMore = false;
        _nextOffset = null;
        _scrolled = false;
      });
    } else {
      if (_loadingMore || !_hasMore || _nextOffset == null) return;
      setState(() => _loadingMore = true);
    }
    try {
      final res = await widget.core.fetchComments(
        seriesId: widget.seriesId,
        vid: widget.vid,
        offset: reset ? 0 : (_nextOffset ?? 0),
        count: 20,
      );
      if (!mounted || seq != _reqSeq) return;
      if (!res.success) {
        setState(() {
          _loading = false;
          _loadingMore = false;
          _error = res.error.isNotEmpty ? res.error : '评论加载失败';
        });
        return;
      }
      setState(() {
        _loading = false;
        _loadingMore = false;
        _total = res.total;
        _hasMore = res.hasMore;
        _nextOffset = res.nextOffset;
        _items = reset ? res.items : [..._items, ...res.items];
      });
      widget.onTotalChanged?.call(res.total);
      WidgetsBinding.instance.addPostFrameCallback((_) => _syncScrollEdge());
    } catch (e) {
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        _loading = false;
        _loadingMore = false;
        _error = '评论加载失败：$e';
      });
    }
  }

  String _fmtCount(int n) {
    if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
    return '$n';
  }

  Widget _buildAvatar(CommentItem c) {
    final initial = c.author.trim().isNotEmpty ? c.author.trim()[0] : '红';
    final fallback = Container(
      width: 28,
      height: 28,
      alignment: Alignment.center,
      decoration: const BoxDecoration(
        color: Color(0xFF23232A),
        shape: BoxShape.circle,
      ),
      child: Text(
        initial,
        style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFFD4D4D8)),
      ),
    );
    if (c.avatar.isEmpty) return fallback;
    return ClipOval(
      child: Image.network(
        widget.core.coverUrl(c.avatar),
        width: 28,
        height: 28,
        fit: BoxFit.cover,
        cacheWidth: 64,
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(16);
    final countText = _total > 0 ? '${_fmtCount(_total)} 条' : (_items.isNotEmpty ? '${_items.length} 条' : '');

    return Padding(
      padding: widget.padding,
      child: Container(
        width: 344,
        decoration: BoxDecoration(
          borderRadius: radius,
          boxShadow: const [
            BoxShadow(
              color: Color(0x88000000),
              blurRadius: 36,
              offset: Offset(0, 14),
            ),
          ],
        ),
        child: ClipRRect(
          borderRadius: radius,
          child: ListenableBuilder(
            listenable: RenderQualityController.instance,
            builder: (_, child) {
              final sigma = RenderQualityController.instance.effectiveSigma(28);
              if (sigma <= 0) return child!;
              return BackdropFilter(
                filter: ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
                child: child,
              );
            },
            child: Container(
              padding: const EdgeInsets.fromLTRB(18, 16, 18, 14),
              decoration: BoxDecoration(
                color: const Color(0xCC101015),
                borderRadius: radius,
                border: Border.all(color: const Color(0x1CFFFFFF), width: 0.8),
                gradient: const LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: [0.0, 0.16, 1.0],
                  colors: [
                    Color(0x14FFFFFF),
                    Color(0x00FFFFFF),
                    Color(0x00000000),
                  ],
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Text(
                        '评论',
                        style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: Color(0xFFF4EFE6)),
                      ),
                      if (countText.isNotEmpty) ...[
                        const SizedBox(width: 8),
                        Text(
                          countText,
                          style: const TextStyle(
                            fontSize: 12,
                            color: Color(0xFF9E9EA8),
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                      const Spacer(),
                      IconButton(
                        onPressed: () => _load(reset: true),
                        icon: const Icon(LucideIcons.refreshCw, size: 13.5, color: Color(0xFF8E8E98)),
                        tooltip: '刷新评论',
                        visualDensity: VisualDensity.compact,
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                      ),
                      IconButton(
                        onPressed: widget.onClose,
                        icon: const Icon(LucideIcons.x, size: 14, color: Color(0xFF8E8E98)),
                        tooltip: '关闭评论',
                        visualDensity: VisualDensity.compact,
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                      ),
                    ],
                  ),
                  AnimatedContainer(
                    duration: const Duration(milliseconds: 160),
                    curve: Curves.easeOutCubic,
                    height: 1,
                    margin: const EdgeInsets.only(top: 9, bottom: 9),
                    color: _scrolled ? const Color(0x2AFFFFFF) : const Color(0x10FFFFFF),
                  ),
                  Expanded(
                    child: _loading
                        ? const StudioCommentsSkeleton(darkOnly: true)
                        : _error.isNotEmpty
                            ? Center(
                                child: Padding(
                                  padding: const EdgeInsets.all(20),
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        _error,
                                        textAlign: TextAlign.center,
                                        style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                                      ),
                                      const SizedBox(height: 10),
                                      OutlinedButton(
                                        onPressed: () => _load(reset: true),
                                        child: const Text('重试', style: TextStyle(fontSize: 12)),
                                      ),
                                    ],
                                  ),
                                ),
                              )
                            : _items.isEmpty
                                ? const Center(
                                    child: Text(
                                      '本集暂无公开热评',
                                      style: TextStyle(fontSize: 12, color: Color(0xFF71717A)),
                                    ),
                                  )
                                : NotificationListener<ScrollNotification>(
                                    onNotification: (n) {
                                      if (n.metrics.axis == Axis.vertical) {
                                        final nextScrolled = n.metrics.pixels > 2.0;
                                        final nextMore = n.metrics.maxScrollExtent - n.metrics.pixels > 6.0;
                                        if (nextScrolled != _scrolled || nextMore != _hasMoreBelow) {
                                          setState(() {
                                            _scrolled = nextScrolled;
                                            _hasMoreBelow = nextMore;
                                          });
                                        }
                                        if (n.metrics.extentAfter < 220 && _hasMore && !_loadingMore) {
                                          _load(reset: false);
                                        }
                                      }
                                      return false;
                                    },
                                    child: ShaderMask(
                                      blendMode: BlendMode.dstIn,
                                      shaderCallback: (rect) => LinearGradient(
                                        begin: Alignment.topCenter,
                                        end: Alignment.bottomCenter,
                                        stops: _hasMoreBelow ? const [0.0, 0.90, 1.0] : const [0.0, 1.0, 1.0],
                                        colors: _hasMoreBelow
                                            ? const [Colors.white, Colors.white, Colors.transparent]
                                            : const [Colors.white, Colors.white, Colors.white],
                                      ).createShader(rect),
                                      child: ScrollConfiguration(
                                        behavior: ScrollConfiguration.of(context).copyWith(scrollbars: false),
                                        child: RawScrollbar(
                                          controller: _scrollCtrl,
                                          thickness: 3,
                                          radius: const Radius.circular(99),
                                          thumbColor: const Color(0x38FFFFFF),
                                          padding: const EdgeInsets.only(right: 1),
                                          child: SelectionArea(
                                            child: ListView.separated(
                                              controller: _scrollCtrl,
                                              physics: const ClampingScrollPhysics(),
                                              padding: const EdgeInsets.only(right: 6, bottom: 18),
                                              itemCount: _items.length + (_hasMore ? 1 : 0),
                                              separatorBuilder: (_, _) => const Divider(color: Color(0x0EFFFFFF), height: 22),
                                              itemBuilder: (_, i) {
                                                if (i == _items.length) {
                                                  return Center(
                                                    child: TextButton(
                                                      onPressed: _loadingMore ? null : () => _load(reset: false),
                                                      child: Text(
                                                        _loadingMore ? '加载中…' : '加载更多评论',
                                                        style: const TextStyle(fontSize: 11.5, color: Color(0xFFB4B4BC)),
                                                      ),
                                                    ),
                                                  );
                                                }
                                                final c = _items[i];
                                                return Row(
                                                  crossAxisAlignment: CrossAxisAlignment.start,
                                                  children: [
                                                    _buildAvatar(c),
                                                    const SizedBox(width: 10),
                                                    Expanded(
                                                      child: Column(
                                                        crossAxisAlignment: CrossAxisAlignment.start,
                                                        children: [
                                                          Row(
                                                            children: [
                                                              Expanded(
                                                                child: Text(
                                                                  c.author,
                                                                  maxLines: 1,
                                                                  overflow: TextOverflow.ellipsis,
                                                                  style: const TextStyle(
                                                                    fontSize: 12.5,
                                                                    fontWeight: FontWeight.w600,
                                                                    color: Color(0xFFC8C8D0),
                                                                  ),
                                                                ),
                                                              ),
                                                              if (c.likes > 0) ...[
                                                                const Icon(LucideIcons.thumbsUp, size: 11.5, color: Color(0xFF9898A2)),
                                                                const SizedBox(width: 4),
                                                                Text(
                                                                  _fmtCount(c.likes),
                                                                  style: const TextStyle(
                                                                    fontSize: 11.5,
                                                                    color: Color(0xFF9898A2),
                                                                    fontFeatures: [FontFeature.tabularFigures()],
                                                                  ),
                                                                ),
                                                              ],
                                                            ],
                                                          ),
                                                          const SizedBox(height: 5),
                                                          CommentRichText(
                                                            text: c.content,
                                                            style: const TextStyle(
                                                              fontSize: 13.5,
                                                              height: 1.58,
                                                              color: Color(0xFFF5F3EF),
                                                            ),
                                                          ),
                                                          CommentReplyThread(
                                                            core: widget.core,
                                                            seriesId: widget.seriesId,
                                                            comment: c,
                                                            darkSurface: true,
                                                            fmtCount: _fmtCount,
                                                          ),
                                                        ],
                                                      ),
                                                    ),
                                                  ],
                                                );
                                              },
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    )
        .animate()
        .fadeIn(duration: 180.ms, curve: Curves.easeOutCubic)
        .slideX(begin: 0.05, end: 0, duration: 220.ms, curve: Curves.easeOutCubic);
  }
}
