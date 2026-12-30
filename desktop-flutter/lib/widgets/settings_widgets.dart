import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// 设置页通用开关行。
class SettingsSwitchRow extends StatelessWidget {
  final String title;
  final String subtitle;
  final bool value;
  final ValueChanged<bool> onChanged;

  const SettingsSwitchRow({
    super.key,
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

/// 设置页通用分区卡片容器。
class SettingsPanel extends StatelessWidget {
  final String title;
  final String subtitle;
  final Widget child;

  const SettingsPanel({
    super.key,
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
          Text(
            title,
            style: TextStyle(
              fontSize: 14.5,
              fontWeight: FontWeight.w600,
              color: p.textPrimary,
            ),
          ),
          const SizedBox(height: 4),
          Text(subtitle, style: TextStyle(fontSize: 12, color: p.textMuted)),
          const SizedBox(height: 16),
          child,
        ],
      ),
    );
  }
}

/// 设置页通用只读键值对行。
class SettingsKV extends StatelessWidget {
  final String k;
  final String v;
  const SettingsKV(this.k, this.v, {super.key});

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
