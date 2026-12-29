import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core_client.dart';
import '../local_store.dart';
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
  final Future<void> Function()? onInstallReady;

  const SettingsPage({
    super.key,
    required this.core,
    required this.store,
    this.onSurfaceChanged,
    this.onBossKeyChanged,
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
  bool _autoNext = true;
  int _skipIntroSec = 0;
  int _skipOutroSec = 0;
  bool _danmakuEnabled = true;
  bool _preloadNext = true;
  String _hwdecMode = 'auto-safe'; // auto-safe | no
  bool _hideFullscreenProgress = false;
  RenderQualityMode _renderQualityMode = RenderQualityMode.auto;
  bool _searchHistoryEnabled = true;
  String _detailViewMode = 'classic'; // classic | studio
  String _bossKey = BossKeyBinding.defaultCombo;
  bool _recordingBossKey = false;
  final FocusNode _bossKeyFocus = FocusNode();
  String _notice = '';
  bool _isError = false;
  bool _checkingUpdate = false;
  String _updateStatus = '';

  static const _sections = [
    (Icons.palette_outlined, '外观与显示', '主题模式、深色底板色调与布局显示。'),
    (Icons.play_circle_outline_rounded, '播放与控制', '画质、自动连播、弹幕、滚轮与解码策略。'),
    (Icons.storage_outlined, '数据与存储', '本机记录统计、搜索历史与清理操作。'),
    (Icons.info_outline_rounded, '系统与关于', '版本更新、运行组件与实时性能诊断。'),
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
        _autoNext = prefs['autoNext'] != false;
        _skipIntroSec = (prefs['skipIntroSec'] as num?)?.toInt() ?? 0;
        _skipOutroSec = (prefs['skipOutroSec'] as num?)?.toInt() ?? 0;
        _danmakuEnabled = prefs['danmakuEnabled'] != false;
        _preloadNext = prefs['preloadNext'] != false;
        _hwdecMode = '${prefs['hwdecMode'] ?? 'auto-safe'}' == 'no' ? 'no' : 'auto-safe';
        _hideFullscreenProgress = prefs['hideFullscreenProgress'] == true;
        _renderQualityMode = RenderQualityMode.fromKey(prefs['renderQualityMode']?.toString());
        RenderQualityController.instance.setMode(_renderQualityMode);
        _searchHistoryEnabled = prefs['searchHistoryEnabled'] != false;
        _detailViewMode = '${prefs['detailViewMode'] ?? 'classic'}' == 'studio' ? 'studio' : 'classic';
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
    if (!_autoNext) count++;
    if (_skipIntroSec > 0) count++;
    if (_skipOutroSec > 0) count++;
    if (!_danmakuEnabled) count++;
    if (!_preloadNext) count++;
    if (_hwdecMode != 'auto-safe') count++;
    if (_renderQualityMode != RenderQualityMode.auto) count++;
    if (!_searchHistoryEnabled) count++;
    if (_bossKey != BossKeyBinding.defaultCombo) count++;
    return count;
  }

  Future<void> _resetDefaults() async {
    AppThemeController.instance.setDark(true);
    setState(() {
      _surfaceIdx = 2;
      _detailViewMode = 'classic';
      _hideFullscreenProgress = false;
      _defaultQuality = 'auto';
      _autoNext = true;
      _skipIntroSec = 0;
      _skipOutroSec = 0;
      _danmakuEnabled = true;
      _preloadNext = true;
      _hwdecMode = 'auto-safe';
      _renderQualityMode = RenderQualityMode.auto;
      _searchHistoryEnabled = true;
      _bossKey = BossKeyBinding.defaultCombo;
      _recordingBossKey = false;
    });
    widget.onSurfaceChanged?.call(2);
    RenderQualityController.instance.setMode(RenderQualityMode.auto);
    widget.onBossKeyChanged?.call(BossKeyBinding.defaultCombo);
    StudioSearchHistory.setEnabled(true);
    await _persist({
      'themeMode': 'dark',
      'surfaceIdx': 2,
      'detailViewMode': 'classic',
      'hideFullscreenProgress': false,
      'defaultQuality': 'auto',
      'autoNext': true,
      'skipIntroSec': 0,
      'skipOutroSec': 0,
      'danmakuEnabled': true,
      'preloadNext': true,
      'hwdecMode': 'auto-safe',
      'renderQualityMode': 'auto',
      'searchHistoryEnabled': true,
      'bossKey': BossKeyBinding.defaultCombo,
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
                              2 => _buildStorage(),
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
          subtitle: '当前使用纯色实体底板渲染，未启用系统 Mica / 云母透明材质。',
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
          title: '弹幕与操控',
          subtitle: '控制默认弹幕显示及播放器鼠标滚轮行为。',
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

  // ===== 3. 数据与存储 =====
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
  Future<void> _checkUpdate() async {
    if (_checkingUpdate) return;
    setState(() {
      _checkingUpdate = true;
      _updateStatus = '正在检查…';
    });
    final res = await AppUpdater.checkLatest();
    if (!mounted) return;
    if (res.hasError) {
      setState(() {
        _checkingUpdate = false;
        _updateStatus = res.error!;
      });
      return;
    }
    if (res.hasUpdate) {
      setState(() {
        _checkingUpdate = false;
        _updateStatus = '发现新版本 v${res.update!.version}';
      });
      await UpdateDialog.show(
        context,
        res.update!,
        onSkipVersion: (v) {
          widget.core.savePrefs({'skippedUpdateVersion': v}).catchError((_) => <String, dynamic>{});
        },
        onInstallReady: widget.onInstallReady,
      );
      return;
    }
    setState(() {
      _checkingUpdate = false;
      _updateStatus = '当前已是最新版本';
    });
  }

  Widget _buildSystemAndAbout() {
    final p = context.appPalette;
    return Column(
      children: [
        _Panel(
          title: '版本与更新',
          subtitle: '从 GitHub Releases 检查并校验新版本安装包。',
          child: Row(
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('软件版本', style: TextStyle(fontSize: 13, color: p.textSecondary)),
                  if (_updateStatus.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(_updateStatus, style: TextStyle(fontSize: 11, color: p.textMuted)),
                  ],
                ],
              ),
              const Spacer(),
              Text(
                'v$kAppVersion',
                style: TextStyle(
                  fontSize: 13,
                  color: p.textPrimary,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
              const SizedBox(width: 12),
              OutlinedButton.icon(
                onPressed: _checkingUpdate ? null : _checkUpdate,
                icon: _checkingUpdate
                    ? const SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(strokeWidth: 1.6),
                      )
                    : const Icon(Icons.system_update_alt_rounded, size: 15),
                label: Text(
                  _checkingUpdate ? '检查中' : '检查更新',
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
        ),
        const SizedBox(height: 14),
        _Panel(
          title: '快捷键与老板键',
          subtitle: '一键暂停播放并隐藏窗口至系统托盘（支持 Ctrl / Alt / Shift 组合键或 F1–F12）。',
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
          title: '运行与诊断',
          subtitle: '用于核对客户端组件版本与渲染帧率。',
          child: Column(
            children: [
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
