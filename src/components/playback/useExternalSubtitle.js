import { useCallback, useEffect, useRef, useState } from 'react';
import { parseSubtitleCues } from './subtitleTracks.mjs';

export default function useExternalSubtitle(resetKey = '') {
  const [subtitle, setSubtitle] = useState(null); // { name, cues }
  const [enabled, setEnabled] = useState(true);
  const inputRef = useRef(null);

  useEffect(() => {
    setSubtitle(null);
    setEnabled(true);
  }, [resetKey]);

  const loadFile = useCallback(async (file) => {
    if (!file) return { ok: false, error: '未选择字幕文件' };
    try {
      const text = await file.text();
      const cues = parseSubtitleCues(text);
      if (!cues.length) {
        return { ok: false, error: '未识别到有效 SRT/VTT 字幕条目' };
      }
      setSubtitle({ name: file.name || '外挂字幕', cues });
      setEnabled(true);
      return { ok: true, name: file.name, count: cues.length };
    } catch {
      return { ok: false, error: '读取字幕文件失败' };
    }
  }, []);

  const openPicker = useCallback(() => {
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.click();
    }
  }, []);

  const toggle = useCallback(() => {
    if (!subtitle) {
      openPicker();
      return;
    }
    setEnabled((v) => !v);
  }, [subtitle, openPicker]);

  const clear = useCallback(() => {
    setSubtitle(null);
    setEnabled(true);
  }, []);

  return {
    subtitle,
    hasSubtitle: Boolean(subtitle?.cues?.length),
    enabled: Boolean(subtitle?.cues?.length) && enabled,
    cues: Boolean(subtitle?.cues?.length) && enabled ? subtitle.cues : null,
    inputRef,
    loadFile,
    openPicker,
    toggle,
    clear,
  };
}
