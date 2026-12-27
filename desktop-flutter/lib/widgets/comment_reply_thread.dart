import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../core_client.dart';
import 'comment_text.dart';
import 'press_scale.dart';

/// 全站共享的楼中楼评论回复组件（1:1 对齐剧集详情页视觉与交互）：
/// - 胶囊触发条：「展开 N 条回复 ⌄」/「收起回复 ^」带 PressScale(0.97) 按压反馈
/// - AnimatedSize(200ms easeOutCubic) 丝滑展开/收起
/// - 左侧细竖线缩进楼层：头像 + 作者 + 正文 + 时间 + 点赞数 + 分页「展开更多回复」+ 失败重试
class CommentReplyThread extends StatefulWidget {
  final HongguoCoreClient core;
  final String seriesId;
  final CommentItem comment;
  final bool darkSurface;
  final String Function(int)? fmtCount;

  const CommentReplyThread({
    super.key,
    required this.core,
    required this.seriesId,
    required this.comment,
    this.darkSurface = true,
    this.fmtCount,
  });

  @override
  State<CommentReplyThread> createState() => _CommentReplyThreadState();
}

class _CommentReplyThreadState extends State<CommentReplyThread> {
  bool _open = false;
  bool _loading = false;
  bool _hasMore = false;
  String _nextCursor = '';
  String _error = '';
  List<CommentItem> _items = const [];

  @override
  void didUpdateWidget(covariant CommentReplyThread oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.comment.id != widget.comment.id || oldWidget.seriesId != widget.seriesId) {
      _open = false;
      _loading = false;
      _hasMore = false;
      _nextCursor = '';
      _error = '';
      _items = const [];
    }
  }

  String _formatCount(int n) {
    if (widget.fmtCount != null) return widget.fmtCount!(n);
    if (n >= 10000) return '${(n / 10000).toStringAsFixed(1)}万';
    return '$n';
  }

  String _formatTime(int? ms) {
    if (ms == null || ms <= 0) return '';
    final dt = DateTime.fromMillisecondsSinceEpoch(ms);
    final diff = DateTime.now().difference(dt);
    if (diff.inMinutes < 1) return '刚刚';
    if (diff.inHours < 1) return '${diff.inMinutes}分钟前';
    if (diff.inDays < 1) return '${diff.inHours}小时前';
    if (diff.inDays < 30) return '${diff.inDays}天前';
    return '${dt.year}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
  }

  void _toggle() {
    if (_open) {
      setState(() => _open = false);
      return;
    }
    setState(() => _open = true);
    if (_items.isEmpty && !_loading) {
      _load(reset: true);
    }
  }

  Future<void> _load({required bool reset}) async {
    if (_loading || widget.seriesId.isEmpty || widget.comment.id.isEmpty) return;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final res = await widget.core.fetchSeriesReplies(
        seriesId: widget.seriesId,
        commentId: widget.comment.id,
        cursor: reset ? '' : _nextCursor,
        count: 10,
      );
      if (!mounted) return;
      if (!res.success) {
        setState(() {
          _loading = false;
          _error = res.error.isNotEmpty ? res.error : '加载回复失败';
        });
        return;
      }
      setState(() {
        _loading = false;
        _hasMore = res.hasMore;
        _nextCursor = res.nextCursor;
        _items = reset ? res.items : [..._items, ...res.items];
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '加载回复失败';
      });
    }
  }

  Widget _buildReplyAvatar(CommentItem r, Color bg, Color fg) {
    final ch = r.author.trim().isNotEmpty ? r.author.trim()[0] : '红';
    final fallback = Container(
      width: 22,
      height: 22,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
      child: Text(ch, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w600, color: fg)),
    );
    if (r.avatar.isEmpty) return fallback;
    return ClipOval(
      child: Image.network(
        widget.core.coverUrl(r.avatar),
        width: 22,
        height: 22,
        fit: BoxFit.cover,
        cacheWidth: 56,
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.comment;
    final dark = widget.darkSurface;
    final textPrimary = dark ? const Color(0xFFF0EDE6) : const Color(0xFF18181B);
    final textSecondary = dark ? const Color(0xFFA8A8B4) : const Color(0xFF52525B);
    final textMuted = dark ? const Color(0xFF767684) : const Color(0xFF8A8A94);
    final chipBg = _open
        ? (dark ? const Color(0x1EFFFFFF) : const Color(0x10000000))
        : (dark ? const Color(0x0DFFFFFF) : const Color(0x08000000));
    final chipBorder = _open
        ? (dark ? const Color(0x32FFFFFF) : const Color(0x22000000))
        : (dark ? const Color(0x14FFFFFF) : const Color(0x12000000));
    final threadLine = dark ? const Color(0x24FFFFFF) : const Color(0x1C000000);
    final avatarBg = dark ? const Color(0xFF23232B) : const Color(0xFFE4E4E8);

    final timeStr = _formatTime(c.createdAtMs);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 6),
        Row(
          children: [
            if (timeStr.isNotEmpty) ...[
              Text(
                timeStr,
                style: TextStyle(fontSize: 11, color: textMuted),
              ),
              const SizedBox(width: 10),
            ],
            if (c.replies > 0 && widget.seriesId.isNotEmpty && c.id.isNotEmpty)
              PressScale(
                pressedScale: 0.96,
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: _toggle,
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 140),
                      curve: Curves.easeOutCubic,
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                      decoration: BoxDecoration(
                        color: chipBg,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: chipBorder, width: 0.8),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            LucideIcons.messageSquare,
                            size: 11,
                            color: _open ? textPrimary : textSecondary,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            _open ? '收起回复' : '展开 ${c.replies} 条回复',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: _open ? FontWeight.w500 : FontWeight.w400,
                              color: _open ? textPrimary : textSecondary,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            ),
                          ),
                          const SizedBox(width: 2),
                          Icon(
                            _open ? LucideIcons.chevronUp : LucideIcons.chevronDown,
                            size: 12,
                            color: _open ? textPrimary : textMuted,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
        AnimatedSize(
          duration: const Duration(milliseconds: 200),
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          child: _open
              ? Container(
                  margin: const EdgeInsets.only(top: 10, left: 4),
                  padding: const EdgeInsets.only(left: 12),
                  decoration: BoxDecoration(
                    border: Border(
                      left: BorderSide(color: threadLine, width: 1.5),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final r in _items)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              _buildReplyAvatar(r, avatarBg, textSecondary),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            r.author,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              fontSize: 11.5,
                                              fontWeight: FontWeight.w600,
                                              color: textSecondary,
                                            ),
                                          ),
                                        ),
                                        if (r.likes > 0) ...[
                                          Icon(LucideIcons.thumbsUp, size: 10.5, color: textMuted),
                                          const SizedBox(width: 3),
                                          Text(
                                            _formatCount(r.likes),
                                            style: TextStyle(
                                              fontSize: 10.5,
                                              color: textMuted,
                                              fontFeatures: const [FontFeature.tabularFigures()],
                                            ),
                                          ),
                                        ],
                                      ],
                                    ),
                                    const SizedBox(height: 3),
                                    CommentRichText(
                                      text: r.content,
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        height: 1.52,
                                        color: textPrimary,
                                      ),
                                    ),
                                    if (r.createdAtMs != null) ...[
                                      const SizedBox(height: 3),
                                      Text(
                                        _formatTime(r.createdAtMs),
                                        style: TextStyle(fontSize: 10.5, color: textMuted),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      if (_loading)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 8),
                          child: Row(
                            children: [
                              SizedBox(
                                width: 12,
                                height: 12,
                                child: CircularProgressIndicator(
                                  strokeWidth: 1.5,
                                  color: textMuted,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text('正在加载回复…', style: TextStyle(fontSize: 11, color: textMuted)),
                            ],
                          ),
                        ),
                      if (_error.isNotEmpty && !_loading)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: GestureDetector(
                            onTap: () => _load(reset: _items.isEmpty),
                            child: MouseRegion(
                              cursor: SystemMouseCursors.click,
                              child: Text(
                                '$_error · 点击重试',
                                style: const TextStyle(fontSize: 11, color: Color(0xFFFF8F94)),
                              ),
                            ),
                          ),
                        ),
                      if (_hasMore && !_loading)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 2),
                          child: GestureDetector(
                            onTap: () => _load(reset: false),
                            child: MouseRegion(
                              cursor: SystemMouseCursors.click,
                              child: Text(
                                '展开更多回复',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w500,
                                  color: textSecondary,
                                ),
                              ),
                            ),
                          ),
                        ),
                      if (!_loading && _error.isEmpty && _items.isEmpty)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: Text('暂无公开回复', style: TextStyle(fontSize: 11, color: textMuted)),
                        ),
                    ],
                  ),
                )
              : const SizedBox.shrink(),
        ),
      ],
    );
  }
}
