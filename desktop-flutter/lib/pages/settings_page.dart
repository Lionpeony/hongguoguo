import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';

class SettingsPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;

  const SettingsPage({
    super.key,
    required this.core,
    required this.store,
  });

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  int _section = 0;
  int _surfaceIdx = 2; // 0: 纯色, 1: Mica, 2: Mica Alt
  double _zoom = 100;
  String _posterSize = '标准';
  String _notice = '';

  static const _sections = [
    (Icons.palette_outlined, '外观与材质'),
    (Icons.play_circle_outline_rounded, '播放与解码'),
    (Icons.storage_outlined, '缓存与存储'),
    (Icons.monitor_heart_outlined, '系统与诊断'),
  ];

  void _showMsg(String text) {
    setState(() => _notice = text);
    Future.delayed(const Duration(milliseconds: 2200), () {
      if (mounted && _notice == text) setState(() => _notice = '');
    });
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(28, 22, 28, 32),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1080),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 左侧设置分类卡片（复刻原版悬浮圆角卡）
              Container(
                width: 220,
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: const Color(0xFF141418),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0x14FFFFFF)),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Padding(
                      padding: EdgeInsets.fromLTRB(8, 2, 8, 12),
                      child: Row(
                        children: [
                          Icon(Icons.settings_outlined, size: 16, color: Color(0xFFD4D4D8)),
                          SizedBox(width: 8),
                          Text('设置', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7))),
                        ],
                      ),
                    ),
                    for (int i = 0; i < _sections.length; i++)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Material(
                          color: _section == i ? const Color(0x1FFFFFFF) : Colors.transparent,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                            side: BorderSide(
                              color: _section == i ? const Color(0x30FFFFFF) : Colors.transparent,
                            ),
                          ),
                          child: InkWell(
                            borderRadius: BorderRadius.circular(10),
                            onTap: () => setState(() => _section = i),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              child: Row(
                                children: [
                                  Icon(
                                    _sections[i].$1,
                                    size: 16,
                                    color: _section == i ? const Color(0xFFF5F5F7) : const Color(0xFF9CA3AF),
                                  ),
                                  const SizedBox(width: 10),
                                  Text(
                                    _sections[i].$2,
                                    style: TextStyle(
                                      fontSize: 13,
                                      fontWeight: _section == i ? FontWeight.w600 : FontWeight.w400,
                                      color: _section == i ? const Color(0xFFF5F5F7) : const Color(0xFFA1A1AA),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),

              const SizedBox(width: 24),

              // 右侧设置详情面板
              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        _sections[_section].$2,
                        style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: Color(0xFFF5F5F7)),
                      ),
                      const SizedBox(height: 4),
                      const Text(
                        '偏好保存在本机，立即生效。',
                        style: TextStyle(fontSize: 12.5, color: Color(0xFFA1A1AA)),
                      ),
                      if (_notice.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                          decoration: BoxDecoration(
                            color: const Color(0x182F9E66),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: const Color(0x386EE7A8)),
                          ),
                          child: Text(_notice, style: const TextStyle(fontSize: 12, color: Color(0xFF6EE7A8))),
                        ),
                      ],
                      const SizedBox(height: 18),
                      if (_section == 0) _buildAppearance(),
                      if (_section == 1) _buildPlayback(),
                      if (_section == 2) _buildStorage(),
                      if (_section == 3) _buildDiagnostics(),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildAppearance() {
    return Column(
      children: [
        _Panel(
          title: '窗口底板风格',
          subtitle: '冷炭黑实体层，播放页始终保持纯黑沉浸。',
          child: Row(
            children: [
              for (final (idx, name, desc) in const [
                (0, '纯色', '纯黑实体底板'),
                (1, '冷灰', '层次感冷炭黑'),
                (2, '沉浸', '电影暗房默认（推荐）'),
              ])
                Expanded(
                  child: Padding(
                    padding: EdgeInsets.only(right: idx < 2 ? 12 : 0),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(12),
                      onTap: () => setState(() => _surfaceIdx = idx),
                      child: Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: _surfaceIdx == idx ? const Color(0xFF1A1A20) : const Color(0xFF0E0E11),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: _surfaceIdx == idx ? const Color(0x48FFFFFF) : const Color(0x14FFFFFF),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Container(
                              height: 36,
                              decoration: BoxDecoration(
                                color: idx == 0 ? const Color(0xFF08080A) : (idx == 1 ? const Color(0xFF16161B) : const Color(0xFF111116)),
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: const Color(0x12FFFFFF)),
                              ),
                            ),
                            const SizedBox(height: 10),
                            Text(name, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7))),
                            const SizedBox(height: 2),
                            Text(desc, style: const TextStyle(fontSize: 11, color: Color(0xFF8E8E93))),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '界面缩放与海报大小',
          subtitle: 'Flutter 原生矢量渲染，各分辨率清晰锐利。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  OutlinedButton(
                    onPressed: () => setState(() => _zoom = (_zoom - 10).clamp(80, 140)),
                    child: const Text('缩小'),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: Text('${_zoom.round()}%', style: const TextStyle(fontSize: 13, color: Color(0xFFF5F5F7))),
                  ),
                  OutlinedButton(
                    onPressed: () => setState(() => _zoom = (_zoom + 10).clamp(80, 140)),
                    child: const Text('放大'),
                  ),
                  const SizedBox(width: 8),
                  TextButton(
                    onPressed: () => setState(() => _zoom = 100),
                    child: const Text('恢复 100%', style: TextStyle(fontSize: 12, color: Color(0xFFA1A1AA))),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  const Text('海报密度：', style: TextStyle(fontSize: 13, color: Color(0xFFD4D4D8))),
                  for (final s in const ['紧凑', '标准', '大图'])
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text(s),
                        selected: _posterSize == s,
                        onSelected: (_) => setState(() => _posterSize = s),
                        selectedColor: const Color(0x24FFFFFF),
                        backgroundColor: const Color(0xFF1A1A20),
                        side: BorderSide(
                          color: _posterSize == s ? const Color(0x40FFFFFF) : const Color(0x14FFFFFF),
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildPlayback() {
    return const _Panel(
      title: '原生播放引擎（libmpv）',
      subtitle: '视频直通 GPU 纹理合成，不经过浏览器 DOM。',
      child: Column(
        children: [
          _SettingKV('硬件解码策略', 'auto-safe（优先 D3D11VA / DXVA2 硬解）'),
          Divider(color: Color(0x10FFFFFF), height: 22),
          _SettingKV('双槽预热引擎', '已启用（推荐流切集零白屏）'),
          Divider(color: Color(0x10FFFFFF), height: 22),
          _SettingKV('加密媒体解密', 'hongguo-core AES-CTR 本地流式代理'),
        ],
      ),
    );
  }

  Widget _buildStorage() {
    return _Panel(
      title: '本机记录管理',
      subtitle: '数据存储在 %LOCALAPPDATA%\\hongguo-drama\\flutter-local-store.json。',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _SettingKV('观看历史条目', '${widget.store.history.length} 部（最多保留 120 部）'),
          const Divider(color: Color(0x10FFFFFF), height: 22),
          _SettingKV('追剧收藏条目', '${widget.store.following.length} 部（最多保留 200 部）'),
          const SizedBox(height: 16),
          Row(
            children: [
              OutlinedButton.icon(
                onPressed: () {
                  for (final e in List.of(widget.store.history)) {
                    widget.store.removeHistory(e.drama.seriesId);
                  }
                  _showMsg('已清空本机观看历史');
                },
                icon: const Icon(Icons.delete_outline_rounded, size: 15),
                label: const Text('清空观看历史', style: TextStyle(fontSize: 12)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFFF87171),
                  side: const BorderSide(color: Color(0x38F87171)),
                  shape: const StadiumBorder(),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildDiagnostics() {
    return const _Panel(
      title: '系统与诊断信息',
      subtitle: '用于核对 Flutter 原生客户端与 Rust 核心桥接状态。',
      child: Column(
        children: [
          _SettingKV('前端框架', 'Flutter 3.50.4 (Desktop Windows x64)'),
          Divider(color: Color(0x10FFFFFF), height: 22),
          _SettingKV('播放器内核', 'media_kit 1.2.6 / libmpv'),
          Divider(color: Color(0x10FFFFFF), height: 22),
          _SettingKV('后端核心', 'hongguo-drama.exe --core-server (Loopback HTTP)'),
          Divider(color: Color(0x10FFFFFF), height: 22),
          _SettingKV('窗口管理', 'window_manager 0.7.2（无边框深色 DWM）'),
        ],
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  final String title;
  final String subtitle;
  final Widget child;

  const _Panel({
    required this.title,
    required this.subtitle,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: const Color(0xFF141418),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0x14FFFFFF)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7))),
          const SizedBox(height: 4),
          Text(subtitle, style: const TextStyle(fontSize: 12, color: Color(0xFF8E8E93))),
          const SizedBox(height: 16),
          child,
        ],
      ),
    );
  }
}

class _SettingKV extends StatelessWidget {
  final String k;
  final String v;
  const _SettingKV(this.k, this.v);

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Text(k, style: const TextStyle(fontSize: 13, color: Color(0xFFA1A1AA))),
        const Spacer(),
        Text(v, style: const TextStyle(fontSize: 13, color: Color(0xFFF5F5F7))),
      ],
    );
  }
}
