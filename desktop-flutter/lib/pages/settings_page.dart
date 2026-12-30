import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core_client.dart';
import '../local_store.dart';
import '../services/app_logger.dart';
import '../services/app_updater.dart';
import '../services/boss_key.dart';
import '../services/render_quality_controller.dart';
import '../theme/app_theme.dart';
import '../widgets/perf_hud.dart';
import '../widgets/studio_topbar.dart';
import '../widgets/update_dialog.dart';

class SettingsPage extends StatefulWidget {
  final HongguoCoreClient core;
  final LocalLibraryStore store;
  final ValueChanged<int>? onSurfaceChanged;
  final ValueChanged<String>? onBossKeyChanged;
  final ValueChanged<String>? onCloseActionChanged;
  final Future<void> Function()? onInstallReady;

  const SettingsPage({
    super.key,
    required this.core,
    required this.store,
    this.onSurfaceChanged,
    this.onBossKeyChanged,
    this.onCloseActionChanged,
    this.onInstallReady,
  });

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  int _section = 0;
  bool _loaded = false;
  int _surfaceIdx = 2; // 0: 纯黑, 1: 柔和炭灰, 2: 默认冷黑
  String _defaultQuality = 'auto';
  double _playbackRate = 1.0;
  String _videoFit = 'contain'; // contain | cover
  String _wheelAction = 'episode'; // episode | volume
  bool _autoNext = true;
  int _skipIntroSec = 0;
  int _skipOutroSec = 0;
  bool _danmakuEnabled = true;
  double _danmakuOpacity = 0.8;
  double _danmakuAreaRatio = 0.5;
  double _danmakuFontSize = 16.0;
  double _danmakuScrollDuration = 7.5;
  bool _preloadNext = true;
  String _hwdecMode = 'auto-safe'; // auto-safe | no
  bool _hideFullscreenProgress = false;
  RenderQualityMode _renderQualityMode = RenderQualityMode.auto;
  bool _searchHistoryEnabled = true;
  String _detailViewMode = 'classic'; // classic | studio
  String _bossKey = BossKeyBinding.defaultCombo;
  String _closeAction = 'tray'; // tray | exit
  bool _defaultMuted = false;
  bool _recordingBossKey = false;
  final FocusNode _bossKeyFocus = FocusNode();
  String _notice = '';
  bool _isError = false;
  bool _checkingUpdate = false;
  bool _probingEnv = false;
  List<UpdateChannelProbe> _channelProbes = const [];
  String _proxySummary = '未检测';

  static const _sections = [
    (Icons.palette_outlined, '外观与显示', '主题模式、深色底板色调与界面布局。'),
    (Icons.play_circle_outline_rounded, '播放与弹幕', '清晰度、倍速、自动连播、弹幕外观与解码策略。'),
    (Icons.keyboard_outlined, '快捷键与窗口', '老板键、关闭窗口行为、静音启动与操作速查。'),
    (Icons.storage_outlined, '数据与存储', '本机记录统计、目录入口与缓存清理。'),
    (Icons.info_outline_rounded, '系统与关于', '版本更新、环境自检与实时性能诊断。'),
  ];

  @override
  void initState() {
    super.initState();
    _loadPrefs();
  }

  @override
  void dispose() {
    _bossKeyFocus.dispose();
    super.dispose();
  }

  Future<void> _loadPrefs() async {
    try {
      final prefs = await widget.core.fetchPrefs();
      if (!mounted) return;
      setState(() {
        _surfaceIdx = ((prefs['surfaceIdx'] as num?)?.toInt() ?? 2).clamp(0, 2);
        _defaultQuality = '${prefs['defaultQuality'] ?? 'auto'}';
        final rate = ((prefs['defaultPlaybackRate'] ?? prefs['playbackRate']) as num?)?.toDouble() ?? 1.0;
        _playbackRate = rate.clamp(0.5, 3.0);
        _videoFit = '${prefs['videoFit']}' == 'cover' ? 'cover' : 'contain';
        _wheelAction = '${prefs['playerWheelAction']}' == 'volume' ? 'volume' : 'episode';
        _autoNext = prefs['autoNext'] != false;
        _skipIntroSec = (prefs['skipIntroSec'] as num?)?.toInt() ?? 0;
        _skipOutroSec = (prefs['skipOutroSec'] as num?)?.toInt() ?? 0;
        _danmakuEnabled = prefs['danmakuEnabled'] != false;
        _danmakuOpacity = ((prefs['danmakuOpacity'] as num?)?.toDouble() ?? 0.8).clamp(0.3, 1.0);
        _danmakuAreaRatio = ((prefs['danmakuAreaRatio'] as num?)?.toDouble() ?? 0.5).clamp(0.25, 0.9);
        _danmakuFontSize = ((prefs['danmakuFontSize'] as num?)?.toDouble() ?? 16.0).clamp(12.0, 24.0);
        _danmakuScrollDuration = ((prefs['danmakuScrollDuration'] as num?)?.toDouble() ?? 7.5).clamp(4.0, 12.0);
        _preloadNext = prefs['preloadNext'] != false;
        _hwdecMode = '${prefs['hwdecMode'] ?? 'auto-safe'}' == 'no' ? 'no' : 'auto-safe';
        _hideFullscreenProgress = prefs['hideFullscreenProgress'] == true;
        _renderQualityMode = RenderQualityMode.fromKey(prefs['renderQualityMode']?.toString());
        RenderQualityController.instance.setMode(_renderQualityMode);
        _searchHistoryEnabled = prefs['searchHistoryEnabled'] != false;
        _detailViewMode = '${prefs['detailViewMode'] ?? 'classic'}' == 'studio' ? 'studio' : 'classic';
        _closeAction = '${prefs['closeAction']}' == 'exit' ? 'exit' : 'tray';
        _defaultMuted = prefs['defaultMuted'] == true;
        final savedBossKey = '${prefs['bossKey'] ?? ''}'.trim();
        _bossKey = savedBossKey.isNotEmpty ? savedBossKey : BossKeyBinding.defaultCombo;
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

  int _modifiedCount() {
    int count = 0;
    if (!AppThemeController.instance.isDark) count++;
    if (_surfaceIdx != 2) count++;
    if (_detailViewMode != 'classic') count++;
    if (_hideFullscreenProgress) count++;
    if (_defaultQuality != 'auto') count++;
    if ((_playbackRate - 1.0).abs() > 0.01) count++;
    if (_videoFit != 'contain') count++;
    if (_wheelAction != 'episode') count++;
    if (!_autoNext) count++;
    if (_skipIntroSec > 0) count++;
    if (_skipOutroSec > 0) count++;
    if (!_danmakuEnabled) count++;
    if ((_danmakuOpacity - 0.8).abs() > 0.01) count++;
    if ((_danmakuAreaRatio - 0.5).abs() > 0.01) count++;
    if ((_danmakuFontSize - 16.0).abs() > 0.1) count++;
    if ((_danmakuScrollDuration - 7.5).abs() > 0.1) count++;
    if (!_preloadNext) count++;
    if (_hwdecMode != 'auto-safe') count++;
    if (_renderQualityMode != RenderQualityMode.auto) count++;
    if (!_searchHistoryEnabled) count++;
    if (_bossKey != BossKeyBinding.defaultCombo) count++;
    if (_closeAction != 'tray') count++;
    if (_defaultMuted) count++;
    if (!UpdateController.instance.autoCheckEnabled) count++;
    return count;
  }

  Future<void> _resetDefaults() async {
    AppThemeController.instance.setDark(true);
    UpdateController.instance.setAutoCheckEnabled(true);
    setState(() {
      _surfaceIdx = 2;
      _detailViewMode = 'classic';
      _hideFullscreenProgress = false;
      _defaultQuality = 'auto';
      _playbackRate = 1.0;
      _videoFit = 'contain';
      _wheelAction = 'episode';
      _autoNext = true;
      _skipIntroSec = 0;
      _skipOutroSec = 0;
      _danmakuEnabled = true;
      _danmakuOpacity = 0.8;
      _danmakuAreaRatio = 0.5;
      _danmakuFontSize = 16.0;
      _danmakuScrollDuration = 7.5;
      _preloadNext = true;
      _hwdecMode = 'auto-safe';
      _renderQualityMode = RenderQualityMode.auto;
      _searchHistoryEnabled = true;
      _bossKey = BossKeyBinding.defaultCombo;
      _closeAction = 'tray';
      _defaultMuted = false;
      _recordingBossKey = false;
    });
    widget.onSurfaceChanged?.call(2);
    RenderQualityController.instance.setMode(RenderQualityMode.auto);
    widget.onBossKeyChanged?.call(BossKeyBinding.defaultCombo);
    widget.onCloseActionChanged?.call('tray');
    StudioSearchHistory.setEnabled(true);
    await _persist({
      'themeMode': 'dark',
      'surfaceIdx': 2,
      'detailViewMode': 'classic',
      'hideFullscreenProgress': false,
      'defaultQuality': 'auto',
      'defaultPlaybackRate': 1.0,
      'videoFit': 'contain',
      'playerWheelAction': 'episode',
      'autoNext': true,
      'skipIntroSec': 0,
      'skipOutroSec': 0,
      'danmakuEnabled': true,
      'danmakuOpacity': 0.8,
      'danmakuAreaRatio': 0.5,
      'danmakuFontSize': 16.0,
      'danmakuScrollDuration': 7.5,
      'preloadNext': true,
      'hwdecMode': 'auto-safe',
      'renderQualityMode': 'auto',
      'searchHistoryEnabled': true,
      'bossKey': BossKeyBinding.defaultCombo,
      'closeAction': 'tray',
      'defaultMuted': false,
      'autoCheckUpdate': true,
    }, msg: '已恢复全部默认设置');
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final modifiedCount = _modifiedCount();
    final activeMeta = _sections[_section];

    return Padding(
      padding: const EdgeInsets.fromLTRB(28, 22, 28, 32),
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1080),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 左侧设置分类卡片（4 个真实菜单 + 底部恢复默认）
              Container(
                width: 224,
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
                          Text(
                            '设置',
                            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: p.textPrimary),
                          ),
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
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      child: Divider(color: p.border, height: 1),
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            modifiedCount > 0 ? '已修改 $modifiedCount 项' : '当前为默认配置',
                            style: TextStyle(fontSize: 11.5, color: p.textMuted),
                          ),
                        ),
                        if (modifiedCount > 0)
                          TextButton(
                            onPressed: _resetDefaults,
                            style: TextButton.styleFrom(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                              minimumSize: Size.zero,
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              foregroundColor: p.accent,
                            ),
                            child: const Text('恢复默认', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)),
                          ),
                      ],
                    ),
                  ],
                ),
              ),

              const SizedBox(width: 24),

              // 右侧设置详情面板
              Expanded(
                child: !_loaded
                    ? Center(child: CircularProgressIndicator(color: p.textSecondary, strokeWidth: 2))
                    : SingleChildScrollView(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              activeMeta.$2,
                              style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: p.textPrimary),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              activeMeta.$3,
                              style: TextStyle(fontSize: 12.5, color: p.textSecondary),
                            ),
                            if (_notice.isNotEmpty) ...[
                              const SizedBox(height: 12),
                              Builder(builder: (_) {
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
                                  child: Text(_notice, style: TextStyle(fontSize: 12, color: fg)),
                                );
                              }),
                            ],
                            const SizedBox(height: 18),
                            switch (_section) {
                              0 => _buildAppearance(),
                              1 => _buildPlayback(),
                              2 => _buildShortcutsAndWindow(),
                              3 => _buildStorage(),
                              _ => _buildSystemAndAbout(),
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

  // ===== 1. 外观与显示 =====
  Widget _buildAppearance() {
    final p = context.appPalette;
    final isDark = p.isDark;

    return Column(
      children: [
        _Panel(
          title: '主题与底板色调',
          subtitle: '切换深浅色主题及深色模式下的底板对比度。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('主题模式', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                        const SizedBox(height: 2),
                        Text('与左下角深浅色快捷按钮实时同步', style: TextStyle(fontSize: 11, color: p.textMuted)),
                      ],
                    ),
                  ),
                  for (final (dark, label, icon) in const [
                    (false, '浅色', Icons.light_mode_outlined),
                    (true, '深色', Icons.dark_mode_outlined),
                  ])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        avatar: Icon(icon, size: 15, color: isDark == dark ? p.textPrimary : p.textSecondary),
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 12,
                            color: isDark == dark ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: isDark == dark,
                        onSelected: (_) {
                          AppThemeController.instance.setDark(dark);
                          unawaited(_persist(
                            {'themeMode': dark ? 'dark' : 'light'},
                            msg: dark ? '已切换为深色模式' : '已切换为浅色模式',
                          ));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: isDark == dark ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 24),
              Row(
                children: [
                  Text('深色底板色调', style: TextStyle(fontSize: 13, color: isDark ? p.textPrimary : p.textMuted)),
                  if (!isDark) ...[
                    const SizedBox(width: 8),
                    Text(
                      '浅色模式下统一使用护眼浅灰，切换至深色后生效',
                      style: TextStyle(fontSize: 11, color: p.textMuted),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 10),
              Opacity(
                opacity: isDark ? 1.0 : 0.48,
                child: IgnorePointer(
                  ignoring: !isDark,
                  child: Row(
                    children: [
                      for (final (idx, name, desc, preview) in const [
                        (0, '纯黑', '#08080A · 高对比', Color(0xFF08080A)),
                        (2, '默认冷黑', '#0F0F11 · 平衡护眼', Color(0xFF0F0F11)),
                        (1, '柔和炭灰', '#141417 · 低眩光', Color(0xFF141417)),
                      ])
                        Expanded(
                          child: Padding(
                            padding: EdgeInsets.only(right: idx == 1 ? 0 : 12),
                            child: InkWell(
                              borderRadius: BorderRadius.circular(12),
                              onTap: () {
                                setState(() => _surfaceIdx = idx);
                                widget.onSurfaceChanged?.call(idx);
                                unawaited(_persist({'surfaceIdx': idx}, msg: '已切换底板色调：$name'));
                              },
                              child: Container(
                                padding: const EdgeInsets.all(12),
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
                                      height: 30,
                                      decoration: BoxDecoration(
                                        color: preview,
                                        borderRadius: BorderRadius.circular(8),
                                        border: Border.all(color: p.border),
                                      ),
                                    ),
                                    const SizedBox(height: 8),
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
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '界面布局与显示',
          subtitle: '影响详情页默认排版及全屏沉浸观感。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('详情页默认样式', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                        const SizedBox(height: 2),
                        Text('点进短剧详情页时的默认视图，右上角也可随时切换', style: TextStyle(fontSize: 11, color: p.textMuted)),
                      ],
                    ),
                  ),
                  for (final (mode, label) in const [('classic', '经典版'), ('studio', '画廊版')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 12,
                            color: _detailViewMode == mode ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _detailViewMode == mode,
                        onSelected: (_) {
                          setState(() => _detailViewMode = mode);
                          unawaited(_persist({'detailViewMode': mode}, msg: '详情页默认样式：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: _detailViewMode == mode ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              _SwitchRow(
                title: '全屏隐藏底部细进度条',
                subtitle: '全屏且隐藏播控栏时，不保留底缘 2px 进度细线',
                value: _hideFullscreenProgress,
                onChanged: (v) {
                  setState(() => _hideFullscreenProgress = v);
                  unawaited(_persist({'hideFullscreenProgress': v}, msg: v ? '已开启全屏隐藏细进度条' : '已关闭全屏隐藏细进度条'));
                },
              ),
              Divider(color: p.border, height: 22),
              ListenableBuilder(
                listenable: RenderQualityController.instance,
                builder: (_, _) {
                  final rq = RenderQualityController.instance;
                  final hz = rq.refreshRateHz.round();
                  final tierLabel = switch (rq.effectiveTier) {
                    EffectiveBlurTier.full => '完整模糊',
                    EffectiveBlurTier.reduced => '轻度模糊',
                    EffectiveBlurTier.off => '纯色极速',
                  };
                  return Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('高刷自适应渲染', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                            const SizedBox(height: 2),
                            Text(
                              '当前显示器 $hz Hz · 生效：$tierLabel（掉帧自动降级模糊，流畅后恢复）',
                              style: TextStyle(fontSize: 11, color: p.textMuted),
                            ),
                          ],
                        ),
                      ),
                      for (final mode in RenderQualityMode.values)
                        Padding(
                          padding: const EdgeInsets.only(left: 6),
                          child: ChoiceChip(
                            label: Text(
                              mode.label,
                              style: TextStyle(
                                fontSize: 11.5,
                                color: _renderQualityMode == mode ? p.textPrimary : p.textSecondary,
                              ),
                            ),
                            selected: _renderQualityMode == mode,
                            onSelected: (_) {
                              setState(() => _renderQualityMode = mode);
                              RenderQualityController.instance.setMode(mode);
                              unawaited(_persist({'renderQualityMode': mode.key}, msg: '渲染质量：${mode.label}'));
                            },
                            selectedColor: p.surfaceElevated,
                            backgroundColor: p.bg,
                            side: BorderSide(color: _renderQualityMode == mode ? p.borderStrong : p.border),
                          ),
                        ),
                    ],
                  );
                },
              ),
            ],
          ),
        ),
      ],
    );
  }

  // ===== 2. 播放与控制 =====
  Widget _buildPlayback() {
    final p = context.appPalette;
    return Column(
      children: [
        _Panel(
          title: '连播与画质',
          subtitle: '配置默认清晰度、集末/整剧完结自动连播及片头片尾跳过。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Text('默认清晰度', style: TextStyle(fontSize: 13, color: p.textPrimary)),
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
                        side: BorderSide(color: _defaultQuality == v ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              Row(
                children: [
                  Text('默认倍速', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  const Spacer(),
                  for (final r in const [0.75, 1.0, 1.25, 1.5, 2.0])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          '${r == r.roundToDouble() ? r.toStringAsFixed(1) : r}×',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: (_playbackRate - r).abs() < 0.01 ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: (_playbackRate - r).abs() < 0.01,
                        onSelected: (_) {
                          setState(() => _playbackRate = r);
                          unawaited(_persist({'defaultPlaybackRate': r}, msg: '默认倍速已设为：$r×（播放页临时调速不会覆盖此项）'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: (_playbackRate - r).abs() < 0.01 ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              Row(
                children: [
                  Text('画面填充', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  const Spacer(),
                  for (final (v, label) in const [('contain', '适应完整画面'), ('cover', '铺满裁切')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: _videoFit == v ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _videoFit == v,
                        onSelected: (_) {
                          setState(() => _videoFit = v);
                          unawaited(_persist({'videoFit': v}, msg: '画面填充模式：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: _videoFit == v ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              _SwitchRow(
                title: '自动连播（含整剧完结直跳下一部）',
                subtitle: '集末自动切下一集；全剧完结后按「下一季 → 同题材 → 推荐流」无缝连播',
                value: _autoNext,
                onChanged: (v) {
                  setState(() => _autoNext = v);
                  unawaited(_persist({'autoNext': v}, msg: v ? '已开启自动连播' : '已关闭自动连播'));
                },
              ),
              Divider(color: p.border, height: 22),
              Row(
                children: [
                  Text('跳过片头', style: TextStyle(fontSize: 13, color: p.textPrimary)),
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
                  Text('跳过片尾', style: TextStyle(fontSize: 13, color: p.textPrimary)),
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
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '弹幕设置',
          subtitle: '控制独立播放页的官方弹幕开关与默认显示外观。',
          child: Column(
            children: [
              _SwitchRow(
                title: '默认开启官方弹幕',
                subtitle: '独立播放页默认加载 120Hz 弹幕层',
                value: _danmakuEnabled,
                onChanged: (v) {
                  setState(() => _danmakuEnabled = v);
                  unawaited(_persist({'danmakuEnabled': v}, msg: v ? '已默认开启弹幕' : '已默认关闭弹幕'));
                },
              ),
              Divider(color: p.border, height: 22),
              Row(
                children: [
                  Text('不透明度', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  const Spacer(),
                  for (final (v, label) in const [(0.5, '50%'), (0.8, '80%'), (1.0, '100%')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: (_danmakuOpacity - v).abs() < 0.01 ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: (_danmakuOpacity - v).abs() < 0.01,
                        onSelected: (_) {
                          setState(() => _danmakuOpacity = v);
                          unawaited(_persist({'danmakuOpacity': v}, msg: '弹幕不透明度：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: (_danmakuOpacity - v).abs() < 0.01 ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Text('显示区域', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  const Spacer(),
                  for (final (v, label) in const [(0.25, '顶部 1/4'), (0.5, '半屏'), (0.82, '全屏')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: (_danmakuAreaRatio - v).abs() < 0.01 ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: (_danmakuAreaRatio - v).abs() < 0.01,
                        onSelected: (_) {
                          setState(() => _danmakuAreaRatio = v);
                          unawaited(_persist({'danmakuAreaRatio': v}, msg: '弹幕区域：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: (_danmakuAreaRatio - v).abs() < 0.01 ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Text('字号大小', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  const Spacer(),
                  for (final (v, label) in const [(14.0, '小'), (16.0, '标准'), (19.0, '大')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: (_danmakuFontSize - v).abs() < 0.1 ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: (_danmakuFontSize - v).abs() < 0.1,
                        onSelected: (_) {
                          setState(() => _danmakuFontSize = v);
                          unawaited(_persist({'danmakuFontSize': v}, msg: '弹幕字号：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: (_danmakuFontSize - v).abs() < 0.1 ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Text('滚动速度', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                  const Spacer(),
                  for (final (v, label) in const [(9.5, '慢'), (7.5, '适中'), (5.5, '快')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 11.5,
                            color: (_danmakuScrollDuration - v).abs() < 0.1 ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: (_danmakuScrollDuration - v).abs() < 0.1,
                        onSelected: (_) {
                          setState(() => _danmakuScrollDuration = v);
                          unawaited(_persist({'danmakuScrollDuration': v}, msg: '弹幕速度：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(
                          color: (_danmakuScrollDuration - v).abs() < 0.1 ? p.borderStrong : p.border,
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '解码与预加载（libmpv）',
          subtitle: '遇到黑屏、花屏或驱动异常时可切换为强制软解。',
          child: Column(
            children: [
              _SwitchRow(
                title: '预热下一条片源',
                subtitle: '推荐流启用双槽 libmpv 预加载，减少切集等待',
                value: _preloadNext,
                onChanged: (v) {
                  setState(() => _preloadNext = v);
                  unawaited(_persist({'preloadNext': v}, msg: v ? '已开启预热下一条' : '已关闭预热下一条'));
                },
              ),
              Divider(color: p.border, height: 22),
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
                              ? '当前：强制软解（重开播放页生效）'
                              : '当前：auto-safe（优先 D3D11VA / DXVA2，重开播放页生效）',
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
                        side: BorderSide(color: _hwdecMode == v ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              const _SettingKV('加密媒体解密', 'hongguo-core AES-CTR 本地流式代理'),
            ],
          ),
        ),
      ],
    );
  }

  // ===== 3. 快捷键与窗口 =====
  Future<void> _openLocalFolder(String path, String label) async {
    try {
      final dir = Directory(path);
      if (!await dir.exists()) {
        await dir.create(recursive: true);
      }
      if (Platform.isWindows) {
        await Process.run('explorer', [dir.path]);
      }
    } catch (e) {
      _showMsg('无法打开$label：$e', error: true);
    }
  }

  Widget _buildShortcutsAndWindow() {
    final p = context.appPalette;
    const shortcuts = <(String, String)>[
      ('Space', '播放 / 暂停'),
      ('长按画面 / 长按 →', '临时 2.0× 倍速播放'),
      ('← / →', '后退 / 前进 5 秒'),
      ('J / L', '后退 / 前进 15 秒'),
      ('0', '从头重新播放当前集'),
      ('[ / ]', '降低 / 提高播放倍速'),
      ('M', '静音 / 恢复声音'),
      ('F / F11', '切换全屏'),
      ('P', '进入 / 退出小窗摸鱼模式'),
      ('D', '开启 / 关闭弹幕'),
      ('C', '展开 / 收起评论区'),
      ('Ctrl + T', '切换窗口置顶'),
      ('Ctrl + K', '打开全局搜索'),
    ];

    return Column(
      children: [
        _Panel(
          title: '窗口与启动行为',
          subtitle: '配置主窗口关闭按钮行为与播放页默认音频状态。',
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('点击右上角关闭按钮时', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                        const SizedBox(height: 2),
                        Text('最小化到托盘后可用老板键或托盘图标快速唤回', style: TextStyle(fontSize: 11, color: p.textMuted)),
                      ],
                    ),
                  ),
                  for (final (v, label) in const [('tray', '最小化到托盘'), ('exit', '直接退出')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 12,
                            color: _closeAction == v ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _closeAction == v,
                        onSelected: (_) {
                          setState(() => _closeAction = v);
                          widget.onCloseActionChanged?.call(v);
                          unawaited(_persist({'closeAction': v}, msg: '关闭按钮行为：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: _closeAction == v ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('播放页鼠标滚轮', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                        const SizedBox(height: 2),
                        Text('小窗模式下始终使用滚轮切换上/下一集', style: TextStyle(fontSize: 11, color: p.textMuted)),
                      ],
                    ),
                  ),
                  for (final (v, label) in const [('episode', '切换剧集'), ('volume', '调节音量')])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text(
                          label,
                          style: TextStyle(
                            fontSize: 12,
                            color: _wheelAction == v ? p.textPrimary : p.textSecondary,
                          ),
                        ),
                        selected: _wheelAction == v,
                        onSelected: (_) {
                          setState(() => _wheelAction = v);
                          unawaited(_persist({'playerWheelAction': v}, msg: '播放页滚轮：$label'));
                        },
                        selectedColor: p.surfaceElevated,
                        backgroundColor: p.bg,
                        side: BorderSide(color: _wheelAction == v ? p.borderStrong : p.border),
                      ),
                    ),
                ],
              ),
              Divider(color: p.border, height: 22),
              _SwitchRow(
                title: '默认静音打开播放页',
                subtitle: '办公或夜间场景更安心，打开播放页时默认静音（手动开声不受影响）',
                value: _defaultMuted,
                onChanged: (v) {
                  setState(() => _defaultMuted = v);
                  unawaited(_persist({'defaultMuted': v}, msg: v ? '已开启默认静音' : '已关闭默认静音'));
                },
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '全局老板键',
          subtitle: '一键暂停播放并隐藏窗口至系统托盘（支持 Ctrl / Alt / Shift 组合键或 F1–F12），再按一次唤回。',
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('老板键', style: TextStyle(fontSize: 13, color: p.textPrimary)),
                    const SizedBox(height: 2),
                    Text(
                      _recordingBossKey ? '请直接按下目标组合键，按 Esc 取消' : '点击右侧按钮即可重新录制组合键',
                      style: TextStyle(fontSize: 11, color: _recordingBossKey ? p.accent : p.textMuted),
                    ),
                  ],
                ),
              ),
              Focus(
                focusNode: _bossKeyFocus,
                onFocusChange: (focused) {
                  if (!focused && _recordingBossKey && mounted) {
                    setState(() => _recordingBossKey = false);
                  }
                },
                onKeyEvent: (_, event) {
                  if (!_recordingBossKey) return KeyEventResult.ignored;
                  if (event is KeyDownEvent && event.logicalKey == LogicalKeyboardKey.escape) {
                    setState(() => _recordingBossKey = false);
                    return KeyEventResult.handled;
                  }
                  final combo = BossKeyBinding.recordEvent(event);
                  if (combo == null) return KeyEventResult.handled;
                  setState(() {
                    _bossKey = combo;
                    _recordingBossKey = false;
                  });
                  widget.onBossKeyChanged?.call(combo);
                  unawaited(_persist({'bossKey': combo}, msg: '老板键已设为：$combo'));
                  return KeyEventResult.handled;
                },
                child: OutlinedButton.icon(
                  onPressed: () {
                    setState(() => _recordingBossKey = !_recordingBossKey);
                    if (_recordingBossKey) {
                      _bossKeyFocus.requestFocus();
                    }
                  },
                  icon: Icon(
                    _recordingBossKey ? Icons.keyboard_alt_rounded : Icons.keyboard_outlined,
                    size: 15,
                  ),
                  label: Text(
                    _recordingBossKey ? '等待按键…' : _bossKey,
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: _recordingBossKey ? p.accent : p.textPrimary,
                    side: BorderSide(color: _recordingBossKey ? p.accent : p.borderStrong),
                    backgroundColor: _recordingBossKey ? p.accentSoft : p.bg,
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                ),
              ),
              if (_bossKey != BossKeyBinding.defaultCombo) ...[
                const SizedBox(width: 6),
                TextButton(
                  onPressed: () {
                    setState(() {
                      _bossKey = BossKeyBinding.defaultCombo;
                      _recordingBossKey = false;
                    });
                    widget.onBossKeyChanged?.call(BossKeyBinding.defaultCombo);
                    unawaited(_persist({'bossKey': BossKeyBinding.defaultCombo}, msg: '已恢复默认老板键 Alt+B'));
                  },
                  style: TextButton.styleFrom(
                    foregroundColor: p.textSecondary,
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                  ),
                  child: const Text('恢复 Alt+B', style: TextStyle(fontSize: 11.5)),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '播放快捷键速查',
          subtitle: '与抖音 / 红果桌面端一致的常用操作按键（小窗模式下支持鼠标滚轮切集与拖画面移动）。',
          child: Column(
            children: [
              for (var i = 0; i < shortcuts.length; i++) ...[
                Row(
                  children: [
                    Text(shortcuts[i].$2, style: TextStyle(fontSize: 12.5, color: p.textSecondary)),
                    const Spacer(),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: p.surfaceElevated,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: p.borderStrong),
                      ),
                      child: Text(
                        shortcuts[i].$1,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w500,
                          color: p.textPrimary,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ],
                ),
                if (i < shortcuts.length - 1) Divider(color: p.border, height: 16),
              ],
            ],
          ),
        ),
      ],
    );
  }

  // ===== 4. 数据与存储 =====
  Widget _buildStorage() {
    final p = context.appPalette;
    return Column(
      children: [
        _Panel(
          title: '本机记录统计',
          subtitle: '历史与追剧保存在 flutter-local-store.json；偏好保存在 flutter-core/prefs.json。',
          child: Column(
            children: [
              _SettingKV('观看历史条目', '${widget.store.history.length} 部（最多保留 120 部）'),
              Divider(color: p.border, height: 22),
              _SettingKV('追剧收藏条目', '${widget.store.following.length} 部（最多保留 1000 部）'),
              Divider(color: p.border, height: 22),
              _SettingKV('新剧预约条目', '${widget.store.reservations.length} 部（最多保留 200 部）'),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '搜索历史',
          subtitle: '管理顶栏搜索框的本机检索关键词记录。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _SwitchRow(
                title: '保存本地搜索历史',
                subtitle: '在顶栏搜索框下拉面板快速回看近期关键词',
                value: _searchHistoryEnabled,
                onChanged: (v) {
                  setState(() => _searchHistoryEnabled = v);
                  StudioSearchHistory.setEnabled(v);
                  unawaited(_persist({'searchHistoryEnabled': v}, msg: v ? '已开启搜索历史保存' : '已关闭搜索历史保存'));
                },
              ),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: () {
                  StudioSearchHistory.clear(widget.core);
                  _showMsg('已清空本地搜索历史');
                },
                icon: const Icon(Icons.delete_outline_rounded, size: 15),
                label: const Text('清空搜索历史', style: TextStyle(fontSize: 12)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: p.textSecondary,
                  side: BorderSide(color: p.borderStrong),
                  shape: const StadiumBorder(),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '目录与缓存管理',
          subtitle: '快速打开本机数据目录或释放临时图片与更新包缓存。',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _SettingKV(
                '当前图片内存缓存',
                '${AppUpdater.formatBytes(PaintingBinding.instance.imageCache.currentSizeBytes)}（${PaintingBinding.instance.imageCache.currentSize} 张）',
              ),
              Divider(color: p.border, height: 22),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: () => _openLocalFolder(widget.store.storageDirPath, '数据目录'),
                    icon: const Icon(Icons.folder_open_outlined, size: 15),
                    label: const Text('打开数据目录', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: p.textPrimary,
                      side: BorderSide(color: p.borderStrong),
                      shape: const StadiumBorder(),
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _openLocalFolder(AppUpdater.updateTempDir().path, '更新临时目录'),
                    icon: const Icon(Icons.system_update_alt_rounded, size: 15),
                    label: const Text('打开更新缓存目录', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: p.textPrimary,
                      side: BorderSide(color: p.borderStrong),
                      shape: const StadiumBorder(),
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: () async {
                      final f = AppLogger.logFile();
                      if (!await f.exists()) {
                        _showMsg('暂无错误日志');
                        return;
                      }
                      if (Platform.isWindows) {
                        await Process.run('explorer', ['/select,', f.path]);
                      }
                    },
                    icon: const Icon(Icons.article_outlined, size: 15),
                    label: const Text('定位错误日志', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: p.textPrimary,
                      side: BorderSide(color: p.borderStrong),
                      shape: const StadiumBorder(),
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: () async {
                      PaintingBinding.instance.imageCache.clear();
                      PaintingBinding.instance.imageCache.clearLiveImages();
                      final freed = await UpdateController.instance.cleanupCache();
                      if (!mounted) return;
                      setState(() {});
                      _showMsg(
                        freed > 0
                            ? '已清理图片缓存及 ${AppUpdater.formatBytes(freed)} 临时更新包'
                            : '已清理内存图片缓存',
                      );
                    },
                    icon: const Icon(Icons.cleaning_services_outlined, size: 15),
                    label: const Text('清理图片与更新缓存', style: TextStyle(fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: p.textSecondary,
                      side: BorderSide(color: p.borderStrong),
                      shape: const StadiumBorder(),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '清理本机观看记录',
          subtitle: '仅清理本机历史，不影响追剧收藏与新剧预约。',
          child: OutlinedButton.icon(
            onPressed: () async {
              final ok = await showDialog<bool>(
                context: context,
                builder: (ctx) {
                  final dp = ctx.appPalette;
                  return AlertDialog(
                    backgroundColor: dp.surface,
                    title: Text('清空观看历史', style: TextStyle(fontSize: 16, color: dp.textPrimary)),
                    content: Text('确定清空全部本机观看记录吗？此操作不可撤销。', style: TextStyle(fontSize: 13, color: dp.textSecondary)),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
                      FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        style: FilledButton.styleFrom(backgroundColor: dp.accent, foregroundColor: Colors.white),
                        child: const Text('清空'),
                      ),
                    ],
                  );
                },
              );
              if (ok == true) {
                widget.store.clearHistory();
                _showMsg('已清空本机观看历史');
              }
            },
            icon: const Icon(Icons.delete_outline_rounded, size: 15),
            label: const Text('清空观看历史', style: TextStyle(fontSize: 12)),
            style: OutlinedButton.styleFrom(
              foregroundColor: p.accent,
              side: BorderSide(color: p.accent.withValues(alpha: 0.35)),
              shape: const StadiumBorder(),
            ),
          ),
        ),
      ],
    );
  }

  // ===== 4. 系统与关于 =====
  String _formatCheckTime(DateTime? dt) {
    if (dt == null) return '本次启动尚未检查';
    final hh = dt.hour.toString().padLeft(2, '0');
    final mm = dt.minute.toString().padLeft(2, '0');
    final ss = dt.second.toString().padLeft(2, '0');
    return '$hh:$mm:$ss';
  }

  Future<void> _checkUpdate() async {
    if (_checkingUpdate) return;
    final ctrl = UpdateController.instance;
    if (ctrl.isDownloading || ctrl.isReadyToInstall) {
      if (ctrl.availableUpdate != null) {
        await UpdateDialog.show(
          context,
          ctrl.availableUpdate!,
          onSkipVersion: ctrl.skipVersion,
          onInstallReady: widget.onInstallReady,
        );
      }
      return;
    }
    setState(() => _checkingUpdate = true);
    final res = await ctrl.check(manual: true);
    if (!mounted) return;
    setState(() => _checkingUpdate = false);
    if (res.hasError) {
      _showMsg(res.error!, error: true);
      return;
    }
    if (res.hasUpdate) {
      await UpdateDialog.show(
        context,
        res.update!,
        onSkipVersion: ctrl.skipVersion,
        onInstallReady: widget.onInstallReady,
      );
      return;
    }
    _showMsg('当前已是最新版本 v$kAppVersion');
  }

  Future<void> _runEnvCheck() async {
    if (_probingEnv) return;
    setState(() => _probingEnv = true);
    try {
      final proxy = await AppUpdater.detectWindowsSystemProxy();
      final probes = await AppUpdater.probeChannels();
      await UpdateController.instance.refreshCacheSize();
      if (!mounted) return;
      setState(() {
        _proxySummary = proxy != null ? proxy.replaceFirst('; DIRECT', '') : '直连（未启用系统代理）';
        _channelProbes = probes;
        _probingEnv = false;
      });
    } catch (_) {
      if (mounted) setState(() => _probingEnv = false);
    }
  }

  Widget _buildSystemAndAbout() {
    final p = context.appPalette;
    final upd = UpdateController.instance;
    return Column(
      children: [
        ListenableBuilder(
          listenable: upd,
          builder: (context, _) {
            final checking = _checkingUpdate || upd.phase == UpdatePhase.checking;
            final downloading = upd.isDownloading;
            final ready = upd.isReadyToInstall;
            final statusText = upd.statusText.isNotEmpty
                ? upd.statusText
                : '上次检查：${_formatCheckTime(upd.lastCheckedAt)}';
            final speedText = AppUpdater.formatSpeed(upd.speedBytesPerSec);
            final etaText = AppUpdater.formatEta(upd.eta);

            return _Panel(
              title: '版本与更新',
              subtitle: '支持多加速镜像并发测速与强制 SHA-256 校验，普通更新仅挂红点不打断看剧。',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Text('当前版本', style: TextStyle(fontSize: 13, color: p.textSecondary)),
                                const SizedBox(width: 8),
                                Text(
                                  'v$kAppVersion',
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                    color: p.textPrimary,
                                    fontFeatures: const [FontFeature.tabularFigures()],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                                  decoration: BoxDecoration(
                                    color: p.surfaceElevated,
                                    borderRadius: BorderRadius.circular(6),
                                    border: Border.all(color: p.border),
                                  ),
                                  child: Text(
                                    upd.isPortable ? '绿色便携版' : '安装版',
                                    style: TextStyle(fontSize: 10.5, color: p.textMuted),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 3),
                            Text(
                              '$statusText${upd.lastChannel.isNotEmpty ? ' · 通道：${upd.lastChannel}' : ''}',
                              style: TextStyle(fontSize: 11, color: p.textMuted),
                            ),
                          ],
                        ),
                      ),
                      if (downloading)
                        OutlinedButton(
                          onPressed: upd.cancelDownload,
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                            side: BorderSide(color: p.borderStrong),
                            foregroundColor: p.textSecondary,
                          ),
                          child: const Text('取消', style: TextStyle(fontSize: 12)),
                        ),
                      if (downloading) const SizedBox(width: 6),
                      OutlinedButton.icon(
                        onPressed: checking ? null : _checkUpdate,
                        icon: checking
                            ? const SizedBox(
                                width: 12,
                                height: 12,
                                child: CircularProgressIndicator(strokeWidth: 1.6),
                              )
                            : Icon(
                                ready
                                    ? Icons.restart_alt_rounded
                                    : Icons.system_update_alt_rounded,
                                size: 15,
                              ),
                        label: Text(
                          checking
                              ? '检查中'
                              : ready
                                  ? '查看就绪更新'
                                  : downloading
                                      ? '查看进度'
                                      : '检查更新',
                          style: const TextStyle(fontSize: 12),
                        ),
                        style: OutlinedButton.styleFrom(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                          side: BorderSide(color: p.borderStrong),
                          foregroundColor: ready ? p.accent : p.textPrimary,
                        ),
                      ),
                    ],
                  ),
                  if (downloading) ...[
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        value: upd.progress > 0 ? upd.progress : null,
                        minHeight: 5,
                        backgroundColor: p.surfaceElevated,
                        color: p.accent,
                      ),
                    ),
                    if (speedText.isNotEmpty || etaText.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        [
                          if (speedText.isNotEmpty) speedText,
                          if (etaText.isNotEmpty) etaText,
                        ].join(' · '),
                        style: TextStyle(
                          fontSize: 11,
                          color: p.textMuted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ],
                  Divider(color: p.border, height: 22),
                  _SwitchRow(
                    title: '启动时自动检查更新',
                    subtitle: '后台静默检查，仅在左下角「设置」显示红点，不弹窗打断看剧。',
                    value: upd.autoCheckEnabled,
                    onChanged: upd.setAutoCheckEnabled,
                  ),
                  if (upd.skippedVersion.isNotEmpty) ...[
                    Divider(color: p.border, height: 20),
                    Row(
                      children: [
                        Text(
                          '已跳过版本：v${upd.skippedVersion}',
                          style: TextStyle(fontSize: 12, color: p.textSecondary),
                        ),
                        const Spacer(),
                        TextButton(
                          onPressed: () {
                            upd.clearSkippedVersion();
                            _showMsg('已恢复新版本提醒');
                          },
                          child: const Text('恢复提醒', style: TextStyle(fontSize: 12)),
                        ),
                      ],
                    ),
                  ],
                  if (upd.staleCacheBytes > 0) ...[
                    Divider(color: p.border, height: 20),
                    Row(
                      children: [
                        Text(
                          '临时更新包占用：${AppUpdater.formatBytes(upd.staleCacheBytes)}',
                          style: TextStyle(fontSize: 12, color: p.textSecondary),
                        ),
                        const Spacer(),
                        TextButton(
                          onPressed: () async {
                            final freed = await upd.cleanupCache();
                            _showMsg('已清理 ${AppUpdater.formatBytes(freed)} 临时安装包');
                          },
                          child: const Text('清理', style: TextStyle(fontSize: 12)),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            );
          },
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '运行与健康自检',
          subtitle: '核对核心服务、系统代理、更新通道连通性与组件版本。',
          child: Column(
            children: [
              Row(
                children: [
                  Text(
                    '核心进程状态',
                    style: TextStyle(fontSize: 13, color: p.textSecondary),
                  ),
                  const Spacer(),
                  Text(
                    widget.core.isReady ? '运行中（Loopback）' : '未连接',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w500,
                      color: widget.core.isReady ? const Color(0xFF3FB950) : p.accent,
                    ),
                  ),
                  const SizedBox(width: 10),
                  OutlinedButton.icon(
                    onPressed: _probingEnv ? null : _runEnvCheck,
                    icon: _probingEnv
                        ? const SizedBox(
                            width: 12,
                            height: 12,
                            child: CircularProgressIndicator(strokeWidth: 1.6),
                          )
                        : const Icon(Icons.health_and_safety_outlined, size: 15),
                    label: Text(
                      _probingEnv ? '检测中' : '立即自检',
                      style: const TextStyle(fontSize: 12),
                    ),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      side: BorderSide(color: p.borderStrong),
                      foregroundColor: p.textPrimary,
                    ),
                  ),
                ],
              ),
              Divider(color: p.border, height: 22),
              _SettingKV('系统代理', _proxySummary),
              if (_channelProbes.isNotEmpty) ...[
                Divider(color: p.border, height: 22),
                for (var i = 0; i < _channelProbes.length; i++) ...[
                  Row(
                    children: [
                      Text(
                        _channelProbes[i].label,
                        style: TextStyle(fontSize: 12.5, color: p.textSecondary),
                      ),
                      const Spacer(),
                      Text(
                        _channelProbes[i].reachable
                            ? '可用 · ${_channelProbes[i].detail}'
                            : _channelProbes[i].detail,
                        style: TextStyle(
                          fontSize: 12,
                          color: _channelProbes[i].reachable
                              ? const Color(0xFF3FB950)
                              : p.textMuted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                  if (i < _channelProbes.length - 1) const SizedBox(height: 8),
                ],
              ],
              Divider(color: p.border, height: 22),
              const _SettingKV('前端框架', 'Flutter 3.50.4 (Desktop Windows x64)'),
              Divider(color: p.border, height: 22),
              const _SettingKV('播放器内核', 'media_kit 1.2.6 / libmpv'),
              Divider(color: p.border, height: 22),
              const _SettingKV('后端核心', 'hongguo-drama.exe --core-server (Loopback HTTP)'),
              Divider(color: p.border, height: 22),
              const _SettingKV('窗口管理', 'window_manager 0.7.2（无边框深色 DWM）'),
              Divider(color: p.border, height: 22),
              ValueListenableBuilder<bool>(
                valueListenable: showPerfHud,
                builder: (context, visible, _) => _SwitchRow(
                  title: '显示实时帧率诊断浮标',
                  subtitle: '在左下角显示实际渲染 FPS、CPU 构建与 GPU 光栅化耗时（默认关闭，零开销）。',
                  value: visible,
                  onChanged: (v) => showPerfHud.value = v,
                ),
              ),
            ],
          ),
        ),
      ],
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
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => onChanged(!value),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: TextStyle(fontSize: 13, color: p.textPrimary)),
                    if (subtitle.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(subtitle, style: TextStyle(fontSize: 11, color: p.textMuted)),
                    ],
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
          ),
        ),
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
