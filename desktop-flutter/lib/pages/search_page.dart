import 'package:flutter/material.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import '../widgets/studio_motion.dart';

class SearchPage extends StatefulWidget {
  final HongguoCoreClient core;
  final ValueChanged<DramaItem> onPlay;
  final String initialQuery;
  final int searchNonce;

  const SearchPage({
    super.key,
    required this.core,
    required this.onPlay,
    this.initialQuery = '',
    this.searchNonce = 0,
  });

  @override
  State<SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends State<SearchPage> {
  final TextEditingController _controller = TextEditingController();
  bool _loading = false;
  int _reqSeq = 0;
  bool _searched = false;
  String _error = '';
  String _typeFilter = 'all'; // all | live | comic
  List<DramaItem> _results = const [];

  @override
  void initState() {
    super.initState();
    if (widget.initialQuery.trim().isNotEmpty) {
      _controller.text = widget.initialQuery.trim();
      WidgetsBinding.instance.addPostFrameCallback((_) => _submit());
    }
  }

  @override
  void didUpdateWidget(covariant SearchPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.searchNonce != oldWidget.searchNonce &&
        widget.initialQuery.trim().isNotEmpty) {
      _controller.text = widget.initialQuery.trim();
      _submit();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  String _inferType(DramaItem item) {
    final t = '${item.contentType} ${item.categoryLabel} ${item.title}'.toLowerCase();
    if (t.contains('comic') || t.contains('漫剧') || t.contains('动画')) return 'comic';
    return 'live';
  }

  Future<void> _submit() async {
    final kw = _controller.text.trim();
    if (kw.isEmpty) return;
    final seq = ++_reqSeq;
    setState(() {
      _loading = true;
      _searched = true;
      _error = '';
      _typeFilter = 'all';
    });
    try {
      final list = await widget.core.searchSeries(kw, page: 1);
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        _results = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || seq != _reqSeq) return;
      setState(() {
        _loading = false;
        _error = '搜索失败：$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final filtered = _typeFilter == 'all'
        ? _results
        : _results.where((x) => _inferType(x) == _typeFilter).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(28, 18, 28, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _controller,
                      onSubmitted: (_) => _submit(),
                      style: TextStyle(fontSize: 14, color: context.appPalette.textPrimary),
                      decoration: InputDecoration(
                        hintText: '输入剧名、题材或关键词全网搜索…',
                        hintStyle: TextStyle(color: context.appPalette.textMuted),
                        prefixIcon: Icon(Icons.search_rounded, color: context.appPalette.textSecondary),
                        filled: true,
                        fillColor: context.appPalette.surface,
                        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(999),
                          borderSide: BorderSide(color: context.appPalette.border),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(999),
                          borderSide: BorderSide(color: context.appPalette.border),
                        ),
                        focusedBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(999),
                          borderSide: BorderSide(color: context.appPalette.borderStrong),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  FilledButton(
                    onPressed: _submit,
                    style: FilledButton.styleFrom(
                      backgroundColor: context.appPalette.isDark
                          ? const Color(0xFFECECEE)
                          : const Color(0xFF1C1C1E),
                      foregroundColor: context.appPalette.isDark
                          ? const Color(0xFF0F0F11)
                          : Colors.white,
                      padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
                      shape: const StadiumBorder(),
                    ),
                    child: const Text('搜索'),
                  ),
                ],
              ),
              if (_searched && _results.isNotEmpty) ...[
                const SizedBox(height: 12),
                Row(
                  children: [
                    for (final (slug, label) in const [
                      ('all', '全部'),
                      ('live', '真人剧'),
                      ('comic', '漫剧'),
                    ])
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: Material(
                          color: _typeFilter == slug ? context.appPalette.surfaceElevated : Colors.transparent,
                          shape: StadiumBorder(
                            side: BorderSide(
                              color: _typeFilter == slug ? context.appPalette.borderStrong : Colors.transparent,
                            ),
                          ),
                          child: InkWell(
                            customBorder: const StadiumBorder(),
                            onTap: () => setState(() => _typeFilter = slug),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
                              child: Text(
                                label,
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: _typeFilter == slug ? FontWeight.w600 : FontWeight.w500,
                                  color: _typeFilter == slug
                                      ? context.appPalette.textPrimary
                                      : context.appPalette.textSecondary,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    const Spacer(),
                    Text(
                      '共 ${filtered.length} 部',
                      style: TextStyle(fontSize: 12, color: context.appPalette.textMuted),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? Center(
                  child: CircularProgressIndicator(color: context.appPalette.textSecondary, strokeWidth: 2),
                )
              : _error.isNotEmpty
                  ? Center(child: Text(_error, style: TextStyle(color: context.appPalette.accent)))
                  : !_searched
                      ? Center(
                          child: Text(
                            '输入关键词回车开始全网检索',
                            style: TextStyle(fontSize: 13, color: context.appPalette.textMuted),
                          ),
                        )
                      : filtered.isEmpty
                          ? Center(
                              child: Text(
                                '未找到相关短剧，换个词试试',
                                style: TextStyle(fontSize: 13, color: context.appPalette.textMuted),
                              ),
                            )
                          : LayoutBuilder(
                              builder: (context, constraints) {
                                final cols = (constraints.maxWidth / 220).floor().clamp(3, 5);
                                return GridView.builder(
                                  padding: const EdgeInsets.fromLTRB(28, 4, 28, 32),
                                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                                    crossAxisCount: cols,
                                    crossAxisSpacing: 16,
                                    mainAxisSpacing: 22,
                                    childAspectRatio: 0.60,
                                  ),
                                  itemCount: filtered.length,
                                  itemBuilder: (context, index) {
                                    final item = filtered[index];
                                    return StudioPosterCard(
                                      coverUrl: widget.core.coverUrl(item.cover),
                                      title: item.title,
                                      subtitle: item.description,
                                      bottomLeftBadge: item.total > 0 ? '全${item.total}集' : null,
                                      cacheWidth: 320,
                                      onTap: () => widget.onPlay(item),
                                    );
                                  },
                                );
                              },
                            ),
        ),
      ],
    );
  }
}
