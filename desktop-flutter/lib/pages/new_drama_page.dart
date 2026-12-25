import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../widgets/studio_motion.dart';

class NewDramaPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final ValueChanged<DramaItem> onOpenDetail;

  const NewDramaPage({
    super.key,
    required this.core,
    required this.store,
    required this.onOpenDetail,
  });

  @override
  State<NewDramaPage> createState() => _NewDramaPageState();
}

class _NewDramaPageState extends State<NewDramaPage> {
  String _category = 'all';
  bool _loading = true;
  String _error = '';
  List<DramaItem> _items = const [];

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onStoreChanged);
    _load();
  }

  @override
  void dispose() {
    widget.store.removeListener(_onStoreChanged);
    super.dispose();
  }

  void _onStoreChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final list = await widget.core.fetchBrowse(category: _category, page: 1);
      if (!mounted) return;
      setState(() {
        _items = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '加载新剧失败：$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(
        child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2),
      );
    }
    if (_error.isNotEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error, style: const TextStyle(color: Color(0xFFF87171), fontSize: 13)),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: _load, child: const Text('重试')),
          ],
        ),
      );
    }

    return CustomScrollView(
      slivers: [
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(28, 16, 28, 14),
            child: Row(
              children: [
                for (final (slug, label) in const [
                  ('all', '全部上新'),
                  ('real-drama', '真人剧'),
                  ('comic-drama', '漫剧'),
                  ('ai-drama', 'AI剧'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Material(
                      color: _category == slug ? const Color(0x1FFFFFFF) : Colors.transparent,
                      shape: StadiumBorder(
                        side: BorderSide(
                          color: _category == slug ? const Color(0x38FFFFFF) : Colors.transparent,
                        ),
                      ),
                      child: InkWell(
                        customBorder: const StadiumBorder(),
                        onTap: () {
                          if (_category == slug) return;
                          setState(() => _category = slug);
                          _load();
                        },
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                          child: Text(
                            label,
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: _category == slug ? FontWeight.w600 : FontWeight.w500,
                              color: _category == slug ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                const Spacer(),
                Text(
                  '近期收录  共 ${_items.length} 部',
                  style: const TextStyle(fontSize: 12, color: Color(0xFF71717A)),
                ),
                const SizedBox(width: 6),
                IconButton(
                  onPressed: _load,
                  icon: const Icon(Icons.refresh_rounded, size: 17, color: Color(0xFF9CA3AF)),
                  tooltip: '刷新新剧',
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(28, 2, 28, 32),
          sliver: SliverLayoutBuilder(
            builder: (context, constraints) {
              final w = constraints.crossAxisExtent;
              final cols = w >= 1220 ? 7 : (w >= 980 ? 5 : (w >= 720 ? 4 : 3));
              return SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: cols,
                  crossAxisSpacing: 14,
                  mainAxisSpacing: 22,
                  childAspectRatio: 0.60,
                ),
                delegate: SliverChildBuilderDelegate(
                  (context, index) {
                    final item = _items[index];
                    final reserved = widget.store.isReserved(item.seriesId);
                    return Stack(
                      children: [
                        StudioPosterCard(
                          coverUrl: widget.core.coverUrl(item.cover),
                          title: item.title,
                          subtitle: [
                            if (item.total > 0) '全 ${item.total} 集',
                            if (item.categoryLabel.isNotEmpty) item.categoryLabel,
                          ].join(' · '),
                          badge: '新剧',
                          cacheWidth: 300,
                          onTap: () => widget.onOpenDetail(item),
                        ),
                        Positioned(
                          top: 8,
                          right: 8,
                          child: Material(
                            color: reserved ? const Color(0xE6C41E27) : const Color(0xB80B0B0D),
                            shape: const StadiumBorder(),
                            child: InkWell(
                              customBorder: const StadiumBorder(),
                              onTap: () => widget.store.toggleReservation(item),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                child: Text(
                                  reserved ? '已预约' : '+ 预约',
                                  style: const TextStyle(
                                    fontSize: 10.5,
                                    fontWeight: FontWeight.w600,
                                    color: Colors.white,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                  childCount: _items.length,
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}
