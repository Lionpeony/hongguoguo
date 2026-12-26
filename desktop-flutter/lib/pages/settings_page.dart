import 'dart:async';
import 'package:flutter/material.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../theme/app_theme.dart';
import 'downloads_page.dart';

class SettingsPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final ValueChanged<int>? onSurfaceChanged;

  const SettingsPage({
    super.key,
    required this.core,
    required this.store,
    this.onSurfaceChanged,
  });

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  int _section = 0;
  bool _loaded = false;
  int _surfaceIdx = 2; // 0: 纯黑, 1: 冷灰, 2: 沉浸
  double _zoom = 100;
  String _posterSize = '标准';
  String _defaultQuality = 'auto';
  bool _autoNext = true;
  int _skipIntroSec = 0;
  int _skipOutroSec = 0;
  bool _danmakuEnabled = true;
  bool _preloadNext = true;
  String _hwdecMode = 'auto-safe'; // auto-safe | no
  String _playerWheelMode = 'volume'; // volume | episode
  bool _hideFullscreenProgress = false;
  bool _searchHistoryEnabled = true;
  bool _watchUpdatesEnabled = true;
  bool _watchNotificationsEnabled = true;
  bool _proxyEnabled = false;
  String _proxyMode = 'system'; // system | direct | http | socks5
  final TextEditingController _proxyHostCtrl = TextEditingController();
  final TextEditingController _proxyPortCtrl = TextEditingController();
  String _notice = '';
  bool _isError = false;

  static const _sections = [
    (Icons.palette_outlined, '外观与材质'),
    (Icons.play_circle_outline_rounded, '播放与解码'),
    (Icons.manage_search_rounded, '搜索与追剧'),
    (Icons.lan_outlined, '网络与代理'),
    (Icons.download_outlined, '离线下载'),
    (Icons.storage_outlined, '缓存与存储'),
    (Icons.tune_rounded, '已修改'),
    (Icons.monitor_heart_outlined, '系统与诊断'),
  ];

  @override
  void initState() {
    super.initState();
    _loadPrefs();
  }

  @override
  void dispose() {
    _proxyHostCtrl.dispose();
    _proxyPortCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadPrefs() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      if (!mounted) return;
      setState(() {
        _surfaceIdx = (prefs['surfaceIdx'] as num?)?.toInt() ?? 2;
        _zoom = ((prefs['zoom'] as num?)?.toDouble() ?? 100).clamp(80, 140);
        _posterSize = '${prefs['posterSize'] ?? '标准'}';
        _defaultQuality = '${prefs['defaultQuality'] ?? 'auto'}';
        _autoNext = prefs['autoNext'] != false;
        _skipIntroSec = (prefs['skipIntroSec'] as num?)?.toInt() ?? 0;
        _skipOutroSec = (prefs['skipOutroSec'] as num?)?.toInt() ?? 0;
        _danmakuEnabled = prefs['danmakuEnabled'] != false;
        _preloadNext = prefs['preloadNext'] != false;
        _hwdecMode = '${prefs['hwdecMode'] ?? 'auto-safe'}' == 'no' ? 'no' : 'auto-safe';
        _playerWheelMode = '${prefs['playerWheelMode'] ?? 'volume'}' == 'episode' ? 'episode' : 'volume';
        _hideFullscreenProgress = prefs['hideFullscreenProgress'] == true;
        _searchHistoryEnabled = prefs['searchHistoryEnabled'] != false;
        _watchUpdatesEnabled = prefs['watchUpdatesEnabled'] != false;
        _watchNotificationsEnabled = prefs['watchNotificationsEnabled'] != false;
        _proxyEnabled = prefs['proxyEnabled'] == true;
        _proxyMode = '${prefs['proxyMode'] ?? 'system'}';
        _proxyHostCtrl.text = '${prefs['proxyHost'] ?? ''}';
        _proxyPortCtrl.text = '${prefs['proxyPort'] ?? ''}';
        _loaded = true;
      });
    } catch (_) {
      if (mounted) setState(() => _loaded = true);
    }
  }

  Future<void> _persist(Map<String, dynamic> patch, {String? msg}) async {
    try {
      await widget.core.savePrefs(patch);
      if (msg != null) _showMsg(msg);
    } catch (e) {
      _showMsg('保存失败：$e', error: true);
    }
  }

  void _showMsg(String text, {bool error = false}) {
    if (!mounted) return;
    setState(() {
      _notice = text;
      _isError = error;
    });
    Future.delayed(const Duration(milliseconds: 2200), () {
      if (mounted && _notice == text) setState(() => _notice = '');
    });
  }

  List<(String, String)> _modifiedItems() {
    final list = <(String, String)>[];
    if (_surfaceIdx != 2) list.add(('窗口底板风格', _surfaceIdx == 0 ? '纯黑' : '冷灰'));
    if (_zoom.round() != 100) list.add(('界面缩放', '${_zoom.round()}%'));
    if (_posterSize != '标准') list.add(('海报密度', _posterSize));
    if (_defaultQuality != 'auto') list.add(('默认清晰度', _defaultQuality.toUpperCase()));
    if (!_autoNext) list.add(('自动连播', '已关闭'));
    if (!_danmakuEnabled) list.add(('默认弹幕', '已关闭'));
    if (!_preloadNext) list.add(('预热下一条', '已关闭'));
    if (!_searchHistoryEnabled) list.add(('搜索历史', '已关闭'));
    if (!_watchUpdatesEnabled) list.add(('追更检测', '已关闭'));
    if (!_watchNotificationsEnabled) list.add(('上新提醒', '已关闭'));
    if (_proxyEnabled) {
      final addr = '${_proxyHostCtrl.text.trim()}:${_proxyPortCtrl.text.trim()}';
      list.add(('自定义代理', '$_proxyMode${addr != ':' ? ' ($addr)' : ''}'));
    }
    return list;
  }

  Future<void> _resetDefaults() async {
    setState(() {
      _surfaceIdx = 2;
      _zoom = 100;
      _posterSize = '标准';
      _defaultQuality = 'auto';
      _autoNext = true;
      _danmakuEnabled = true;
      _preloadNext = true;
      _searchHistoryEnabled = true;
      _watchUpdatesEnabled = true;
      _watchNotificationsEnabled = true;
      _proxyEnabled = false;
      _proxyMode = 'system';
      _proxyHostCtrl.clear();
      _proxyPortCtrl.clear();
    });
    await _persist({
      'surfaceIdx': 2,
      'zoom': 100,
      'posterSize': '标准',
      'defaultQuality': 'auto',
      'autoNext': true,
      'danmakuEnabled': true,
      'preloadNext': true,
      'searchHistoryEnabled': true,
      'watchUpdatesEnabled': true,
      'watchNotificationsEnabled': true,
      'proxyEnabled': false,
      'proxyMode': 'system',
      'proxyHost': '',
      'proxyPort': '',
    }, msg: '已恢复全部默认设置');
  }

  @override
  Widget build(BuildContext context) {
    final modified = _modifiedItems();
    return Padding(
      padding: const EdgeInsets.fromLTRB(28, 22, 28, 32),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1080),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 左侧设置分类卡片
              Builder(builder: (context) {
                final p = context.appPalette;
                return Container(
                width: 220,
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(8, 2, 8, 12),
                      child: Row(
                        children: [
                          Icon(Icons.settings_outlined, size: 16, color: p.textSecondary),
                          const SizedBox(width: 8),
                          Text('设置', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: p.textPrimary)),
                        ],
                      ),
                    ),
                    for (int i = 0; i < _sections.length; i++)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Material(
                          color: _section == i ? p.surfaceElevated : Colors.transparent,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                            side: BorderSide(
                              color: _section == i ? p.borderStrong : Colors.transparent,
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
                                    color: _section == i ? p.textPrimary : p.textSecondary,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      _sections[i].$2,
                                      style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: _section == i ? FontWeight.w600 : FontWeight.w400,
                                        color: _section == i ? p.textPrimary : p.textSecondary,
                                      ),
                                    ),
                                  ),
                                  if (i == 6 && modified.isNotEmpty)
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                      decoration: BoxDecoration(
                                        color: p.surfaceElevated,
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        '${modified.length}',
                                        style: TextStyle(fontSize: 10, color: p.textPrimary),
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
              );
              }),

              const SizedBox(width: 24),

              // 右侧设置详情面板
              Expanded(
                child: !_loaded
                    ? Center(child: CircularProgressIndicator(color: context.appPalette.textSecondary, strokeWidth: 2))
                    : SingleChildScrollView(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              _sections[_section].$2,
                              style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: context.appPalette.textPrimary),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '偏好通过 hongguo-core 持久化到本机 prefs.json，重启保留。',
                              style: TextStyle(fontSize: 12.5, color: context.appPalette.textSecondary),
                            ),
                            if (_notice.isNotEmpty) ...[
                              const SizedBox(height: 12),
                              Builder(builder: (_) {
                                final p = context.appPalette;
                                final fg = _isError
                                    ? p.accent
                                    : (p.isDark ? const Color(0xFF6EE7A8) : const Color(0xFF15803D));
                                return Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                                  decoration: BoxDecoration(
                                    color: fg.withValues(alpha: 0.12),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(color: fg.withValues(alpha: 0.28)),
                                  ),
                                  child: Text(
                                    _notice,
                                    style: TextStyle(fontSize: 12, color: fg),
                                  ),
                                );
                              }),
                            ],
                            const SizedBox(height: 18),
                            switch (_section) {
                              0 => _buildAppearance(),
                              1 => _buildPlayback(),
                              2 => _buildSearchAndFollow(),
                              3 => _buildNetwork(),
                              4 => DownloadsPage(core: widget.core),
                              5 => _buildStorage(),
                              6 => _buildModified(modified),
                              _ => _buildDiagnostics(),
                            },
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
    final p = context.appPalette;
    return Column(
      children: [
        _Panel(
          title: '窗口底板风格',
          subtitle: '深色模式下可调整实体底板层次，浅色模式为统一护眼浅灰。',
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
                      onTap: () {
                        setState(() => _surfaceIdx = idx);
                        widget.onSurfaceChanged?.call(idx);
                        unawaited(_persist({'surfaceIdx': idx}, msg: '已保存窗口底板风格'));
                      },
                      child: Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: _surfaceIdx == idx ? p.surfaceElevated : p.bg,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: _surfaceIdx == idx ? p.borderStrong : p.border,
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Container(
                              height: 36,
                              decoration: BoxDecoration(
                                color: p.isDark
                                    ? (idx == 0 ? const Color(0xFF08080A) : (idx == 1 ? const Color(0xFF16161B) : const Color(0xFF111116)))
                                    : (idx == 0 ? const Color(0xFFFFFFFF) : (idx == 1 ? const Color(0xFFEBECEF) : const Color(0xFFF5F5F7))),
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(color: p.border),
                              ),
                            ),
                            const SizedBox(height: 10),
                            Text(name, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: p.textPrimary)),
                            const SizedBox(height: 2),
                            Text(desc, style: TextStyle(fontSize: 11, color: p.textMuted)),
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
                    onPressed: () {
                      final next = (_zoom - 10).clamp(80, 140).toDouble();
                      setState(() => _zoom = next);
                      unawaited(_persist({'zoom': next.round()}, msg: '已保存界面缩放 ${next.round()}%'));
                    },
                    child: const Text('缩小'),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: Text('${_zoom.round()}%', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  ),
                  OutlinedButton(
                    onPressed: () {
                      final next = (_zoom + 10).clamp(80, 140).toDouble();
                      setState(() => _zoom = next);
                      unawaited(_persist({'zoom': next.round()}, msg: '已保存界面缩放 ${next.round()}%'));
                    },
                    child: const Text('放大'),
                  ),
                  const SizedBox(width: 8),
                  TextButton(
                    onPressed: () {
                      setState(() => _zoom = 100);
                      unawaited(_persist({'zoom': 100}, msg: '已恢复 100% 缩放'));
                    },
                    child: Text('恢复 100%', style: TextStyle(fontSize: 12, color: p.textSecondary)),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Text('海报密度：', style: TextStyle(fontSize: 13, color: p.textSecondary)),
                  for (final s in const ['紧凑', '标准', '大图'])
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text(
                          s,
                          style: TextStyle(
                            color: _posterSize == s ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _posterSize == s,
                        onSelected: (_) {
                          setState(() => _posterSize = s);
                          unawaited(_persist({'posterSize': s}, msg: '已保存海报密度：$s'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: _posterSize == s ? p.borderStrong : p.border,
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
    final p = context.appPalette;
    return Column(
      children: [
        _Panel(
          title: '播放偏好',
          subtitle: '配置默认清晰度、连播与弹幕开关，重启后保留。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Text('默认清晰度', style: TextStyle(fontSize: 13, color: p.textSecondary)),
                  const Spacer(),
                  for (final (v, label) in const [
                    ('auto', '自动'),
                    ('1080p', '1080P'),
                    ('720p', '720P'),
                    ('540p', '540P'),
                    ('360p', '360P'),
                  ])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: _defaultQuality == v ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _defaultQuality == v,
                        onSelected: (_) {
                          setState(() => _defaultQuality = v);
                          unawaited(_persist({'defaultQuality': v}, msg: '已保存默认清晰度：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: _defaultQuality == v ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              Divider(color: context.appPalette.border, height: 22),
              _SwitchRow(
                title: '自动连播下一集',
                subtitle: '当前集播放结束后自动跳转下一集',
                value: _autoNext,
                onChanged: (v) {
                  setState(() => _autoNext = v);
                  unawaited(_persist({'autoNext': v}, msg: v ? '已开启自动连播' : '已关闭自动连播'));
                },
              ),
              Divider(color: context.appPalette.border, height: 22),
              Row(
                children: [
                  Text('跳过片头', style: TextStyle(fontSize: 13, color: p.textSecondary)),
                  const Spacer(),
                  for (final sec in const [0, 5, 10, 15, 30])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(sec == 0 ? '关闭' : '${sec}s', style: TextStyle(fontSize: 11, color: _skipIntroSec == sec ? p.textPrimary : p.textSecondary)),
                        selected: _skipIntroSec == sec,
                        onSelected: (_) {
                          setState(() => _skipIntroSec = sec);
                          unawaited(_persist({'skipIntroSec': sec}, msg: sec == 0 ? '已关闭跳过片头' : '跳过片头：前 $sec 秒'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: _skipIntroSec == sec ? p.borderStrong : p.border),
                        visualDensity: VisualDensity.compact,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Text('跳过片尾', style: TextStyle(fontSize: 13, color: p.textSecondary)),
                  const Spacer(),
                  for (final sec in const [0, 5, 10, 15, 30])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(sec == 0 ? '关闭' : '${sec}s', style: TextStyle(fontSize: 11, color: _skipOutroSec == sec ? p.textPrimary : p.textSecondary)),
                        selected: _skipOutroSec == sec,
                        onSelected: (_) {
                          setState(() => _skipOutroSec = sec);
                          unawaited(_persist({'skipOutroSec': sec}, msg: sec == 0 ? '已关闭跳过片尾' : '跳过片尾：末 $sec 秒自动切集'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: _skipOutroSec == sec ? p.borderStrong : p.border),
                        visualDensity: VisualDensity.compact,
                      ),
                    ),
                ],
              ),
              Divider(color: context.appPalette.border, height: 22),
              _SwitchRow(
                title: '默认开启官方弹幕',
                subtitle: '独立播放页默认加载 120Hz 弹幕层',
                value: _danmakuEnabled,
                onChanged: (v) {
                  setState(() => _danmakuEnabled = v);
                  unawaited(_persist({'danmakuEnabled': v}, msg: v ? '已默认开启弹幕' : '已默认关闭弹幕'));
                },
              ),
              Divider(color: context.appPalette.border, height: 22),
              _SwitchRow(
                title: '预热下一条片源',
                subtitle: '推荐流启用双槽 libmpv 预加载，减少切集等待',
                value: _preloadNext,
                onChanged: (v) {
                  setState(() => _preloadNext = v);
                  unawaited(_persist({'preloadNext': v}, msg: v ? '已开启预热下一条' : '已关闭预热下一条'));
                },
              ),
              Divider(color: context.appPalette.border, height: 22),
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('播放页滚轮功能', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                        const SizedBox(height: 2),
                        Text('独立播放页内滚动鼠标滚轮时的默认动作', style: TextStyle(fontSize: 11, color: p.textMuted)),
                      ],
                    ),
                  ),
                  for (final (v, label) in const [
                    ('volume', '调节音量'),
                    ('episode', '切换上下集'),
                  ])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: _playerWheelMode == v ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _playerWheelMode == v,
                        onSelected: (_) {
                          setState(() => _playerWheelMode = v);
                          unawaited(_persist({'playerWheelMode': v}, msg: '播放页滚轮：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: _playerWheelMode == v ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              Divider(color: context.appPalette.border, height: 22),
              _SwitchRow(
                title: '全屏隐藏底部细进度条',
                subtitle: '全屏且隐藏播控栏时，不保留底缘 2px 进度细线',
                value: _hideFullscreenProgress,
                onChanged: (v) {
                  setState(() => _hideFullscreenProgress = v);
                  unawaited(_persist({'hideFullscreenProgress': v}, msg: v ? '已开启全屏隐藏细进度条' : '已关闭全屏隐藏细进度条'));
                },
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '原生播放引擎（libmpv）',
          subtitle: '视频直通 GPU 纹理合成，不经过浏览器 DOM。',
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('硬件解码策略', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                        const SizedBox(height: 2),
                        Text(
                          _hwdecMode == 'no'
                              ? '当前：强制软解（兼容老核显/驱动异常，重开播放页生效）'
                              : '当前：auto-safe（优先 D3D11VA / DXVA2 硬解，重开播放页生效）',
                          style: TextStyle(fontSize: 11, color: p.textMuted),
                        ),
                      ],
                    ),
                  ),
                  for (final (v, label) in const [
                    ('auto-safe', '硬解优先'),
                    ('no', '强制软解'),
                  ])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: _hwdecMode == v ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _hwdecMode == v,
                        onSelected: (_) {
                          setState(() => _hwdecMode = v);
                          unawaited(_persist({'hwdecMode': v}, msg: '解码策略已设为：$label（重开播放页生效）'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: _hwdecMode == v ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              Divider(color: context.appPalette.border, height: 22),
              const _SettingKV('加密媒体解密', 'hongguo-core AES-CTR 本地流式代理'),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildSearchAndFollow() {
    return _Panel(
      title: '搜索与追剧偏好',
      subtitle: '管理本地搜索记录与追更检测策略。',
      child: Column(
        children: [
          _SwitchRow(
            title: '保存本地搜索历史',
            subtitle: '在搜索页快速回看近期检索关键词',
            value: _searchHistoryEnabled,
            onChanged: (v) {
              setState(() => _searchHistoryEnabled = v);
              unawaited(_persist({'searchHistoryEnabled': v}, msg: '已更新搜索历史设置'));
            },
          ),
          Divider(color: context.appPalette.border, height: 22),
          _SwitchRow(
            title: '自动检测追剧更新',
            subtitle: '启动时检查已追剧目的新集数',
            value: _watchUpdatesEnabled,
            onChanged: (v) {
              setState(() => _watchUpdatesEnabled = v);
              unawaited(_persist({'watchUpdatesEnabled': v}, msg: '已更新追更检测设置'));
            },
          ),
          Divider(color: context.appPalette.border, height: 22),
          _SwitchRow(
            title: '上新提醒通知',
            subtitle: '追更剧集更新时显示轻量提示',
            value: _watchNotificationsEnabled,
            onChanged: (v) {
              setState(() => _watchNotificationsEnabled = v);
              unawaited(_persist({'watchNotificationsEnabled': v}, msg: '已更新上新提醒设置'));
            },
          ),
        ],
      ),
    );
  }

  Widget _buildNetwork() {
    final p = context.appPalette;
    return _Panel(
      title: '网络与代理',
      subtitle: '仅保存代理地址与端口配置，绝不存储明文代理密码。',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _SwitchRow(
            title: '启用自定义代理',
            subtitle: '关闭时默认直连（与系统网络策略一致）',
            value: _proxyEnabled,
            onChanged: (v) {
              setState(() => _proxyEnabled = v);
              unawaited(_persist({'proxyEnabled': v}, msg: v ? '已启用自定义代理' : '已关闭自定义代理'));
            },
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            children: [
              for (final (m, label) in const [
                ('system', '跟随系统'),
                ('direct', '直连'),
                ('http', 'HTTP 代理'),
                ('socks5', 'SOCKS5'),
              ])
                ChoiceChip(
                  label: Text(
                    label,
                    style: TextStyle(
                      fontSize: 12,
                      color: _proxyMode == m ? p.textPrimary : p.textSecondary,
                    ),
                  ),
                  selected: _proxyMode == m,
                  onSelected: (_) {
                    setState(() => _proxyMode = m);
                    unawaited(_persist({'proxyMode': m}, msg: '已切换代理模式：$label'));
                  },
                  selectedColor: p.surfaceElevated,
                  backgroundColor: p.bg,
                  side: BorderSide(
                    color: _proxyMode == m ? p.borderStrong : p.border,
                  ),
                ),
            ],
          ),
          if (_proxyEnabled && (_proxyMode == 'http' || _proxyMode == 'socks5')) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  flex: 3,
                  child: TextField(
                    controller: _proxyHostCtrl,
                    style: const TextStyle(fontSize: 13),
                    decoration: const InputDecoration(
                      labelText: '代理主机',
                      hintText: '例如 127.0.0.1',
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextField(
                    controller: _proxyPortCtrl,
                    keyboardType: TextInputType.number,
                    style: const TextStyle(fontSize: 13),
                    decoration: const InputDecoration(
                      labelText: '端口',
                      hintText: '7890',
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                FilledButton(
                  onPressed: () => _persist({
                    'proxyHost': _proxyHostCtrl.text.trim(),
                    'proxyPort': _proxyPortCtrl.text.trim(),
                  }, msg: '已保存代理地址'),
                  style: FilledButton.styleFrom(backgroundColor: context.appPalette.accent),
                  child: const Text('保存', style: TextStyle(fontSize: 12)),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildStorage() {
    return _Panel(
      title: '本机记录管理',
      subtitle: '观看历史存储在 flutter-local-store.json；偏好存储在 flutter-core/prefs.json。',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _SettingKV('观看历史条目', '${widget.store.history.length} 部（最多保留 120 部）'),
          Divider(color: context.appPalette.border, height: 22),
          _SettingKV('追剧收藏条目', '${widget.store.following.length} 部（最多保留 1000 部）'),
          Divider(color: context.appPalette.border, height: 22),
          _SettingKV('新剧预约条目', '${widget.store.reservations.length} 部（最多保留 200 部）'),
          const SizedBox(height: 16),
          OutlinedButton.icon(
            onPressed: () {
              widget.store.clearHistory();
              _showMsg('已清空本机观看历史');
            },
            icon: const Icon(Icons.delete_outline_rounded, size: 15),
            label: const Text('清空观看历史', style: TextStyle(fontSize: 12)),
            style: OutlinedButton.styleFrom(
              foregroundColor: context.appPalette.accent,
              side: BorderSide(color: context.appPalette.accent.withValues(alpha: 0.35)),
              shape: const StadiumBorder(),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildModified(List<(String, String)> modified) {
    return _Panel(
      title: '已修改的偏好',
      subtitle: '当前与默认值不同的配置项汇总，可一键重置。',
      child: modified.isEmpty
          ? Text('所有设置均为默认值。', style: TextStyle(fontSize: 13, color: context.appPalette.textMuted))
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final (k, v) in modified) ...[
                  _SettingKV(k, v),
                  Divider(color: context.appPalette.border, height: 18),
                ],
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: _resetDefaults,
                  icon: const Icon(Icons.restore_rounded, size: 16),
                  label: const Text('全部恢复默认', style: TextStyle(fontSize: 12)),
                ),
              ],
            ),
    );
  }

  Widget _buildDiagnostics() {
    return _Panel(
      title: '系统与诊断信息',
      subtitle: '用于核对 Flutter 原生客户端与 Rust 核心桥接状态。',
      child: Column(
        children: [
          const _SettingKV('前端框架', 'Flutter 3.50.4 (Desktop Windows x64)'),
          Divider(color: context.appPalette.border, height: 22),
          const _SettingKV('播放器内核', 'media_kit 1.2.6 / libmpv'),
          Divider(color: context.appPalette.border, height: 22),
          const _SettingKV('后端核心', 'hongguo-drama.exe --core-server (Loopback HTTP)'),
          Divider(color: context.appPalette.border, height: 22),
          const _SettingKV('窗口管理', 'window_manager 0.7.2（无边框深色 DWM）'),
        ],
      ),
    );
  }
}

class _SwitchRow extends StatelessWidget {
  final String title;
  final String subtitle;
  final bool value;
  final ValueChanged<bool> onChanged;

  const _SwitchRow({
    required this.title,
    required this.subtitle,
    required this.value,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: TextStyle(fontSize: 13, color: p.textPrimary)),
              const SizedBox(height: 2),
              Text(subtitle, style: TextStyle(fontSize: 11, color: p.textMuted)),
            ],
          ),
        ),
        Switch(
          value: value,
          activeThumbColor: Colors.white,
          activeTrackColor: p.accent,
          onChanged: onChanged,
        ),
      ],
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
    final p = context.appPalette;
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: p.textPrimary)),
          const SizedBox(height: 4),
          Text(subtitle, style: TextStyle(fontSize: 12, color: p.textMuted)),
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
    final p = context.appPalette;
    return Row(
      children: [
        Text(k, style: TextStyle(fontSize: 13, color: p.textSecondary)),
        const Spacer(),
        Text(v, style: TextStyle(fontSize: 13, color: p.textPrimary)),
      ],
    );
  }
}
