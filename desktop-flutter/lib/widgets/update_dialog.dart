import 'package:flutter/material.dart';
import '../services/app_updater.dart';
import '../theme/app_theme.dart';

/// 发现新版本时的统一更新弹窗
class UpdateDialog extends StatefulWidget {
  final UpdateInfo info;
  final ValueChanged<String>? onSkipVersion;
  final Future<void> Function()? onInstallReady;

  const UpdateDialog({
    super.key,
    required this.info,
    this.onSkipVersion,
    this.onInstallReady,
  });

  static Future<void> show(
    BuildContext context,
    UpdateInfo info, {
    ValueChanged<String>? onSkipVersion,
    Future<void> Function()? onInstallReady,
  }) {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => UpdateDialog(
        info: info,
        onSkipVersion: onSkipVersion,
        onInstallReady: onInstallReady,
      ),
    );
  }

  @override
  State<UpdateDialog> createState() => _UpdateDialogState();
}

class _UpdateDialogState extends State<UpdateDialog> {
  bool _downloading = false;
  double _progress = 0;
  String _status = '';
  String _error = '';

  Future<void> _startUpdate() async {
    if (_downloading) return;
    setState(() {
      _downloading = true;
      _progress = 0;
      _error = '';
      _status = '准备下载…';
    });
    try {
      final path = await AppUpdater.downloadAndVerify(
        widget.info,
        onProgress: (p, s) {
          if (!mounted) return;
          setState(() {
            _progress = p;
            _status = s;
          });
        },
      );
      await AppUpdater.launchInstaller(path);
      if (mounted) {
        Navigator.of(context).pop();
      }
      if (widget.onInstallReady != null) {
        await widget.onInstallReady!();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _downloading = false;
        _error = '$e'.replaceFirst('Bad state: ', '').replaceFirst('HttpException: ', '');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.appPalette;
    final info = widget.info;
    final notes = info.notes.isNotEmpty ? info.notes : '包含体验优化与问题修复。';

    return Dialog(
      backgroundColor: p.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: p.borderStrong),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 460),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 22, 24, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: p.accentSoft,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Icon(Icons.system_update_alt_rounded, size: 18, color: p.accent),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '发现新版本',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                            color: p.textPrimary,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'v$kAppVersion  →  v${info.version}',
                          style: TextStyle(
                            fontSize: 12,
                            color: p.textSecondary,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (!_downloading)
                    IconButton(
                      onPressed: () => Navigator.of(context).pop(),
                      icon: Icon(Icons.close_rounded, size: 18, color: p.textMuted),
                      tooltip: '关闭',
                    ),
                ],
              ),
              const SizedBox(height: 16),
              Container(
                width: double.infinity,
                constraints: const BoxConstraints(maxHeight: 200),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: p.surfaceElevated,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: p.border),
                ),
                child: SingleChildScrollView(
                  child: Text(
                    notes,
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.55,
                      color: p.textSecondary,
                    ),
                  ),
                ),
              ),
              if (_downloading) ...[
                const SizedBox(height: 14),
                ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: _progress > 0 ? _progress : null,
                    minHeight: 6,
                    backgroundColor: p.surfaceElevated,
                    color: p.accent,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  _status,
                  style: TextStyle(fontSize: 11.5, color: p.textSecondary),
                ),
              ],
              if (_error.isNotEmpty) ...[
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: p.accentSoft,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    _error,
                    style: TextStyle(fontSize: 12, color: p.accent),
                  ),
                ),
              ],
              const SizedBox(height: 18),
              Row(
                children: [
                  if (!_downloading && widget.onSkipVersion != null)
                    TextButton(
                      onPressed: () {
                        widget.onSkipVersion!(info.version);
                        Navigator.of(context).pop();
                      },
                      style: TextButton.styleFrom(foregroundColor: p.textMuted),
                      child: const Text('跳过此版本', style: TextStyle(fontSize: 12)),
                    ),
                  const Spacer(),
                  if (!_downloading) ...[
                    TextButton(
                      onPressed: () => AppUpdater.openReleasePage(info.htmlUrl),
                      style: TextButton.styleFrom(foregroundColor: p.textSecondary),
                      child: const Text('网页下载', style: TextStyle(fontSize: 12)),
                    ),
                    const SizedBox(width: 6),
                    TextButton(
                      onPressed: () => Navigator.of(context).pop(),
                      style: TextButton.styleFrom(foregroundColor: p.textSecondary),
                      child: const Text('稍后', style: TextStyle(fontSize: 12)),
                    ),
                    const SizedBox(width: 6),
                  ],
                  if (info.canAutoInstall)
                    FilledButton(
                      onPressed: _downloading ? null : _startUpdate,
                      style: FilledButton.styleFrom(
                        backgroundColor: p.accent,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      child: Text(
                        _downloading
                            ? '更新中…'
                            : (_error.isNotEmpty ? '重试更新' : '立即更新'),
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500),
                      ),
                    )
                  else
                    FilledButton(
                      onPressed: () => AppUpdater.openReleasePage(info.htmlUrl),
                      style: FilledButton.styleFrom(
                        backgroundColor: p.accent,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      child: const Text('前往下载', style: TextStyle(fontSize: 12.5)),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
