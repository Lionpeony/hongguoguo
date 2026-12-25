import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import '../core_client.dart';

/// 离线下载队列面板（嵌入设置页「离线下载」分类）。
class DownloadsPage extends StatefulWidget {
  final HongguoCoreClient core;
  const DownloadsPage({super.key, required this.core});

  @override
  State<DownloadsPage> createState() => _DownloadsPageState();
}

class _DownloadsPageState extends State<DownloadsPage> {
  List<DownloadTaskItem> _items = const [];
  bool _loading = true;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _refresh();
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _refresh(silent: true));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _refresh({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final list = await widget.core.fetchDownloads();
      if (!mounted) return;
      setState(() {
        _items = list;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _fmtBytes(int bytes) {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  String _statusLabel(String s) => switch (s) {
        'queued' => '排队中',
        'downloading' => '下载中',
        'decrypting' => '解密中',
        'done' => '已完成',
        'cancelled' => '已取消',
        _ => '失败',
      };

  Color _statusColor(String s) => switch (s) {
        'done' => const Color(0xFF6EE7A8),
        'downloading' || 'decrypting' || 'queued' => const Color(0xFFD4A056),
        'failed' => const Color(0xFFF87171),
        _ => const Color(0xFFA1A1AA),
      };

  Future<void> _openFolder(String filePath) async {
    if (filePath.isEmpty) return;
    final dir = File(filePath).parent.path;
    if (Directory(dir).existsSync()) {
      await Process.run('explorer', [dir]);
    }
  }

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
          Row(
            children: [
              const Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('离线下载队列', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7))),
                  SizedBox(height: 2),
                  Text('默认保存至 %USERPROFILE%\\Videos\\HongguoDrama（自动流式解密 MP4）', style: TextStyle(fontSize: 11.5, color: Color(0xFF8E8E93))),
                ],
              ),
              const Spacer(),
              IconButton(
                onPressed: () => _refresh(),
                icon: const Icon(Icons.refresh_rounded, size: 17, color: Color(0xFFA1A1AA)),
                tooltip: '刷新队列',
              ),
            ],
          ),
          const SizedBox(height: 16),
          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Center(child: CircularProgressIndicator(color: Color(0xFFF5F5F7), strokeWidth: 2)),
            )
          else if (_items.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: Text('暂无下载任务，可在独立播放页点击「下载」将当前集加入队列。', style: TextStyle(fontSize: 12.5, color: Color(0xFF71717A))),
              ),
            )
          else
            ListView.separated(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              itemCount: _items.length,
              separatorBuilder: (_, __) => const Divider(color: Color(0x12FFFFFF), height: 20),
              itemBuilder: (_, i) {
                final t = _items[i];
                final active = t.status == 'queued' || t.status == 'downloading' || t.status == 'decrypting';
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${t.title} · 第 ${t.vidIndex.toString().padLeft(2, '0')} 集',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: Color(0xFFF5F5F7)),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          _statusLabel(t.status),
                          style: TextStyle(fontSize: 11.5, color: _statusColor(t.status), fontWeight: FontWeight.w600),
                        ),
                        if (active) ...[
                          const SizedBox(width: 6),
                          IconButton(
                            onPressed: () async {
                              await widget.core.cancelDownload(t.id);
                              _refresh(silent: true);
                            },
                            icon: const Icon(Icons.close_rounded, size: 16, color: Color(0xFFA1A1AA)),
                            tooltip: '取消下载',
                            visualDensity: VisualDensity.compact,
                          ),
                        ] else if (t.status == 'done' && t.filePath.isNotEmpty) ...[
                          const SizedBox(width: 6),
                          IconButton(
                            onPressed: () => _openFolder(t.filePath),
                            icon: const Icon(Icons.folder_open_rounded, size: 16, color: Color(0xFFD4D4D8)),
                            tooltip: '打开所在目录',
                            visualDensity: VisualDensity.compact,
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 6),
                    if (t.status == 'downloading' || t.status == 'decrypting') ...[
                      ClipRRect(
                        borderRadius: BorderRadius.circular(999),
                        child: LinearProgressIndicator(
                          value: t.totalBytes > 0 ? t.progress : null,
                          minHeight: 3.5,
                          backgroundColor: const Color(0x14FFFFFF),
                          color: const Color(0xFFC41E27),
                        ),
                      ),
                      const SizedBox(height: 4),
                    ],
                    Text(
                      [
                        t.quality.toUpperCase(),
                        if (t.totalBytes > 0) '${_fmtBytes(t.bytesDownloaded)} / ${_fmtBytes(t.totalBytes)}' else if (t.bytesDownloaded > 0) _fmtBytes(t.bytesDownloaded),
                        if (t.error.isNotEmpty) t.error,
                      ].join(' · '),
                      style: const TextStyle(fontSize: 11, color: Color(0xFF8E8E93)),
                    ),
                  ],
                );
              },
            ),
        ],
      ),
    );
  }
}
