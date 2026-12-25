import 'package:flutter/material.dart';
import '../core_client.dart';

/// 右侧热门评论抽屉（真实公开评论、加载态、空态、失败重试、分页加载）。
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
    if (widget.seriesId.isEmpty || widget.vid.isEmpty) {
      setState(() {
        _loading = false;
        _items = const [];
        _error = '当前集暂未取得评论编号';
      });
      return;
    }
    if (reset) {
      setState(() {
        _loading = true;
        _error = '';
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
      if (!mounted) return;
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
      if (!mounted) return;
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

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 344,
      decoration: const BoxDecoration(
        color: Color(0xFF0E0E12),
        border: Border(left: BorderSide(color: Color(0x18FFFFFF))),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            height: 60,
            padding: const EdgeInsets.fromLTRB(18, 0, 12, 0),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: Color(0x14FFFFFF))),
            ),
            child: Row(
              children: [
                const Text(
                  '热门评论',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                ),
                const SizedBox(width: 8),
                if (_total > 0)
                  Text(
                    _fmtCount(_total),
                    style: const TextStyle(
                      fontSize: 12,
                      color: Color(0xFFA1A1AA),
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                const Spacer(),
                IconButton(
                  onPressed: () => _load(reset: true),
                  icon: const Icon(Icons.refresh_rounded, size: 17, color: Color(0xFFA1A1AA)),
                  tooltip: '刷新评论',
                ),
                IconButton(
                  onPressed: widget.onClose,
                  icon: const Icon(Icons.close_rounded, size: 18, color: Color(0xFFA1A1AA)),
                  tooltip: '关闭评论',
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(
                    child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
                  )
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
                                style: const TextStyle(fontSize: 12.5, color: Color(0xFFA1A1AA)),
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
                        ? const Center(
                            child: Text('本集暂无公开热评', style: TextStyle(fontSize: 12.5, color: Color(0xFFA1A1AA))),
                          )
                        : ListView.separated(
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                            itemCount: _items.length + (_hasMore ? 1 : 0),
                            separatorBuilder: (_, __) => const Divider(color: Color(0x14FFFFFF), height: 22),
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
                                  CircleAvatar(
                                    radius: 15,
                                    backgroundColor: const Color(0xFF1F1F26),
                                    backgroundImage: c.avatar.isNotEmpty
                                        ? NetworkImage(widget.core.coverUrl(c.avatar))
                                        : null,
                                    child: c.avatar.isEmpty
                                        ? Text(
                                            c.author.isNotEmpty ? c.author[0] : '红',
                                            style: const TextStyle(fontSize: 11, color: Color(0xFFD4D4D8)),
                                          )
                                        : null,
                                  ),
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
                                                  color: Color(0xFFD4D4D8),
                                                ),
                                              ),
                                            ),
                                            if (c.likes > 0) ...[
                                              const Icon(Icons.thumb_up_alt_outlined, size: 12, color: Color(0xFF71717A)),
                                              const SizedBox(width: 3),
                                              Text(
                                                _fmtCount(c.likes),
                                                style: const TextStyle(
                                                  fontSize: 11,
                                                  color: Color(0xFFA1A1AA),
                                                  fontFeatures: [FontFeature.tabularFigures()],
                                                ),
                                              ),
                                            ],
                                          ],
                                        ),
                                        const SizedBox(height: 5),
                                        Text(
                                          c.content,
                                          style: const TextStyle(
                                            fontSize: 13.5,
                                            height: 1.55,
                                            color: Color(0xFFF5F5F7),
                                          ),
                                        ),
                                        if (c.createdAtMs != null || c.replies > 0) ...[
                                          const SizedBox(height: 5),
                                          Text(
                                            [
                                              if (c.createdAtMs != null) _fmtTime(c.createdAtMs),
                                              if (c.replies > 0) '${c.replies} 条回复',
                                            ].join(' · '),
                                            style: const TextStyle(fontSize: 11, color: Color(0xFF71717A)),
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
        ],
      ),
    );
  }
}
