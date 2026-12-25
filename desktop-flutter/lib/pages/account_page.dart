import 'dart:async';
import 'dart:convert';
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
  AccountStatus _status = const AccountStatus(signedIn: false);
  bool _busy = false;
  String _notice = '';

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_onChanged);
    _refreshStatus();
  }

  @override
  void dispose() {
    widget.store.removeListener(_onChanged);
    super.dispose();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _refreshStatus() async {
    try {
      final st = await widget.core.fetchAccountStatus();
      if (mounted) setState(() => _status = st);
    } catch (_) {}
  }

  void _showMsg(String text) {
    if (!mounted) return;
    setState(() => _notice = text);
    Future.delayed(const Duration(milliseconds: 2600), () {
      if (mounted && _notice == text) setState(() => _notice = '');
    });
  }

  Future<void> _openQrDialog() async {
    final signed = await showDialog<AccountStatus>(
      context: context,
      barrierDismissible: true,
      builder: (_) => _QrLoginDialog(core: widget.core),
    );
    if (signed != null && mounted) {
      setState(() => _status = signed);
      _showMsg('登录成功：${signed.nickname.isNotEmpty ? signed.nickname : '红果用户'}，正在同步云端数据…');
      await _handleSync();
    }
  }

  Future<void> _handleSync() async {
    setState(() => _busy = true);
    try {
      final res = await widget.core.syncAccount();
      if (!mounted) return;
      if (res != null) {
        widget.store.mergeCloudData(
          cloudHistory: res.history,
          cloudFavorites: res.favorites,
          cloudReservations: res.reservations,
        );
        setState(() => _status = res.status);
        final msg = res.warning.isNotEmpty
            ? '${res.message}（${res.warning}）'
            : (res.message.isNotEmpty ? res.message : '云端数据已同步');
        _showMsg(msg);
      } else {
        _showMsg('同步失败，请检查登录状态');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _handleLogout() async {
    setState(() => _busy = true);
    try {
      final next = await widget.core.logoutAccount();
      if (mounted) {
        setState(() => _status = next);
        _showMsg('已退出登录');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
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
                              Text(
                                _status.signedIn
                                    ? (_status.nickname.isNotEmpty ? _status.nickname : '红果用户')
                                    : '未登录 · 本机工作站',
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFFF5F5F7),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                                decoration: BoxDecoration(
                                  color: _status.signedIn ? const Color(0x182F9E66) : const Color(0x18FFFFFF),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(
                                    color: _status.signedIn ? const Color(0x406EE7A8) : const Color(0x28FFFFFF),
                                  ),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(
                                      Icons.circle,
                                      size: 6,
                                      color: _status.signedIn ? const Color(0xFF6EE7A8) : const Color(0xFFA1A1AA),
                                    ),
                                    const SizedBox(width: 5),
                                    Text(
                                      _status.signedIn ? '已连接红果账号' : '访客模式',
                                      style: TextStyle(
                                        fontSize: 11,
                                        color: _status.signedIn ? const Color(0xFF6EE7A8) : const Color(0xFFA1A1AA),
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 5),
                          Text(
                            _status.signedIn
                                ? 'ID ${_status.uidMasked} · ${_status.dpapiAvailable ? 'DPAPI 安全加密存储' : '仅本次运行有效'}'
                                : '扫码登录红果官方账号，开启跨端会话校验与同步',
                            style: const TextStyle(fontSize: 12, color: Color(0xFFA1A1AA)),
                          ),
                          if (_notice.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Text(_notice, style: const TextStyle(fontSize: 12, color: Color(0xFF6EE7A8))),
                          ],
                        ],
                      ),
                    ),
                    if (_status.signedIn) ...[
                      OutlinedButton.icon(
                        onPressed: _busy ? null : _handleSync,
                        icon: const Icon(Icons.sync_rounded, size: 15),
                        label: const Text('立即同步', style: TextStyle(fontSize: 12)),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFFF5F5F7),
                          side: const BorderSide(color: Color(0x22FFFFFF)),
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                          shape: const StadiumBorder(),
                        ),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton(
                        onPressed: _busy ? null : _handleLogout,
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFFF87171),
                          side: const BorderSide(color: Color(0x38F87171)),
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                          shape: const StadiumBorder(),
                        ),
                        child: const Text('退出', style: TextStyle(fontSize: 12)),
                      ),
                    ] else ...[
                      FilledButton.icon(
                        onPressed: _openQrDialog,
                        icon: const Icon(Icons.qr_code_2_rounded, size: 16),
                        label: const Text('扫码登录', style: TextStyle(fontSize: 12)),
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xFFC41E27),
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
                          shape: const StadiumBorder(),
                        ),
                      ),
                    ],
                    const SizedBox(width: 8),
                    OutlinedButton.icon(
                      onPressed: widget.onOpenSettings,
                      icon: const Icon(Icons.settings_outlined, size: 15),
                      label: const Text('设置', style: TextStyle(fontSize: 12)),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: const Color(0xFFF5F5F7),
                        side: const BorderSide(color: Color(0x22FFFFFF)),
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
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

class _QrLoginDialog extends StatefulWidget {
  final HongguoCoreClient core;
  const _QrLoginDialog({required this.core});

  @override
  State<_QrLoginDialog> createState() => _QrLoginDialogState();
}

class _QrLoginDialogState extends State<_QrLoginDialog> {
  bool _loading = true;
  bool _expired = false;
  String _error = '';
  String _sessionId = '';
  String _imageDataUrl = '';
  String _hint = '请使用红果短剧 App 扫码登录';
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _startQr();
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> _startQr() async {
    _pollTimer?.cancel();
    setState(() {
      _loading = true;
      _expired = false;
      _error = '';
      _hint = '正在获取官方登录二维码…';
    });
    try {
      final res = await widget.core.startAccountQrLogin();
      if (!mounted) return;
      if (!res.success || res.sessionId.isEmpty || res.imageDataUrl.isEmpty) {
        setState(() {
          _loading = false;
          _error = res.error.isNotEmpty ? res.error : '获取二维码失败，请重试';
        });
        return;
      }
      setState(() {
        _loading = false;
        _sessionId = res.sessionId;
        _imageDataUrl = res.imageDataUrl;
        _hint = '请使用红果短剧 App 扫码并确认登录';
      });
      _pollTimer = Timer.periodic(const Duration(seconds: 2), (_) => _poll());
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '获取二维码失败：$e';
      });
    }
  }

  Future<void> _poll() async {
    if (_sessionId.isEmpty || !mounted) return;
    try {
      final res = await widget.core.pollAccountQrLogin(_sessionId);
      if (!mounted) return;
      if (res.status == 'signed-in' && res.account != null) {
        _pollTimer?.cancel();
        Navigator.pop(context, res.account);
      } else if (res.status == 'expired') {
        _pollTimer?.cancel();
        setState(() {
          _expired = true;
          _hint = '二维码已过期，请点击刷新';
        });
      }
    } catch (_) {}
  }

  Widget _buildQrImage() {
    final idx = _imageDataUrl.indexOf('base64,');
    if (idx < 0) return const SizedBox.shrink();
    try {
      final bytes = base64Decode(_imageDataUrl.substring(idx + 7));
      return Image.memory(bytes, width: 196, height: 196, fit: BoxFit.contain);
    } catch (_) {
      return const Text('二维码解码失败', style: TextStyle(fontSize: 12, color: Color(0xFFF87171)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: const Color(0xFF141418),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: const BorderSide(color: Color(0x1FFFFFFF)),
      ),
      title: Row(
        children: [
          const Text('扫码登录红果账号', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7))),
          const Spacer(),
          IconButton(
            onPressed: () => Navigator.pop(context),
            icon: const Icon(Icons.close_rounded, size: 18, color: Color(0xFFA1A1AA)),
            visualDensity: VisualDensity.compact,
          ),
        ],
      ),
      content: SizedBox(
        width: 280,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 216,
              height: 216,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
              ),
              alignment: Alignment.center,
              child: _loading
                  ? const CircularProgressIndicator(color: Color(0xFFC41E27), strokeWidth: 2.2)
                  : _error.isNotEmpty
                      ? Text(_error, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, color: Color(0xFFB91C1C)))
                      : Stack(
                          alignment: Alignment.center,
                          children: [
                            _buildQrImage(),
                            if (_expired)
                              Container(
                                color: const Color(0xDDFFFFFF),
                                alignment: Alignment.center,
                                child: FilledButton(
                                  onPressed: _startQr,
                                  style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC41E27)),
                                  child: const Text('刷新二维码', style: TextStyle(fontSize: 12)),
                                ),
                              ),
                          ],
                        ),
            ),
            const SizedBox(height: 14),
            Text(_hint, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12.5, color: Color(0xFFA1A1AA))),
            if (_error.isNotEmpty) ...[
              const SizedBox(height: 10),
              OutlinedButton(onPressed: _startQr, child: const Text('重试', style: TextStyle(fontSize: 12))),
            ],
          ],
        ),
      ),
    );
  }
}
