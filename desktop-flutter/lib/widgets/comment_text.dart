import 'package:flutter/material.dart';
import 'emoji_map.dart';

/// 将红果评论正文中的 `[爱慕]`、`[送花]`、`[懂了]` 等官方表情标签：
/// 1. 有官网 8662 PNG 资源时直接渲染 16×16 图片表情（加载失败自动回退 Unicode Emoji）；
/// 2. 仅有 Unicode 映射时直接展示彩色 Emoji；
/// 3. 未知标签保留柔和低对比度微徽标。
class CommentRichText extends StatelessWidget {
  final String text;
  final TextStyle style;
  final int? maxLines;
  final TextOverflow overflow;

  const CommentRichText({
    super.key,
    required this.text,
    required this.style,
    this.maxLines,
    this.overflow = TextOverflow.clip,
  });

  @override
  Widget build(BuildContext context) {
    if (!text.contains('[')) {
      return Text(text, style: style, maxLines: maxLines, overflow: overflow);
    }
    final matches = kBracketEmojiPattern.allMatches(text);
    if (matches.isEmpty) {
      return Text(text, style: style, maxLines: maxLines, overflow: overflow);
    }
    final fontSize = style.fontSize ?? 13.0;
    final emojiSize = (fontSize * 1.25).clamp(15.0, 20.0);
    final spans = <InlineSpan>[];
    var lastEnd = 0;

    for (final m in matches) {
      if (m.start > lastEnd) {
        spans.add(TextSpan(text: text.substring(lastEnd, m.start), style: style));
      }
      final rawLabel = m.group(1) ?? '';
      final key = rawLabel.toLowerCase();
      final unicode = kDanmakuEmoji[key];
      final emojiId = kHongguoEmojiIds[key];

      if (emojiId != null && unicode != null) {
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 1),
              child: Image.network(
                hongguoEmojiUrl(emojiId),
                width: emojiSize,
                height: emojiSize,
                fit: BoxFit.contain,
                gaplessPlayback: true,
                errorBuilder: (_, _, _) => Text(
                  unicode,
                  style: style.copyWith(fontSize: emojiSize - 1, height: 1.0),
                ),
              ),
            ),
          ),
        );
      } else if (unicode != null) {
        spans.add(TextSpan(text: unicode, style: style.copyWith(fontSize: fontSize + 0.5)));
      } else {
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Container(
              margin: const EdgeInsets.symmetric(horizontal: 2),
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: const Color(0x16FFFFFF),
                borderRadius: BorderRadius.circular(5),
                border: Border.all(color: const Color(0x14FFFFFF)),
              ),
              child: Text(
                rawLabel,
                style: TextStyle(
                  fontSize: fontSize - 2.5,
                  height: 1.2,
                  color: const Color(0xB8E4DFD5),
                ),
              ),
            ),
          ),
        );
      }
      lastEnd = m.end;
    }

    if (lastEnd < text.length) {
      spans.add(TextSpan(text: text.substring(lastEnd), style: style));
    }
    return Text.rich(
      TextSpan(children: spans),
      maxLines: maxLines,
      overflow: overflow,
    );
  }
}
