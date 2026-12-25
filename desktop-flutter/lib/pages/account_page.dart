import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';

class AccountPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final VoidCallback onOpenSettings;

  const AccountPage({
    super.key,
    required this.core,
    required this.store,
    required this.onOpenSettings,
  });

  @override
  State<AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<AccountPage> {
  String _defaultQuality = '自动';
  bool _preloadNext = true;

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onChanged);
  }

  @override
  void dispose() {
    widget.store.removeListener(_onChanged);
    super.dispose();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final historyCount = widget.store.history.length;
    final followCount = widget.store.following.length;
    final totalLocal = historyCount + followCount;
    final ratio = totalLocal > 0 ? (historyCount / totalLocal).clamp(0.0, 1.0) : 0.0;

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(28, 22, 28, 36),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1080),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // 顶部账号状态横幅卡
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
                decoration: BoxDecoration(
                  color: const Color(0xFF141418),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0x14FFFFFF)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 48,
                      height: 48,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: const Color(0x1FC41E27),
                        border: Border.all(color: const Color(0x40C41E27)),
                      ),
                      alignment: Alignment.center,
                      child: const Text(
                        '本',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFFE57379),
                        ),
                      ),
                    ),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Text(
                                '本机工作站',
                                style: TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFFF5F5F7),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                                decoration: BoxDecoration(
                                  color: const Color(0x182F9E66),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(color: const Color(0x406EE7A8)),
                                ),
                                child: const Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(Icons.circle, size: 6, color: Color(0xFF6EE7A8)),
                                    SizedBox(width: 5),
                                    Text(
                                      'hongguo-core 已连接',
                                      style: TextStyle(fontSize: 11, color: Color(0xFF6EE7A8), fontWeight: FontWeight.w500),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 5),
                          const Text(
                            'Windows 原生 Flutter + libmpv 硬解模式 · 观看记录与追剧保存在本机',
                            style: TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                          ),
                        ],
                      ),
                    ),
                    OutlinedButton.icon(
                      onPressed: widget.onOpenSettings,
                      icon: const Icon(Icons.settings_outlined, size: 15),
                      label: const Text('前往设置', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: const Color(0xFFF5F5F7),
                        side: const BorderSide(color: Color(0x22FFFFFF)),
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
                        shape: const StadiumBorder(),
                      ),
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 16),

              // 中部双栏：本机环境 & 观影概览
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    flex: 11,
                    child: Container(
                      padding: const EdgeInsets.all(20),
                      decoration: BoxDecoration(
                        color: const Color(0xFF141418),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: const Color(0x14FFFFFF)),
                      ),
                      child: const Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Text(
                                '运行环境与引擎',
                                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                              ),
                              Spacer(),
                              Text(
                                '无 WebView2 开销',
                                style: TextStyle(fontSize: 11, color: Color(0xFF71717A)),
                              ),
                            ],
                          ),
                          SizedBox(height: 14),
                          _InfoRow(
                            icon: Icons.desktop_windows_rounded,
                            title: '本机桌面端 · 红果短剧 Flutter',
                            subtitle: 'Windows x64 · 原生窗口渲染 · 120Hz 滚动与翻卡',
                            badge: '当前运行',
                            badgeColor: Color(0xFF6EE7A8),
                          ),
                          SizedBox(height: 10),
                          _InfoRow(
                            icon: Icons.memory_rounded,
                            title: 'libmpv 硬件解码引擎',
                            subtitle: 'AES-CTR 流式解密直通 · 双槽预热切集',
                            badge: '已就绪',
                            badgeColor: Color(0xFFD4A056),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    flex: 9,
                    child: Container(
                      padding: const EdgeInsets.all(20),
                      decoration: BoxDecoration(
                        color: const Color(0xFF141418),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: const Color(0x14FFFFFF)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Text(
                                '本机观影概览',
                                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                              ),
                              const Spacer(),
                              Text(
                                '记录占比 ${(ratio * 100).round()}%',
                                style: const TextStyle(fontSize: 11, color: Color(0xFF71717A)),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.baseline,
                            textBaseline: TextBaseline.alphabetic,
                            children: [
                              Text(
                                '$totalLocal',
                                style: const TextStyle(
                                  fontSize: 34,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFFF5F5F7),
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                              const SizedBox(width: 6),
                              const Text('部', style: TextStyle(fontSize: 13, color: Color(0xFFA1A1AA))),
                            ],
                          ),
                          const SizedBox(height: 10),
                          ClipRRect(
                            borderRadius: BorderRadius.circular(999),
                            child: LinearProgressIndicator(
                              value: ratio,
                              minHeight: 4,
                              backgroundColor: const Color(0x14FFFFFF),
                              color: const Color(0xFFC41E27),
                            ),
                          ),
                          const SizedBox(height: 16),
                          Row(
                            children: [
                              _StatMini(value: '$historyCount 部', label: '本机观看记录'),
                              _StatMini(value: '$followCount 部', label: '我的追剧清单'),
                              const _StatMini(value: '1 台', label: '在线桌面端'),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),

              const SizedBox(height: 16),

              // 底部偏好卡片
              Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  color: const Color(0xFF141418),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0x14FFFFFF)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Text(
                          '画质与播放偏好',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                        ),
                        const Spacer(),
                        GestureDetector(
                          onTap: widget.onOpenSettings,
                          child: const Text(
                            '更多选项见「设置」',
                            style: TextStyle(fontSize: 11, color: Color(0xFFA1A1AA)),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        const Text('默认分辨率', style: TextStyle(fontSize: 13, color: Color(0xFFD4D4D8))),
                        const Spacer(),
                        for (final q in const ['自动', '1080P', '720P', '540P'])
                          Padding(
                            padding: const EdgeInsets.only(left: 6),
                            child: Material(
                              color: _defaultQuality == q ? const Color(0x1FFFFFFF) : Colors.transparent,
                              shape: StadiumBorder(
                                side: BorderSide(
                                  color: _defaultQuality == q ? const Color(0x38FFFFFF) : const Color(0x14FFFFFF),
                                ),
                              ),
                              child: InkWell(
                                customBorder: const StadiumBorder(),
                                onTap: () => setState(() => _defaultQuality = q),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                                  child: Text(
                                    q,
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: _defaultQuality == q ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                                      fontWeight: _defaultQuality == q ? FontWeight.w600 : FontWeight.w400,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    const Divider(color: Color(0x10FFFFFF), height: 1),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('预热下一条 · 连播更顺滑', style: TextStyle(fontSize: 13, color: Color(0xFFD4D4D8))),
                            SizedBox(height: 2),
                            Text('推荐流默认启用双槽 libmpv 预加载', style: TextStyle(fontSize: 11, color: Color(0xFF71717A))),
                          ],
                        ),
                        const Spacer(),
                        Switch(
                          value: _preloadNext,
                          activeThumbColor: Colors.white,
                          activeTrackColor: const Color(0xFFC41E27),
                          onChanged: (v) => setState(() => _preloadNext = v),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final String badge;
  final Color badgeColor;

  const _InfoRow({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.badge,
    required this.badgeColor,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF1A1A20),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0x10FFFFFF)),
      ),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: const Color(0x14FFFFFF),
              borderRadius: BorderRadius.circular(9),
            ),
            child: Icon(icon, size: 17, color: const Color(0xFFE4E4E7)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7))),
                const SizedBox(height: 2),
                Text(subtitle, style: const TextStyle(fontSize: 11, color: Color(0xFF8E8E93))),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: badgeColor.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: badgeColor.withValues(alpha: 0.36)),
            ),
            child: Text(badge, style: TextStyle(fontSize: 11, color: badgeColor, fontWeight: FontWeight.w500)),
          ),
        ],
      ),
    );
  }
}

class _StatMini extends StatelessWidget {
  final String value;
  final String label;
  const _StatMini({required this.value, required this.label});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        children: [
          Text(
            value,
            style: const TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w700,
              color: Color(0xFFF5F5F7),
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
          const SizedBox(height: 2),
          Text(label, style: const TextStyle(fontSize: 11, color: Color(0xFF71717A))),
        ],
      ),
    );
  }
}
