import 'dart:async';
import 'package:flutter/material.dart';
import '../services/app_updater.dart';
import '../theme/app_theme.dart';

/// 发现新版本时的统一更新弹窗（与全局 [UpdateController] 实时同步，支持后台下载与退出安装）
class UpdateDialog extends StatelessWidget {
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
    UpdateController.instance.markBadgeRead();
    return showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (_) => UpdateDialog(
        info: info,
        onSkipVersion: onSkipVersion,
        onInstallReady: onInstallReady,
      ),
    );
  }

  Future<void> _installNow(BuildContext context) async {
    final ctrl = UpdateController.instance;
    final ok = await ctrl.launchReadyInstaller();
    if (!ok) return;
    if (context.mounted) {
      Navigator.of(context).pop();
    }
    if (onInstallReady != null) {
      await onInstallReady!();
    }
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = UpdateController.instance;
    final p = context.appPalette;
    final mandatory = info.isMandatoryFor(kAppVersion);
    final noteLines = AppUpdater.cleanReleaseNotes(info.notes);
    final displayNotes = noteLines.isNotEmpty ? noteLines : const <String>['包含体验优化与问题修复。'];
    final isPortable = ctrl.isPortable;

    return ListenableBuilder(
      listenable: ctrl,
      builder: (context, _) {
        final downloading = ctrl.isDownloading;
        final ready = ctrl.isReadyToInstall &&
            ctrl.availableUpdate?.version == info.version;
        final hasError = ctrl.phase == UpdatePhase.error && ctrl.error.isNotEmpty;
        final speedText = AppUpdater.formatSpeed(ctrl.speedBytesPerSec);
        final etaText = AppUpdater.formatEta(ctrl.eta);
        final metaParts = <String>[
          if (speedText.isNotEmpty) speedText,
          if (etaText.isNotEmpty) etaText,
        ];

        return Dialog(
          backgroundColor: p.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: BorderSide(color: p.borderStrong),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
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
                        child: Icon(
                          ready
                              ? Icons.check_circle_outline_rounded
                              : Icons.system_update_alt_rounded,
                          size: 18,
                          color: p.accent,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Text(
                                  ready ? '更新包已就绪' : '发现新版本',
                                  style: TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w600,
                                    color: p.textPrimary,
                                  ),
                                ),
                                if (mandatory) ...[
                                  const SizedBox(width: 8),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                      vertical: 2,
                                    ),
                                    decoration: BoxDecoration(
                                      color: p.accentSoft,
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: Text(
                                      '重要更新',
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w600,
                                        color: p.accent,
                                      ),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(
                              'v$kAppVersion  →  v${info.version}  ·  ${info.sourceChannel}',
                              style: TextStyle(
                                fontSize: 12,
                                color: p.textSecondary,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        onPressed: () => Navigator.of(context).pop(),
                        icon: Icon(Icons.close_rounded, size: 18, color: p.textMuted),
                        tooltip: downloading ? '后台下载' : '关闭',
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Container(
                    width: double.infinity,
                    constraints: const BoxConstraints(maxHeight: 190),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: p.surfaceElevated,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: p.border),
                    ),
                    child: SingleChildScrollView(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          for (var i = 0; i < displayNotes.length; i++)
                            Padding(
                              padding: EdgeInsets.only(bottom: i == displayNotes.length - 1 ? 0 : 6),
                              child: Text(
                                displayNotes[i],
                                style: TextStyle(
                                  fontSize: 12.5,
                                  height: 1.5,
                                  color: p.textSecondary,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  if (!downloading && !ready) ...[
                    const SizedBox(height: 6),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        onPressed: () => AppUpdater.openReleasePage(
                          isPortable && info.portableUrl != null
                              ? info.portableUrl!
                              : info.htmlUrl,
                        ),
                        style: TextButton.styleFrom(
                          foregroundColor: p.textMuted,
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          minimumSize: Size.zero,
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        icon: const Icon(Icons.open_in_new_rounded, size: 13),
                        label: Text(
                          isPortable && info.portableUrl != null ? '下载便携包' : '网页下载',
                          style: const TextStyle(fontSize: 11.5),
                        ),
                      ),
                    ),
                  ],
                  if (isPortable) ...[
                    const SizedBox(height: 10),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                      decoration: BoxDecoration(
                        color: p.surfaceElevated,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: p.borderStrong),
                      ),
                      child: Row(
                        children: [
                          Icon(Icons.folder_zip_outlined, size: 15, color: p.textSecondary),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '检测到当前为绿色便携版，建议直接下载 Portable.zip 覆盖解压，避免安装出两份程序。',
                              style: TextStyle(fontSize: 11.5, color: p.textSecondary, height: 1.35),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                  if (downloading) ...[
                    const SizedBox(height: 14),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        value: ctrl.progress > 0 ? ctrl.progress : null,
                        minHeight: 6,
                        backgroundColor: p.surfaceElevated,
                        color: p.accent,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            ctrl.statusText,
                            style: TextStyle(fontSize: 11.5, color: p.textSecondary),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        if (metaParts.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Text(
                            metaParts.join(' · '),
                            style: TextStyle(
                              fontSize: 11,
                              color: p.textMuted,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                  if (ready) ...[
                    const SizedBox(height: 12),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      decoration: BoxDecoration(
                        color: p.surfaceElevated,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: p.border),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '下次关闭软件时自动安装',
                              style: TextStyle(fontSize: 12, color: p.textPrimary),
                            ),
                          ),
                          Switch(
                            value: ctrl.installOnExit,
                            activeThumbColor: Colors.white,
                            activeTrackColor: p.accent,
                            onChanged: ctrl.setInstallOnExit,
                          ),
                        ],
                      ),
                    ),
                  ],
                  if (hasError) ...[
                    const SizedBox(height: 12),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                      decoration: BoxDecoration(
                        color: p.accentSoft,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        ctrl.error,
                        style: TextStyle(fontSize: 12, color: p.accent, height: 1.4),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      if (!downloading && !ready)
                        TextButton(
                          onPressed: () {
                            onSkipVersion?.call(info.version);
                            ctrl.skipVersion(info.version);
                            Navigator.of(context).pop();
                          },
                          style: TextButton.styleFrom(foregroundColor: p.textMuted),
                          child: const Text('忽略本次更新', style: TextStyle(fontSize: 12)),
                        )
                      else if (downloading)
                        TextButton(
                          onPressed: ctrl.cancelDownload,
                          style: TextButton.styleFrom(foregroundColor: p.textMuted),
                          child: const Text('取消下载', style: TextStyle(fontSize: 12)),
                        ),
                      const Spacer(),
                      if (downloading)
                        FilledButton(
                          onPressed: () => Navigator.of(context).pop(),
                          style: FilledButton.styleFrom(
                            backgroundColor: p.surfaceElevated,
                            foregroundColor: p.textPrimary,
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8),
                            ),
                          ),
                          child: const Text('后台下载', style: TextStyle(fontSize: 12.5)),
                        )
                      else if (ready) ...[
                        TextButton(
                          onPressed: () => Navigator.of(context).pop(),
                          style: TextButton.styleFrom(foregroundColor: p.textSecondary),
                          child: const Text('下次更新', style: TextStyle(fontSize: 12)),
                        ),
                        const SizedBox(width: 6),
                        FilledButton(
                          onPressed: () => unawaited(_installNow(context)),
                          style: FilledButton.styleFrom(
                            backgroundColor: p.accent,
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8),
                            ),
                          ),
                          child: const Text(
                            '立即重启安装',
                            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500),
                          ),
                        ),
                      ] else ...[
                        TextButton(
                          onPressed: () => Navigator.of(context).pop(),
                          style: TextButton.styleFrom(foregroundColor: p.textSecondary),
                          child: const Text('下次更新', style: TextStyle(fontSize: 12)),
                        ),
                        const SizedBox(width: 8),
                        if (info.canAutoInstall && !isPortable)
                          FilledButton(
                            onPressed: () => unawaited(ctrl.startDownload()),
                            style: FilledButton.styleFrom(
                              backgroundColor: p.accent,
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            child: Text(
                              hasError ? '重试更新' : '立即更新',
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500),
                            ),
                          )
                        else
                          FilledButton(
                            onPressed: () => AppUpdater.openReleasePage(
                              isPortable && info.portableUrl != null
                                  ? info.portableUrl!
                                  : info.htmlUrl,
                            ),
                            style: FilledButton.styleFrom(
                              backgroundColor: p.accent,
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            child: Text(
                              isPortable && info.portableUrl != null ? '前往下载便携包' : '前往下载',
                              style: const TextStyle(fontSize: 12.5),
                            ),
                          ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
