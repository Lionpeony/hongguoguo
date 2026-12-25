import 'package:flutter/material.dart';
import 'package:window_manager/legacy.dart';

/// 全局唯一同源右上角窗口控制按钮（对齐原版 11×11 / 1.15px 极细线重）
class StudioWindowControls extends StatefulWidget {
  const StudioWindowControls({super.key});

  @override
  State<StudioWindowControls> createState() => _StudioWindowControlsState();
}

class _StudioWindowControlsState extends State<StudioWindowControls> {
  bool _pinned = false;

  Future<void> _togglePin() async {
    final next = !_pinned;
    await windowManager.setAlwaysOnTop(next);
    if (mounted) setState(() => _pinned = next);
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        _WinIconBtn(
          tooltip: _pinned ? '取消置顶' : '窗口置顶',
          onTap: _togglePin,
          child: Icon(
            _pinned ? Icons.push_pin_rounded : Icons.push_pin_outlined,
            size: 14,
            color: _pinned ? const Color(0xFFF5F5F7) : const Color(0xFF9CA3AF),
          ),
        ),
        const SizedBox(width: 4),
        Container(width: 1, height: 14, color: const Color(0x18FFFFFF)),
        const SizedBox(width: 2),
        _WinIconBtn(
          tooltip: '最小化',
          onTap: () => windowManager.minimize(),
          child: CustomPaint(size: const Size(11, 11), painter: _MinPainter()),
        ),
        _WinIconBtn(
          tooltip: '最大化 / 还原',
          onTap: () async {
            if (await windowManager.isMaximized()) {
              await windowManager.unmaximize();
            } else {
              await windowManager.maximize();
            }
          },
          child: CustomPaint(size: const Size(11, 11), painter: _MaxPainter()),
        ),
        _WinIconBtn(
          tooltip: '关闭',
          isClose: true,
          onTap: () => windowManager.close(),
          child: CustomPaint(size: const Size(11, 11), painter: _ClosePainter()),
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

  const _WinIconBtn({
    required this.tooltip,
    required this.onTap,
    required this.child,
    this.isClose = false,
  });

  @override
  State<_WinIconBtn> createState() => _WinIconBtnState();
}

class _WinIconBtnState extends State<_WinIconBtn> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final bg = _hover
        ? (widget.isClose ? const Color(0xFFC41E27) : const Color(0x16FFFFFF))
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
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = const Color(0xCCFFFFFF)
      ..strokeWidth = 1.15
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(Offset(1, size.height / 2), Offset(size.width - 1, size.height / 2), p);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _MaxPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = const Color(0xCCFFFFFF)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.15;
    canvas.drawRRect(
      RRect.fromRectAndRadius(const Rect.fromLTWH(1.5, 1.5, 8, 8), const Radius.circular(1.5)),
      p,
    );
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _ClosePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = const Color(0xCCFFFFFF)
      ..strokeWidth = 1.15
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(1.5, 1.5), Offset(size.width - 1.5, size.height - 1.5), p);
    canvas.drawLine(Offset(size.width - 1.5, 1.5), Offset(1.5, size.height - 1.5), p);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// 复刻原版 DiscoverTopBar（56px 无边框可拖拽顶栏 + 居中 Ctrl+K 搜索）
class StudioTopBar extends StatelessWidget {
  final String title;
  final String subtitle;
  final VoidCallback onOpenSearch;

  const StudioTopBar({
    super.key,
    required this.title,
    required this.subtitle,
    required this.onOpenSearch,
  });

  @override
  Widget build(BuildContext context) {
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
        decoration: const BoxDecoration(
          color: Color(0xF00B0B0D),
          border: Border(bottom: BorderSide(color: Color(0x10FFFFFF))),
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
                    title,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFFF5F5F7),
                      height: 1.2,
                    ),
                  ),
                  Text(
                    subtitle,
                    style: const TextStyle(
                      fontSize: 11,
                      color: Color(0xFF71717A),
                      height: 1.2,
                    ),
                  ),
                ],
              ),
            ),
            const Spacer(),
            // 居中搜索胶囊
            GestureDetector(
              onTap: onOpenSearch,
              child: Container(
                width: 440,
                height: 36,
                padding: const EdgeInsets.symmetric(horizontal: 14),
                decoration: BoxDecoration(
                  color: const Color(0x0AFFFFFF),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: const Color(0x17FFFFFF)),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.search_rounded, size: 17, color: Color(0xFF71717A)),
                    const SizedBox(width: 10),
                    const Expanded(
                      child: Text(
                        '搜索短剧、导演、演员或题材...',
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 13, color: Color(0xFF71717A)),
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                      decoration: BoxDecoration(
                        color: const Color(0x12FFFFFF),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: const Color(0x10FFFFFF)),
                      ),
                      child: const Text(
                        'Ctrl+K',
                        style: TextStyle(fontSize: 11, color: Color(0xFF9CA3AF)),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const Spacer(),
            const SizedBox(width: 12),
            const StudioWindowControls(),
          ],
        ),
      ),
    );
  }
}
