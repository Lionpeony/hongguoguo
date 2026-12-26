import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';

/// 全局唯一同源右上角窗口控制按钮（对齐原版 11×11 / 1.15px 极细线重）
class StudioWindowControls extends StatefulWidget {
  final VoidCallback? onToggleTheme;
  final bool forceDark;
  const StudioWindowControls({super.key, this.onToggleTheme, this.forceDark = false});

  @override
  State<StudioWindowControls> createState() => _StudioWindowControlsState();
}

class _StudioWindowControlsState extends State<StudioWindowControls>
    with WindowListener {
  bool _pinned = false;
  bool _maximized = false;

  @override
  void initState() {
    super.initState();
    windowManager.addListener(this);
    _syncMaximized();
  }

  @override
  void dispose() {
    windowManager.removeListener(this);
    super.dispose();
  }

  Future<void> _syncMaximized() async {
    try {
      final m = await windowManager.isMaximized();
      if (mounted && _maximized != m) setState(() => _maximized = m);
    } catch (_) {}
  }

  @override
  void onWindowMaximize() {
    if (mounted && !_maximized) setState(() => _maximized = true);
  }

  @override
  void onWindowUnmaximize() {
    if (mounted && _maximized) setState(() => _maximized = false);
  }

  Future<void> _togglePin() async {
    final next = !_pinned;
    await windowManager.setAlwaysOnTop(next);
    if (mounted) setState(() => _pinned = next);
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.forceDark ? AppPalette.dark : context.appPalette;
    final lineColor = p.textPrimary.withValues(alpha: 0.78);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (widget.onToggleTheme != null)
          _WinIconBtn(
            tooltip: p.isDark ? '切换浅色日间模式' : '切换深色石墨灰模式',
            forceDark: widget.forceDark,
            onTap: widget.onToggleTheme!,
            child: Icon(
              p.isDark ? LucideIcons.sun : LucideIcons.moon,
              size: 15,
              color: p.textSecondary,
            ),
          ),
        _WinIconBtn(
          tooltip: _pinned ? '取消置顶' : '窗口置顶',
          forceDark: widget.forceDark,
          onTap: _togglePin,
          child: Icon(
            _pinned ? LucideIcons.pinOff : LucideIcons.pin,
            size: 15,
            color: _pinned ? p.accent : p.textSecondary,
          ),
        ),
        const SizedBox(width: 4),
        Container(width: 1, height: 14, color: p.border),
        const SizedBox(width: 2),
        _WinIconBtn(
          tooltip: '最小化',
          forceDark: widget.forceDark,
          onTap: () => windowManager.minimize(),
          child: CustomPaint(size: const Size(11, 11), painter: _MinPainter(lineColor)),
        ),
        _WinIconBtn(
          tooltip: _maximized ? '向下还原' : '最大化',
          forceDark: widget.forceDark,
          onTap: () async {
            if (await windowManager.isMaximized()) {
              await windowManager.unmaximize();
              if (mounted) setState(() => _maximized = false);
            } else {
              await windowManager.maximize();
              if (mounted) setState(() => _maximized = true);
            }
          },
          child: CustomPaint(
            size: const Size(11, 11),
            painter: _maximized ? _RestorePainter(lineColor) : _MaxPainter(lineColor),
          ),
        ),
        _WinIconBtn(
          tooltip: '关闭',
          isClose: true,
          forceDark: widget.forceDark,
          onTap: () => windowManager.close(),
          child: CustomPaint(size: const Size(11, 11), painter: _ClosePainter(lineColor)),
        ),
      ],
    );
  }
}

class _WinIconBtn extends StatefulWidget {
  final String tooltip;
  final VoidCallback onTap;
  final Widget child;
  final bool isClose;
  final bool forceDark;

  const _WinIconBtn({
    required this.tooltip,
    required this.onTap,
    required this.child,
    this.isClose = false,
    this.forceDark = false,
  });

  @override
  State<_WinIconBtn> createState() => _WinIconBtnState();
}

class _WinIconBtnState extends State<_WinIconBtn> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final isDark = widget.forceDark || context.appPalette.isDark;
    final bg = _hover
        ? (widget.isClose
            ? const Color(0xFFC41E27)
            : (isDark ? const Color(0x16FFFFFF) : const Color(0x12000000)))
        : Colors.transparent;
    return Tooltip(
      message: widget.tooltip,
      waitDuration: const Duration(milliseconds: 500),
      child: MouseRegion(
        onEnter: (_) => setState(() => _hover = true),
        onExit: (_) => setState(() => _hover = false),
        child: GestureDetector(
          onTap: widget.onTap,
          child: Container(
            width: 34,
            height: 30,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(6),
            ),
            alignment: Alignment.center,
            child: widget.child,
          ),
        ),
      ),
    );
  }
}

class _MinPainter extends CustomPainter {
  final Color color;
  _MinPainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.15
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(Offset(1, size.height / 2), Offset(size.width - 1, size.height / 2), p);
  }

  @override
  bool shouldRepaint(covariant _MinPainter oldDelegate) => oldDelegate.color != color;
}

class _MaxPainter extends CustomPainter {
  final Color color;
  _MaxPainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.15;
    canvas.drawRRect(
      RRect.fromRectAndRadius(const Rect.fromLTWH(1.5, 1.5, 8, 8), const Radius.circular(1.5)),
      p,
    );
  }

  @override
  bool shouldRepaint(covariant _MaxPainter oldDelegate) => oldDelegate.color != color;
}

class _RestorePainter extends CustomPainter {
  final Color color;
  _RestorePainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.15
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    // 前景左下小方框
    canvas.drawRRect(
      RRect.fromRectAndRadius(const Rect.fromLTWH(1.2, 3.2, 6.8, 6.8), const Radius.circular(1.2)),
      p,
    );
    // 背景右上偏移边框（仅绘制露出的上边与右边）
    final back = Path()
      ..moveTo(3.2, 3.2)
      ..lineTo(3.2, 1.4)
      ..lineTo(9.8, 1.4)
      ..lineTo(9.8, 8.0)
      ..lineTo(8.0, 8.0);
    canvas.drawPath(back, p);
  }

  @override
  bool shouldRepaint(covariant _RestorePainter oldDelegate) => oldDelegate.color != color;
}

class _ClosePainter extends CustomPainter {
  final Color color;
  _ClosePainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.15
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(1.5, 1.5), Offset(size.width - 1.5, size.height - 1.5), p);
    canvas.drawLine(Offset(size.width - 1.5, 1.5), Offset(1.5, size.height - 1.5), p);
  }

  @override
  bool shouldRepaint(covariant _ClosePainter oldDelegate) => oldDelegate.color != color;
}

/// 复刻原版 DiscoverTopBar（56px 无边框可拖拽顶栏 + 原地搜索下拉浮层面板）
/// - 点击搜索框或聚焦后不跳页，正下方浮出：搜索历史 / 猜你想搜 / 真实热榜前 8 条；
/// - 输入回车或点击任意词条后，才收起浮层并跳转搜索结果页。
class StudioTopBar extends StatefulWidget {
  final String title;
  final String subtitle;
  final VoidCallback onOpenSearch;
  final HongguoCoreClient? core;
  final ValueChanged<String>? onSearchSubmit;
  final VoidCallback? onToggleTheme;

  const StudioTopBar({
    super.key,
    required this.title,
    required this.subtitle,
    required this.onOpenSearch,
    this.core,
    this.onSearchSubmit,
    this.onToggleTheme,
  });

  @override
  State<StudioTopBar> createState() => _StudioTopBarState();
}

class _StudioTopBarState extends State<StudioTopBar> {
  static final List<String> _history = [];
  static List<DramaItem> _cachedHot = [];
  static bool _fetchingHot = false;

  final LayerLink _layerLink = LayerLink();
  final TextEditingController _ctrl = TextEditingController();
  final FocusNode _focusNode = FocusNode();
  OverlayEntry? _overlay;

  @override
  void initState() {
    super.initState();
    _focusNode.addListener(_onFocusChange);
  }

  @override
  void dispose() {
    _removeOverlay();
    _focusNode.removeListener(_onFocusChange);
    _focusNode.dispose();
    _ctrl.dispose();
    super.dispose();
  }

  void _onFocusChange() {
    if (_focusNode.hasFocus) {
      _showOverlay();
      _ensureHotData();
    } else {
      Future.delayed(const Duration(milliseconds: 120), () {
        if (mounted && !_focusNode.hasFocus) _removeOverlay();
      });
    }
    if (mounted) setState(() {});
  }

  Future<void> _ensureHotData() async {
    final core = widget.core;
    if (core == null || _cachedHot.isNotEmpty || _fetchingHot) return;
    _fetchingHot = true;
    try {
      final res = await core.fetchRank(content: 'all', page: 1);
      if (res.items.isNotEmpty) {
        _cachedHot = res.items.take(8).toList();
        _overlay?.markNeedsBuild();
      }
    } catch (_) {
    } finally {
      _fetchingHot = false;
    }
  }

  void _showOverlay() {
    if (_overlay != null) {
      _overlay!.markNeedsBuild();
      return;
    }
    final state = Overlay.of(context, rootOverlay: true);
    _overlay = OverlayEntry(
      builder: (_) => ListenableBuilder(
        listenable: AppThemeController.instance,
        builder: (_, _) {
          final p = AppThemeController.instance.palette;
          return Stack(
        children: [
          // 点击外部任意区域收起浮层
          Positioned.fill(
            child: GestureDetector(
              behavior: HitTestBehavior.translucent,
              onTap: _dismiss,
            ),
          ),
          CompositedTransformFollower(
            link: _layerLink,
            showWhenUnlinked: false,
            offset: const Offset(0, 44),
            child: Material(
              color: Colors.transparent,
              child: Container(
                width: 440,
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
                decoration: BoxDecoration(
                  color: p.surface.withValues(alpha: 0.98),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: p.borderStrong),
                  boxShadow: [
                    BoxShadow(
                      color: p.isDark ? const Color(0x99000000) : const Color(0x22000000),
                      blurRadius: 28,
                      offset: const Offset(0, 12),
                    ),
                  ],
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // 1. 搜索历史
                    if (_history.isNotEmpty) ...[
                      Row(
                        children: [
                          Text(
                            '搜索历史',
                            style: TextStyle(fontSize: 11.5, color: p.textSecondary),
                          ),
                          const Spacer(),
                          GestureDetector(
                            onTap: () {
                              _history.clear();
                              _overlay?.markNeedsBuild();
                            },
                            child: Text(
                              '清空',
                              style: TextStyle(fontSize: 11.5, color: p.textMuted),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          for (final h in _history.take(8))
                            Container(
                              padding: const EdgeInsets.fromLTRB(10, 4, 6, 4),
                              decoration: BoxDecoration(
                                color: p.surfaceElevated,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(color: p.border),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  GestureDetector(
                                    onTap: () => _submitKeyword(h),
                                    child: Text(
                                      h,
                                      style: TextStyle(fontSize: 12, color: p.textPrimary),
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                  GestureDetector(
                                    onTap: () {
                                      _history.remove(h);
                                      _overlay?.markNeedsBuild();
                                    },
                                    child: Icon(
                                      Icons.close_rounded,
                                      size: 13,
                                      color: p.textMuted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 14),
                    ],
                    // 2. 猜你想搜（取自真实热榜剧名）
                    if (_cachedHot.isNotEmpty) ...[
                      Text(
                        '猜你想搜',
                        style: TextStyle(fontSize: 11.5, color: p.textSecondary),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          for (final d in _cachedHot.take(4))
                            InkWell(
                              borderRadius: BorderRadius.circular(999),
                              onTap: () => _submitKeyword(d.title),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                decoration: BoxDecoration(
                                  color: p.surfaceElevated,
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: p.border),
                                ),
                                child: Text(
                                  d.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(fontSize: 11.5, color: p.textPrimary),
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 14),
                    ],
                    // 3. 热榜（真实 /api/rank 前 8）
                    Text(
                      '热门榜单',
                      style: TextStyle(fontSize: 11.5, color: p.textSecondary),
                    ),
                    const SizedBox(height: 6),
                    if (_cachedHot.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        child: Center(
                          child: Text(
                            '正在加载热门榜单…',
                            style: TextStyle(fontSize: 12, color: p.textMuted),
                          ),
                        ),
                      )
                    else
                      for (int i = 0; i < _cachedHot.length; i++)
                        InkWell(
                          borderRadius: BorderRadius.circular(8),
                          onTap: () => _submitKeyword(_cachedHot[i].title),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
                            child: Row(
                              children: [
                                SizedBox(
                                  width: 20,
                                  child: Text(
                                    '${i + 1}',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w700,
                                      color: i == 0
                                          ? const Color(0xFFEF4444)
                                          : (i == 1
                                              ? const Color(0xFFF97316)
                                              : (i == 2
                                                  ? const Color(0xFFEAB308)
                                                  : const Color(0xFF71717A))),
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ),
                                Expanded(
                                  child: Text(
                                    _cachedHot[i].title,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      color: p.textPrimary,
                                    ),
                                  ),
                                ),
                                if (_cachedHot[i].heat.isNotEmpty) ...[
                                  const SizedBox(width: 10),
                                  Text(
                                    _cachedHot[i].heat,
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: p.textMuted,
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ),
                  ],
                ),
              ),
            ),
          ),
        ],
      );
      },
      ),
    );
    state.insert(_overlay!);
  }

  void _removeOverlay() {
    _overlay?.remove();
    _overlay = null;
  }

  void _dismiss() {
    _focusNode.unfocus();
    _removeOverlay();
  }

  void _submitKeyword(String raw) {
    final kw = raw.trim();
    if (kw.isEmpty) return;
    _history.remove(kw);
    _history.insert(0, kw);
    if (_history.length > 12) _history.removeRange(12, _history.length);
    _ctrl.text = kw;
    _dismiss();
    if (widget.onSearchSubmit != null) {
      widget.onSearchSubmit!(kw);
    } else {
      widget.onOpenSearch();
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return GestureDetector(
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
        height: 56,
        padding: const EdgeInsets.only(left: 24, right: 12),
        decoration: BoxDecoration(
          color: p.chrome,
          border: Border(bottom: BorderSide(color: p.border)),
        ),
        child: Row(
          children: [
            SizedBox(
              width: 140,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    widget.title,
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: p.textPrimary,
                      height: 1.2,
                    ),
                  ),
                  Text(
                    widget.subtitle,
                    style: TextStyle(
                      fontSize: 11,
                      color: p.textMuted,
                      height: 1.2,
                    ),
                  ),
                ],
              ),
            ),
            const Spacer(),
            // 居中原地输入搜索胶囊 + 下拉浮层锚点
            CompositedTransformTarget(
              link: _layerLink,
              child: Focus(
                onKeyEvent: (_, event) {
                  if (event is KeyDownEvent &&
                      event.logicalKey == LogicalKeyboardKey.escape) {
                    _dismiss();
                    return KeyEventResult.handled;
                  }
                  return KeyEventResult.ignored;
                },
                child: Container(
                  width: 440,
                  height: 36,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  decoration: BoxDecoration(
                    color: p.surfaceElevated.withValues(alpha: 0.72),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(
                      color: _focusNode.hasFocus
                          ? p.accent.withValues(alpha: 0.65)
                          : p.border,
                    ),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.search_rounded, size: 17, color: p.textMuted),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _ctrl,
                          focusNode: _focusNode,
                          textInputAction: TextInputAction.search,
                          onSubmitted: _submitKeyword,
                          style: TextStyle(fontSize: 13, height: 1.35, color: p.textPrimary),
                          cursorColor: p.accent,
                          decoration: InputDecoration(
                            isDense: true,
                            contentPadding: const EdgeInsets.symmetric(vertical: 9),
                            hintText: '搜索短剧、导演、演员或题材...',
                            hintStyle: TextStyle(fontSize: 13, color: p.textMuted),
                            border: InputBorder.none,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      GestureDetector(
                        onTap: () {
                          if (_ctrl.text.trim().isNotEmpty) {
                            _submitKeyword(_ctrl.text);
                          } else {
                            _focusNode.requestFocus();
                            _showOverlay();
                            _ensureHotData();
                          }
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: p.surface,
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(color: p.border),
                          ),
                          child: Text(
                            'Ctrl+K',
                            style: TextStyle(fontSize: 11, color: p.textSecondary),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const Spacer(),
            const SizedBox(width: 12),
            StudioWindowControls(onToggleTheme: widget.onToggleTheme),
          ],
        ),
      ),
    );
  }
}
