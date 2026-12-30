import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:window_manager/legacy.dart';
import '../core_client.dart';
import '../theme/app_theme.dart';
import 'mini_window_controller.dart';
import '../services/stealth_mode.dart';

/// 全局共享窗口置顶状态，保证推荐流/工作站/详情页/播放页右上角置顶图标实时一致。
final ValueNotifier<bool> studioWindowPinned = ValueNotifier<bool>(false);

/// 全局共享并持久化到 prefs.json 的搜索历史管理器。
class StudioSearchHistory {
  StudioSearchHistory._();

  static final List<String> items = [];
  static bool enabled = true;
  static bool _loaded = false;

  static void hydrateFromPrefs(Map<String, dynamic> prefs) {
    _loaded = true;
    if (prefs.containsKey('searchHistoryEnabled')) {
      enabled = prefs['searchHistoryEnabled'] != false;
    }
    final raw = prefs['searchHistory'];
    if (raw is List) {
      items
        ..clear()
        ..addAll(
          raw
              .map((e) => '$e'.trim())
              .where((e) => e.isNotEmpty)
              .take(12),
        );
    }
  }

  static Future<void> ensureLoaded(HongguoCoreClient? core) async {
    if (_loaded || core == null) return;
    _loaded = true;
    try {
      final prefs = await core.fetchPrefs();
      hydrateFromPrefs(prefs);
    } catch (_) {
      _loaded = false;
    }
  }

  static void setEnabled(bool value) {
    enabled = value;
  }

  static void record(HongguoCoreClient? core, String keyword) {
    if (!enabled) return;
    final kw = keyword.trim();
    if (kw.isEmpty) return;
    items.remove(kw);
    items.insert(0, kw);
    if (items.length > 12) items.removeRange(12, items.length);
    if (core != null) {
      unawaited(
        core
            .savePrefs({'searchHistory': List<String>.from(items)})
            .catchError((_) => <String, dynamic>{}),
      );
    }
  }

  static void remove(HongguoCoreClient? core, String keyword) {
    items.remove(keyword);
    if (core != null) {
      unawaited(
        core
            .savePrefs({'searchHistory': List<String>.from(items)})
            .catchError((_) => <String, dynamic>{}),
      );
    }
  }

  static void clear(HongguoCoreClient? core) {
    items.clear();
    if (core != null) {
      unawaited(
        core
            .savePrefs({'searchHistory': const <String>[]})
            .catchError((_) => <String, dynamic>{}),
      );
    }
  }
}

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
  bool _maximized = false;

  @override
  void initState() {
    super.initState();
    windowManager.addListener(this);
    studioWindowPinned.addListener(_onPinChanged);
    _syncWindowFlags();
  }

  @override
  void dispose() {
    windowManager.removeListener(this);
    studioWindowPinned.removeListener(_onPinChanged);
    super.dispose();
  }

  void _onPinChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _syncWindowFlags() async {
    try {
      final m = await windowManager.isMaximized();
      final pinned = await windowManager.isAlwaysOnTop();
      if (studioWindowPinned.value != pinned) {
        studioWindowPinned.value = pinned;
      }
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
    final next = !studioWindowPinned.value;
    await windowManager.setAlwaysOnTop(next);
    studioWindowPinned.value = next;
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.forceDark ? AppPalette.dark : context.appPalette;
    final lineColor = p.textPrimary.withValues(alpha: 0.78);
    final pinned = studioWindowPinned.value;
    final isMini = MiniWindowController.instance.isMini;
    if (isMini) {
      return ListenableBuilder(
        listenable: StealthModeController.instance,
        builder: (_, _) {
          final stealthOn = StealthModeController.instance.enabled;
          const iconFg = Color(0xEBFFFFFF);
          return Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
            decoration: BoxDecoration(
              color: const Color(0x66000000),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                _WinIconBtn(
                  tooltip: stealthOn ? '关闭隐身模式' : '隐身模式（移出隐藏并暂停）',
                  forceDark: true,
                  onTap: () => StealthModeController.instance.toggle(),
                  child: Icon(
                    stealthOn ? LucideIcons.eyeOff : LucideIcons.eye,
                    size: 16,
                    color: stealthOn ? const Color(0xFFFF8F94) : iconFg,
                  ),
                ),
                _WinIconBtn(
                  tooltip: '退出小窗',
                  forceDark: true,
                  onTap: () => MiniWindowController.instance.restore(),
                  child: const Icon(
                    LucideIcons.pictureInPicture2,
                    size: 15.5,
                    color: iconFg,
                  ),
                ),
                _WinIconBtn(
                  tooltip: pinned ? '取消置顶' : '窗口置顶',
                  forceDark: true,
                  onTap: _togglePin,
                  child: Icon(
                    LucideIcons.pin,
                    size: 15,
                    color: pinned ? iconFg : const Color(0x99FFFFFF),
                  ),
                ),
                _WinIconBtn(
                  tooltip: '最小化',
                  forceDark: true,
                  onTap: () => windowManager.minimize(),
                  child: CustomPaint(size: const Size(11, 11), painter: _MinPainter(iconFg)),
                ),
                _WinIconBtn(
                  tooltip: '最小化到系统托盘',
                  isClose: true,
                  forceDark: true,
                  onTap: () => windowManager.close(),
                  child: CustomPaint(size: const Size(11, 11), painter: _ClosePainter(iconFg)),
                ),
              ],
            ),
          );
        },
      );
    }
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
          tooltip: pinned ? '取消置顶' : '窗口置顶',
          forceDark: widget.forceDark,
          onTap: _togglePin,
          child: Icon(
            pinned ? LucideIcons.pinOff : LucideIcons.pin,
            size: 15,
            color: pinned ? p.accent : p.textSecondary,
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
          tooltip: '最小化到系统托盘',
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
      decoration: BoxDecoration(
        color: isDark ? const Color(0xE618181B) : const Color(0xF2FFFFFF),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(
          color: isDark ? const Color(0x1FFFFFFF) : const Color(0x18000000),
        ),
      ),
      textStyle: TextStyle(
        fontSize: 11.5,
        color: isDark ? const Color(0xFFF5F5F7) : const Color(0xFF18181B),
      ),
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
  final String searchQuery;
  final int focusSearchNonce;
  final bool autoFocusSearch;

  const StudioTopBar({
    super.key,
    required this.title,
    required this.subtitle,
    required this.onOpenSearch,
    this.core,
    this.onSearchSubmit,
    this.onToggleTheme,
    this.searchQuery = '',
    this.focusSearchNonce = 0,
    this.autoFocusSearch = false,
  });

  @override
  State<StudioTopBar> createState() => _StudioTopBarState();
}

class _StudioTopBarState extends State<StudioTopBar> {
  static List<DramaItem> _cachedHot = [];
  static bool _fetchingHot = false;

  final LayerLink _layerLink = LayerLink();
  final TextEditingController _ctrl = TextEditingController();
  final FocusNode _focusNode = FocusNode();
  OverlayEntry? _overlay;

  @override
  void initState() {
    super.initState();
    if (widget.searchQuery.isNotEmpty) {
      _ctrl.text = widget.searchQuery;
    }
    _ctrl.addListener(_onTextChanged);
    _focusNode.addListener(_onFocusChange);
    unawaited(StudioSearchHistory.ensureLoaded(widget.core).then((_) {
      _overlay?.markNeedsBuild();
    }));
    if (widget.autoFocusSearch) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _focusNode.requestFocus();
      });
    }
  }

  @override
  void didUpdateWidget(covariant StudioTopBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.searchQuery != oldWidget.searchQuery && widget.searchQuery != _ctrl.text) {
      _ctrl.text = widget.searchQuery;
      _ctrl.selection = TextSelection.collapsed(offset: _ctrl.text.length);
    }
    if (widget.focusSearchNonce != oldWidget.focusSearchNonce) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _focusNode.requestFocus();
      });
    }
  }

  @override
  void dispose() {
    _removeOverlay();
    _ctrl.removeListener(_onTextChanged);
    _focusNode.removeListener(_onFocusChange);
    _focusNode.dispose();
    _ctrl.dispose();
    super.dispose();
  }

  void _onTextChanged() {
    if (mounted) setState(() {});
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
      builder: (overlayCtx) => ListenableBuilder(
        listenable: AppThemeController.instance,
        builder: (_, _) {
          final p = AppThemeController.instance.palette;
          final screen = MediaQuery.sizeOf(overlayCtx);
          final maxPanelW = math.min(440.0, (screen.width - 32.0).clamp(260.0, 440.0));
          // 顶部搜索条下方留 8px，底部距视窗边缘留 16px，超出则内部滚动
          final maxPanelH = (screen.height - 56.0 - 24.0).clamp(180.0, 480.0);
          return Stack(
        children: [
          // 点击或光标在浮层外滚动页面时，立即收起搜索浮层
          Positioned.fill(
            child: Listener(
              behavior: HitTestBehavior.translucent,
              onPointerSignal: (s) {
                if (s is PointerScrollEvent) _dismiss();
              },
              child: GestureDetector(
                behavior: HitTestBehavior.translucent,
                onTap: _dismiss,
              ),
            ),
          ),
          CompositedTransformFollower(
            link: _layerLink,
            showWhenUnlinked: false,
            offset: const Offset(0, 44),
            child: Listener(
              behavior: HitTestBehavior.opaque,
              onPointerSignal: (_) {},
              child: Material(
                color: Colors.transparent,
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: maxPanelW, maxHeight: maxPanelH),
                  child: Container(
                    width: maxPanelW,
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
                    child: SingleChildScrollView(
                      physics: const ClampingScrollPhysics(),
                      child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // 1. 搜索历史（持久化到 prefs.json）
                    if (StudioSearchHistory.items.isNotEmpty) ...[
                      Row(
                        children: [
                          Text(
                            '搜索历史',
                            style: TextStyle(fontSize: 11.5, color: p.textSecondary),
                          ),
                          const Spacer(),
                          GestureDetector(
                            onTap: () {
                              StudioSearchHistory.clear(widget.core);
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
                          for (final h in StudioSearchHistory.items.take(8))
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
                                      StudioSearchHistory.remove(widget.core, h);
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
    StudioSearchHistory.record(widget.core, kw);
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
                      if (_ctrl.text.isNotEmpty) ...[
                        const SizedBox(width: 4),
                        MouseRegion(
                          cursor: SystemMouseCursors.click,
                          child: GestureDetector(
                            onTap: () {
                              _ctrl.clear();
                              _focusNode.requestFocus();
                              _showOverlay();
                              _ensureHotData();
                            },
                            child: Padding(
                              padding: const EdgeInsets.all(2),
                              child: Icon(Icons.close_rounded, size: 15, color: p.textMuted),
                            ),
                          ),
                        ),
                      ],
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
                            _ctrl.text.trim().isNotEmpty ? '搜索' : 'Ctrl+K',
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
