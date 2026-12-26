import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import 'cinema_surface.dart';
import 'comment_text.dart';

/// 右侧热门评论抽屉（真实公开评论、加载态、空态、失败重试、分页加载）。
/// 顶部预留 44px 安全区，确保标题与刷新/关闭按钮绝不被右上角窗口控制键遮挡。
class CommentsDrawer extends StatefulWidget {
  final HongguoCoreClient core;
  final String seriesId;
  final String vid;
  final VoidCallback onClose;

  const CommentsDrawer({
    super.key,
    required this.core,
    required this.seriesId,
    required this.vid,
    required this.onClose,
  });

  @override
  State<CommentsDrawer> createState() => _CommentsDrawerState();
}

class _CommentsDrawerState extends State<CommentsDrawer> {
  int _reqSeq = 0;
  bool _loading = true;
  bool _loadingMore = false;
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
  void didUpdateWidget(covariant CommentsDrawer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.seriesId != widget.seriesId || oldWidget.vid != widget.vid) {
      _load(reset: true);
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

  Widget _buildAvatar(CommentItem c, AppPalette p) {
    final initial = c.author.trim().isNotEmpty ? c.author.trim()[0] : '红';
    final fallback = Container(
      width: 30,
      height: 30,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: p.surfaceElevated,
        shape: BoxShape.circle,
      ),
      child: Text(
        initial,
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: p.textSecondary),
      ),
    );
    if (c.avatar.isEmpty) return fallback;
    return ClipOval(
      child: Image.network(
        widget.core.coverUrl(c.avatar),
        width: 30,
        height: 30,
        fit: BoxFit.cover,
        cacheWidth: 72,
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Padding(
      // 悬浮圆角克制哑光抽屉：距顶 48px 彻底避开窗口控制键，距右/底各 16px
      padding: const EdgeInsets.fromLTRB(8, 48, 16, 16),
      child: OpticalGlassBox(
        width: 320,
        borderRadius: 18,
        color: p.isDark ? const Color(0xDC121215) : p.surface.withValues(alpha: 0.96),
        borderColor: p.borderStrong,
        shadowColor: p.isDark ? const Color(0x66000000) : const Color(0x1A000000),
        blurSigma: 20,
        elevated: true,
        child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    height: 48,
                    padding: const EdgeInsets.fromLTRB(18, 0, 10, 0),
                    decoration: BoxDecoration(
                      border: Border(bottom: BorderSide(color: p.border)),
                    ),
            child: Row(
              children: [
                Text(
                  '热门评论',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: p.textPrimary),
                ),
                const SizedBox(width: 8),
                if (_total > 0)
                  Text(
                    _fmtCount(_total),
                    style: TextStyle(
                      fontSize: 12,
                      color: p.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                const Spacer(),
                IconButton(
                  onPressed: () => _load(reset: true),
                  icon: Icon(LucideIcons.refreshCw, size: 15, color: p.textSecondary),
                  tooltip: '刷新评论',
                  visualDensity: VisualDensity.compact,
                ),
                IconButton(
                  onPressed: widget.onClose,
                  icon: Icon(LucideIcons.x, size: 16, color: p.textSecondary),
                  tooltip: '关闭评论',
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? Center(
                    child: CircularProgressIndicator(color: p.textSecondary, strokeWidth: 2),
                  )
                : _error.isNotEmpty
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                _error,
                                textAlign: TextAlign.center,
                                style: TextStyle(fontSize: 12.5, color: p.textSecondary),
                              ),
                              const SizedBox(height: 12),
                              OutlinedButton(
                                onPressed: () => _load(reset: true),
                                child: const Text('重试', style: TextStyle(fontSize: 12)),
                              ),
                            ],
                          ),
                        ),
                      )
                    : _items.isEmpty
                        ? Center(
                            child: Text('本集暂无公开热评', style: TextStyle(fontSize: 12.5, color: p.textMuted)),
                          )
                        : NotificationListener<ScrollNotification>(
                            onNotification: (n) {
                              if (n.metrics.extentAfter < 220 && _hasMore && !_loadingMore) {
                                _load(reset: false);
                              }
                              return false;
                            },
                            child: SelectionArea(
                              child: ListView.separated(
                            padding: const EdgeInsets.fromLTRB(18, 14, 18, 24),
                            itemCount: _items.length + (_hasMore ? 1 : 0),
                            separatorBuilder: (_, _) => Divider(color: p.border, height: 24),
                            itemBuilder: (_, i) {
                              if (i == _items.length) {
                                return Center(
                                  child: TextButton(
                                    onPressed: _loadingMore ? null : () => _load(reset: false),
                                    child: Text(_loadingMore ? '加载中…' : '加载更多评论', style: const TextStyle(fontSize: 12)),
                                  ),
                                );
                              }
                              final c = _items[i];
                              return Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  _buildAvatar(c, p),
                                  const SizedBox(width: 11),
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
                                                style: TextStyle(
                                                  fontSize: 12.5,
                                                  fontWeight: FontWeight.w600,
                                                  color: p.textSecondary,
                                                ),
                                              ),
                                            ),
                                            if (c.likes > 0) ...[
                                              Icon(LucideIcons.thumbsUp, size: 12, color: p.textMuted),
                                              const SizedBox(width: 4),
                                              Text(
                                                _fmtCount(c.likes),
                                                style: TextStyle(
                                                  fontSize: 11,
                                                  color: p.textMuted,
                                                  fontFeatures: const [FontFeature.tabularFigures()],
                                                ),
                                              ),
                                            ],
                                          ],
                                        ),
                                        const SizedBox(height: 5),
                                        CommentRichText(
                                          text: c.content,
                                          style: TextStyle(
                                            fontSize: 13.5,
                                            height: 1.6,
                                            color: p.textPrimary,
                                          ),
                                        ),
                                        if (c.createdAtMs != null || c.replies > 0) ...[
                                          const SizedBox(height: 6),
                                          Text(
                                            [
                                              if (c.createdAtMs != null) _fmtTime(c.createdAtMs),
                                              if (c.replies > 0) '${c.replies} 条回复',
                                            ].join(' · '),
                                            style: TextStyle(fontSize: 11, color: p.textMuted),
                                          ),
                                        ],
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
        ],
      ),
      ),
    )
        .animate()
        .fadeIn(duration: 180.ms, curve: Curves.easeOutCubic)
        .slideX(begin: 0.06, end: 0, duration: 200.ms, curve: Curves.easeOutCubic);
  }
}
