import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../core_client.dart';
import '../comment_reply_thread.dart';
import '../comment_text.dart';
import '../emoji_map.dart';
import '../press_scale.dart';
import '../studio_skeleton.dart';
import 'player_chrome.dart';

class PlayerEpisodesPopover extends StatefulWidget {
  final List<EpisodeItem> episodes;
  final List<SeasonItem> seasons;
  final String currentSeriesId;
  final int totalEpisodes;
  final int currentIndex;
  final int epPage;
  final int epPageSize;
  final bool epDesc;
  final bool loading;
  final bool groupTenEpisodes;
  final TextEditingController jumpController;
  final ValueChanged<int> onPageChanged;
  final VoidCallback onToggleDesc;
  final VoidCallback onToggleGroupTen;
  final ValueChanged<EpisodeItem> onSelectEpisode;
  final ValueChanged<EpisodeItem?>? onPreviewEpisode;
  final ValueChanged<DramaItem?>? onPreviewSeason;
  final ValueChanged<DramaItem>? onSwitchDrama;
  final ValueChanged<String>? onNotice;
  final VoidCallback onClose;

  const PlayerEpisodesPopover({
    super.key,
    required this.episodes,
    this.seasons = const [],
    this.currentSeriesId = '',
    required this.totalEpisodes,
    required this.currentIndex,
    required this.epPage,
    required this.epPageSize,
    required this.epDesc,
    required this.loading,
    required this.groupTenEpisodes,
    required this.jumpController,
    required this.onPageChanged,
    required this.onToggleDesc,
    required this.onToggleGroupTen,
    required this.onSelectEpisode,
    this.onPreviewEpisode,
    this.onPreviewSeason,
    this.onSwitchDrama,
    this.onNotice,
    required this.onClose,
  });

  @override
  State<PlayerEpisodesPopover> createState() => _PlayerEpisodesPopoverState();
}

class _PlayerEpisodesPopoverState extends State<PlayerEpisodesPopover> {
  final ScrollController _scrollCtrl = ScrollController();
  bool _showJumpBar = false;
  bool _hasMoreBelow = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncScrollEdge());
  }

  @override
  void didUpdateWidget(covariant PlayerEpisodesPopover oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.epPage != widget.epPage ||
        oldWidget.epDesc != widget.epDesc ||
        oldWidget.episodes.length != widget.episodes.length) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _syncScrollEdge());
    }
  }

  @override
  void dispose() {
    _scrollCtrl.dispose();
    super.dispose();
  }

  void _syncScrollEdge() {
    if (!mounted || !_scrollCtrl.hasClients) return;
    final pos = _scrollCtrl.position;
    final more = pos.maxScrollExtent - pos.pixels > 6.0;
    if (more != _hasMoreBelow) {
      setState(() => _hasMoreBelow = more);
    }
  }

  void _doJump() {
    final maxEp = widget.totalEpisodes > 0 ? widget.totalEpisodes : widget.episodes.length;
    final target = int.tryParse(widget.jumpController.text.trim());
    if (target == null || target < 1 || target > widget.episodes.length) {
      widget.onNotice?.call(maxEp > 0 ? '请输入 1–$maxEp 之间的集号' : '剧集列表尚未加载');
      return;
    }
    final ep = widget.episodes.where((e) => e.index == target).firstOrNull;
    if (ep == null) {
      widget.onNotice?.call('未找到第 $target 集');
      return;
    }
    widget.jumpController.clear();
    setState(() => _showJumpBar = false);
    widget.onSelectEpisode(ep);
  }

  void _locateCurrent(List<EpisodeItem> ordered) {
    final posInOrdered = ordered.indexWhere((e) => e.index == widget.currentIndex);
    if (posInOrdered < 0) return;
    final targetPage = posInOrdered ~/ widget.epPageSize;
    if (targetPage != widget.epPage) {
      widget.onPageChanged(targetPage);
    }
    final indexInPage = posInOrdered % widget.epPageSize;
    final targetRow = indexInPage ~/ 4;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scrollCtrl.hasClients) return;
      final dest = (targetRow * 54.0).clamp(0.0, _scrollCtrl.position.maxScrollExtent);
      _scrollCtrl.animateTo(
        dest,
        duration: const Duration(milliseconds: 240),
        curve: Curves.easeOutCubic,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final ordered = widget.epDesc ? widget.episodes.reversed.toList() : widget.episodes;
    final pageCount = ordered.isNotEmpty ? ((ordered.length - 1) ~/ widget.epPageSize) + 1 : 1;
    final safePage = widget.epPage.clamp(0, pageCount - 1);
    final start = safePage * widget.epPageSize;
    final end = (start + widget.epPageSize).clamp(0, ordered.length);
    final slice = ordered.isNotEmpty ? ordered.sublist(start, end) : const <EpisodeItem>[];
    final maxEp = widget.totalEpisodes > 0 ? widget.totalEpisodes : widget.episodes.length;
    final hasCurrentSeason = widget.seasons.any((s) => s.drama.seriesId == widget.currentSeriesId);

    return PlayerPopoverCard(
      width: 344,
      title: '选集',
      badge: maxEp > 0 ? '$maxEp 集' : null,
      dockedRight: true,
      expandChild: true,
      origin: Alignment.centerRight,
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            onPressed: () => setState(() => _showJumpBar = !_showJumpBar),
            icon: Icon(
              LucideIcons.search,
              size: 13.5,
              color: _showJumpBar ? Colors.white : const Color(0xFF8E8E98),
            ),
            tooltip: '输入集号直达',
            visualDensity: VisualDensity.compact,
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
          ),
          IconButton(
            onPressed: widget.onToggleDesc,
            icon: Icon(
              widget.epDesc ? LucideIcons.arrowUpNarrowWide : LucideIcons.arrowDownWideNarrow,
              size: 14,
              color: widget.epDesc ? Colors.white : const Color(0xFF8E8E98),
            ),
            tooltip: widget.epDesc ? '当前倒序，点击切正序' : '当前正序，点击切倒序',
            visualDensity: VisualDensity.compact,
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
          ),
        ],
      ),
      onClose: widget.onClose,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 按需展开的极简无框集号直达输入（平时隐藏，保持画面零表单噪音）
          AnimatedSize(
            duration: const Duration(milliseconds: 180),
            curve: Curves.easeOutCubic,
            child: _showJumpBar
                ? Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Container(
                      height: 34,
                      padding: const EdgeInsets.only(left: 12, right: 6),
                      decoration: BoxDecoration(
                        color: const Color(0x12FFFFFF),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: widget.jumpController,
                              autofocus: true,
                              keyboardType: TextInputType.number,
                              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                              onSubmitted: (_) => _doJump(),
                              style: const TextStyle(
                                fontSize: 12.5,
                                color: Colors.white,
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                              decoration: InputDecoration(
                                isDense: true,
                                hintText: '输入集号 1–$maxEp 回车跳转',
                                hintStyle: const TextStyle(fontSize: 12, color: Color(0xFF6E6E78)),
                                border: InputBorder.none,
                                contentPadding: EdgeInsets.zero,
                              ),
                            ),
                          ),
                          InkWell(
                            borderRadius: BorderRadius.circular(6),
                            onTap: _doJump,
                            child: const Padding(
                              padding: EdgeInsets.all(5),
                              child: Icon(
                                LucideIcons.cornerDownLeft,
                                size: 13,
                                color: Color(0xFFD4D4DC),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  )
                : const SizedBox.shrink(),
          ),

          // 可滚动主体：微胶囊分季 + 舒展下划线 50 集分组 + 4 列数字格（底部智能羽化渐隐 + 3px 细滚轨）
          Expanded(
            child: widget.loading
                ? const Center(
                    child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                  )
                : NotificationListener<ScrollNotification>(
                    onNotification: (n) {
                      if (n.metrics.axis == Axis.vertical) {
                        final more = n.metrics.maxScrollExtent - n.metrics.pixels > 6.0;
                        if (more != _hasMoreBelow) {
                          setState(() => _hasMoreBelow = more);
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
                          child: SingleChildScrollView(
                          controller: _scrollCtrl,
                          physics: const ClampingScrollPhysics(),
                          padding: const EdgeInsets.only(bottom: 14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              if (widget.seasons.length > 1 ||
                                  (widget.seasons.isNotEmpty && !hasCurrentSeason)) ...[
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    if (!hasCurrentSeason)
                                      const Padding(
                                        padding: EdgeInsets.only(right: 2),
                                        child: Text(
                                          '其他分季',
                                          style: TextStyle(fontSize: 11, color: Color(0xFF6E6E7A)),
                                        ),
                                      ),
                                    for (final s in widget.seasons)
                                      Builder(
                                        builder: (_) {
                                          final isCur = s.drama.seriesId == widget.currentSeriesId;
                                          return MouseRegion(
                                            onEnter: (_) => widget.onPreviewSeason?.call(isCur || s.upcoming ? null : s.drama),
                                            onExit: (_) => widget.onPreviewSeason?.call(null),
                                            cursor: SystemMouseCursors.click,
                                            child: GestureDetector(
                                              onTap: () {
                                                if (isCur) return;
                                                widget.onSwitchDrama?.call(s.drama);
                                              },
                                              child: Container(
                                                padding: const EdgeInsets.symmetric(
                                                  horizontal: 9,
                                                  vertical: 4,
                                                ),
                                                decoration: BoxDecoration(
                                                  color: isCur
                                                      ? const Color(0x22FFFFFF)
                                                      : const Color(0x0DFFFFFF),
                                                  borderRadius: BorderRadius.circular(999),
                                                ),
                                                child: Text(
                                                  s.seasonBadge,
                                                  style: TextStyle(
                                                    fontSize: 11,
                                                    fontWeight: isCur ? FontWeight.w600 : FontWeight.w400,
                                                    color: isCur
                                                        ? Colors.white
                                                        : const Color(0xFFA0A0AE),
                                                  ),
                                                ),
                                              ),
                                            ),
                                          );
                                        },
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 14),
                              ],

                              // 舒展行距的纯文字 + 贴合下划线分段导航（与上方胶囊分季拉开清晰层级）
                              if (pageCount > 1) ...[
                                Wrap(
                                  spacing: 14,
                                  runSpacing: 12,
                                  children: [
                                    for (int i = 0; i < pageCount; i++)
                                      Builder(
                                        builder: (_) {
                                          final s = i * widget.epPageSize + 1;
                                          final e = ((i + 1) * widget.epPageSize).clamp(1, ordered.length);
                                          final active = i == safePage;
                                          return MouseRegion(
                                            cursor: SystemMouseCursors.click,
                                            child: GestureDetector(
                                              behavior: HitTestBehavior.opaque,
                                              onTap: () => widget.onPageChanged(i),
                                              child: Column(
                                                mainAxisSize: MainAxisSize.min,
                                                children: [
                                                  Text(
                                                    '$s–$e',
                                                    style: TextStyle(
                                                      fontSize: 12.5,
                                                      fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                                                      color: active
                                                          ? Colors.white
                                                          : const Color(0xFF767682),
                                                      fontFeatures: const [FontFeature.tabularFigures()],
                                                    ),
                                                  ),
                                                  const SizedBox(height: 3),
                                                  AnimatedContainer(
                                                    duration: const Duration(milliseconds: 160),
                                                    width: active ? 18 : 0,
                                                    height: 2,
                                                    decoration: BoxDecoration(
                                                      color: Colors.white,
                                                      borderRadius: BorderRadius.circular(2),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          );
                                        },
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 16),
                              ],

                              // 4 列宽敞无描边数字格
                              GridView.builder(
                                shrinkWrap: true,
                                physics: const NeverScrollableScrollPhysics(),
                                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                                  crossAxisCount: 4,
                                  mainAxisSpacing: 8,
                                  crossAxisSpacing: 8,
                                  childAspectRatio: 1.52,
                                ),
                                itemCount: slice.length,
                                itemBuilder: (_, i) {
                                  final ep = slice[i];
                                  final active = ep.index == widget.currentIndex;
                                  final watched = ep.index < widget.currentIndex;
                                  return _EpisodeCell(
                                    index: ep.index,
                                    active: active,
                                    watched: watched,
                                    onHover: (over) => widget.onPreviewEpisode?.call(over && !active ? ep : null),
                                    onTap: () => widget.onSelectEpisode(ep),
                                  );
                                },
                              ),
                            ],
                          ),
                        ),
                      ),
                      ),
                    ),
                  ),
          ),

          // 底部极轻单行辅助栏：定位当前集 + 10集快跳（去重且实用）
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Row(
              children: [
                MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    onTap: () => _locateCurrent(ordered),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(LucideIcons.crosshair, size: 12, color: Color(0xFF8C8C9A)),
                        SizedBox(width: 5),
                        Text(
                          '定位当前集',
                          style: TextStyle(fontSize: 11.5, color: Color(0xFF8C8C9A)),
                        ),
                      ],
                    ),
                  ),
                ),
                const Spacer(),
                MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    onTap: widget.onToggleGroupTen,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: widget.groupTenEpisodes
                                ? PlayerColors.accent
                                : const Color(0xFF4A4A54),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          widget.groupTenEpisodes ? '10集快跳已开' : '10集快跳',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: widget.groupTenEpisodes
                                ? const Color(0xFFE4E4EC)
                                : const Color(0xFF767682),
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
    );
  }
}

class _EpisodeCell extends StatefulWidget {
  final ValueChanged<bool> onHover;
  final int index;
  final bool active;
  final bool watched;
  final VoidCallback onTap;

  const _EpisodeCell({
    required this.onHover,
    required this.index,
    required this.active,
    required this.watched,
    required this.onTap,
  });

  @override
  State<_EpisodeCell> createState() => _EpisodeCellState();
}

class _EpisodeCellState extends State<_EpisodeCell> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final active = widget.active;
    final bg = active
        ? Colors.white
        : (_hovered ? const Color(0x1FFFFFFF) : const Color(0x0BFFFFFF));
    final fg = active
        ? const Color(0xFF0E0E12)
        : (_hovered
            ? Colors.white
            : (widget.watched ? const Color(0xFF6E6E7A) : const Color(0xFFD0D0DA)));

    return PressScale(
      pressedScale: 0.95,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) {
          widget.onHover(true);
          setState(() => _hovered = true);
        },
        onExit: (_) {
          widget.onHover(false);
          setState(() => _hovered = false);
        },
        child: GestureDetector(
          onTap: widget.onTap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 140),
            curve: Curves.easeOutCubic,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (active) ...[
                  const Icon(
                    Icons.play_arrow_rounded,
                    size: 14,
                    color: PlayerColors.accent,
                  ),
                  const SizedBox(width: 1),
                ],
                Text(
                  widget.index.toString().padLeft(2, '0'),
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                    color: fg,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class PlayerInfoPopover extends StatelessWidget {
  final HongguoCoreClient core;
  final DramaItem drama;
  final int totalEpisodes;
  final String streamUrl;
  final List<SeasonItem> seasons;
  final List<DramaItem> relatedWorks;
  final VoidCallback? onOpenDetail;
  final VoidCallback onLaunchExternal;
  final ValueChanged<DramaItem>? onSwitchDrama;
  final ValueChanged<String> onNotice;
  final VoidCallback onClose;

  const PlayerInfoPopover({
    super.key,
    required this.core,
    required this.drama,
    required this.totalEpisodes,
    required this.streamUrl,
    required this.seasons,
    required this.relatedWorks,
    this.onOpenDetail,
    required this.onLaunchExternal,
    this.onSwitchDrama,
    required this.onNotice,
    required this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final d = drama;
    return PlayerPopoverCard(
      width: 344,
      title: '剧集简介',
      dockedRight: true,
      expandChild: true,
      onClose: onClose,
      child: _GlassScrollViewport(
        child: SelectionArea(
          child: ListView(
            padding: const EdgeInsets.only(bottom: 18),
            children: [
              Text(
                d.title,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: PlayerColors.paper),
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: [
                  if (totalEpisodes > 0)
                    Text('全 $totalEpisodes 集', style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                  if (d.categoryLabel.isNotEmpty)
                    Text(d.categoryLabel, style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                  if (d.heat.isNotEmpty)
                    Text(d.heat, style: const TextStyle(fontSize: 12, color: Color(0xFF9CA3AF))),
                ],
              ),
              if (d.description.isNotEmpty) ...[
                const SizedBox(height: 12),
                Text(
                  replaceBracketEmojiWithUnicode(d.description),
                  style: const TextStyle(fontSize: 13, height: 1.65, color: Color(0xFFD4CFC7)),
                ),
              ],
              const SizedBox(height: 14),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (onOpenDetail != null)
                    OutlinedButton.icon(
                      onPressed: () {
                        onClose();
                        onOpenDetail!();
                      },
                      icon: const Icon(LucideIcons.fileText, size: 13.5),
                      label: const Text('打开详情页', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: PlayerColors.paper,
                        side: const BorderSide(color: Color(0x2EFFFFFF)),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      ),
                    ),
                  OutlinedButton.icon(
                    onPressed: onLaunchExternal,
                    icon: const Icon(LucideIcons.externalLink, size: 13.5),
                    label: const Text('外部播放器', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: PlayerColors.paper,
                      side: const BorderSide(color: Color(0x2EFFFFFF)),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: () async {
                      if (streamUrl.isEmpty) {
                        onNotice('播放地址尚未就绪');
                        return;
                      }
                      await Clipboard.setData(ClipboardData(text: streamUrl));
                      onNotice('已复制当前集播放地址');
                    },
                    icon: const Icon(LucideIcons.copy, size: 13.5),
                    label: const Text('复制流地址', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: const Color(0xFFD4CFC7),
                      side: const BorderSide(color: Color(0x22FFFFFF)),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    ),
                  ),
                ],
              ),
              if (seasons.length > 1) ...[
                const SizedBox(height: 18),
                const Text(
                  '系列分季',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PlayerColors.paper),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final s in seasons)
                      InkWell(
                        onHover: (over) => core.previewSelection(
                          over && !s.upcoming && s.drama.seriesId != d.seriesId ? s.drama : null,
                        ),
                        borderRadius: BorderRadius.circular(8),
                        onTap: () {
                          if (s.drama.seriesId == d.seriesId) return;
                          onSwitchDrama?.call(s.drama);
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                          decoration: BoxDecoration(
                            color: s.drama.seriesId == d.seriesId
                                ? const Color(0x28E50914)
                                : const Color(0x14FFFFFF),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: s.drama.seriesId == d.seriesId
                                  ? const Color(0x88E50914)
                                  : const Color(0x14FFFFFF),
                            ),
                          ),
                          child: Text(
                            s.seasonBadge,
                            style: TextStyle(
                              fontSize: 12,
                              color: s.drama.seriesId == d.seriesId
                                  ? PlayerColors.paper
                                  : const Color(0xFFCBD5E1),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
              if (relatedWorks.isNotEmpty) ...[
                const SizedBox(height: 18),
                const Text(
                  '相关推荐',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PlayerColors.paper),
                ),
                const SizedBox(height: 8),
                for (final rel in relatedWorks.take(8))
                  InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: () => onSwitchDrama?.call(rel),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Row(
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(6),
                            child: SizedBox(
                              width: 42,
                              height: 56,
                              child: rel.cover.isNotEmpty
                                  ? Image.network(
                                      core.coverUrl(rel.cover),
                                      fit: BoxFit.cover,
                                      cacheWidth: 120,
                                      errorBuilder: (_, _, _) => const ColoredBox(color: Color(0xFF222228)),
                                    )
                                  : const ColoredBox(color: Color(0xFF222228)),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  rel.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 12.5, color: PlayerColors.paper),
                                ),
                                if (rel.total > 0)
                                  Text(
                                    '全 ${rel.total} 集',
                                    style: const TextStyle(fontSize: 11, color: Color(0xFF9CA3AF)),
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class PlayerCommentsPopover extends StatefulWidget {
  final HongguoCoreClient core;
  final String seriesId;
  final List<CommentItem> comments;
  final int commentTotal;
  final int currentIndex;
  final bool loading;
  final String error;
  final String Function(int) fmtCount;
  final VoidCallback onRefresh;
  final VoidCallback onClose;

  const PlayerCommentsPopover({
    super.key,
    required this.core,
    this.seriesId = '',
    required this.comments,
    required this.commentTotal,
    required this.currentIndex,
    required this.loading,
    required this.error,
    required this.fmtCount,
    required this.onRefresh,
    required this.onClose,
  });

  @override
  State<PlayerCommentsPopover> createState() => _PlayerCommentsPopoverState();
}

class _PlayerCommentsPopoverState extends State<PlayerCommentsPopover> {
  final ScrollController _scrollCtrl = ScrollController();
  bool _hasMoreBelow = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncEdge());
  }

  @override
  void didUpdateWidget(covariant PlayerCommentsPopover oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.comments.length != widget.comments.length) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _syncEdge());
    }
  }

  @override
  void dispose() {
    _scrollCtrl.dispose();
    super.dispose();
  }

  void _syncEdge() {
    if (!mounted || !_scrollCtrl.hasClients) return;
    final more = _scrollCtrl.position.maxScrollExtent - _scrollCtrl.position.pixels > 6.0;
    if (more != _hasMoreBelow) setState(() => _hasMoreBelow = more);
  }

  Widget _avatar(CommentItem c) {
    final ch = c.author.trim().isNotEmpty ? c.author.trim()[0] : '红';
    final fallback = Container(
      width: 28,
      height: 28,
      alignment: Alignment.center,
      decoration: const BoxDecoration(color: Color(0xFF23232A), shape: BoxShape.circle),
      child: Text(ch, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFFD4D4D8))),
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
    final countText = widget.commentTotal > 0
        ? '${widget.fmtCount(widget.commentTotal)} 条'
        : '${widget.comments.length} 条';
    return PlayerPopoverCard(
      width: 344,
      title: '评论',
      badge: countText,
      dockedRight: true,
      origin: Alignment.centerRight,
      trailing: IconButton(
        onPressed: widget.onRefresh,
        icon: const Icon(LucideIcons.refreshCw, size: 13.5, color: Color(0xFF8E8E98)),
        tooltip: '刷新评论',
        visualDensity: VisualDensity.compact,
        padding: EdgeInsets.zero,
        constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
      ),
      onClose: widget.onClose,
      expandChild: true,
      child: widget.loading
          ? const StudioCommentsSkeleton(darkOnly: true)
          : widget.error.isNotEmpty
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(widget.error, style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                      const SizedBox(height: 8),
                      OutlinedButton(
                        onPressed: widget.onRefresh,
                        child: const Text('重试', style: TextStyle(fontSize: 12)),
                      ),
                    ],
                  ),
                )
              : widget.comments.isEmpty
                  ? const Center(child: Text('本集暂无公开热评', style: TextStyle(fontSize: 12, color: Color(0xFF71717A))))
                  : NotificationListener<ScrollNotification>(
                      onNotification: (n) {
                        if (n.metrics.axis == Axis.vertical) {
                          final more = n.metrics.maxScrollExtent - n.metrics.pixels > 6.0;
                          if (more != _hasMoreBelow) setState(() => _hasMoreBelow = more);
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
                            child: ListView.separated(
                              controller: _scrollCtrl,
                              physics: const ClampingScrollPhysics(),
                              padding: const EdgeInsets.only(right: 6, bottom: 16),
                              itemCount: widget.comments.length,
                              separatorBuilder: (_, _) => const Divider(color: Color(0x0EFFFFFF), height: 20),
                              itemBuilder: (_, i) {
                                final c = widget.comments[i];
                                return Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    _avatar(c),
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
                                                    fontSize: 12,
                                                    fontWeight: FontWeight.w600,
                                                    color: Color(0xFFB4B4BC),
                                                  ),
                                                ),
                                              ),
                                              if (c.likes > 0) ...[
                                                const Icon(LucideIcons.thumbsUp, size: 11, color: Color(0xFF71717A)),
                                                const SizedBox(width: 4),
                                                Text(
                                                  widget.fmtCount(c.likes),
                                                  style: const TextStyle(
                                                    fontSize: 11,
                                                    color: Color(0xFF71717A),
                                                    fontFeatures: [FontFeature.tabularFigures()],
                                                  ),
                                                ),
                                              ],
                                            ],
                                          ),
                                          const SizedBox(height: 4),
                                          CommentRichText(
                                            text: c.content,
                                            style: const TextStyle(fontSize: 13, height: 1.55, color: PlayerColors.paper),
                                          ),
                                          CommentReplyThread(
                                            core: widget.core,
                                            seriesId: widget.seriesId,
                                            comment: c,
                                            darkSurface: true,
                                            fmtCount: widget.fmtCount,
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
    );
  }
}

/// 隐藏原生粗滚动条 + 底部柔和羽化渐隐（用于简介等右侧抽屉）
class _GlassScrollViewport extends StatefulWidget {
  final Widget child;
  const _GlassScrollViewport({required this.child});

  @override
  State<_GlassScrollViewport> createState() => _GlassScrollViewportState();
}

class _GlassScrollViewportState extends State<_GlassScrollViewport> {
  bool _hasMoreBelow = false;

  @override
  Widget build(BuildContext context) {
    return NotificationListener<ScrollNotification>(
      onNotification: (n) {
        if (n.metrics.axis == Axis.vertical) {
          final more = n.metrics.maxScrollExtent - n.metrics.pixels > 6.0;
          if (more != _hasMoreBelow) setState(() => _hasMoreBelow = more);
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
          child: widget.child,
        ),
      ),
    );
  }
}
