// 集中图标映射：把 Material Symbols 名称映射到 lucide-react 组件。
// 用法：<Msi className="text-[18px] is-filled">play_arrow</Msi>（className 内的 material 标记会被自动剔除）。
import React from 'react';
import {
  Play, Pause, Check, Plus, Minus, Search, X,
  ChevronRight, ChevronLeft, ChevronUp, ChevronDown, ArrowLeft, ArrowRight,
  VideoOff, ThumbsUp, MessageSquare, SlidersHorizontal, Dices, RefreshCw, ExternalLink, Bell,
  PictureInPicture, Heart, HeartCrack, Bookmark, SkipBack, SkipForward, VolumeX, Volume1, Volume2,
  Captions, MoreHorizontal, AudioLines, Activity, Maximize, Minimize, FastForward,
  LayoutGrid, List, ListVideo, Repeat, Star, Film, Square, Sparkles, Compass, Flame, History, User, Settings, Gauge,
  Clapperboard, BarChart3, Leaf, Apple, Lock, Unlock, Download, Share2, Eye, EyeOff,
} from 'lucide-react';

const MAP = {
  play_arrow: Play, pause: Pause, check: Check, add: Plus, remove: Minus,
  search: Search, close: X, chevron_right: ChevronRight, chevron_left: ChevronLeft,
  keyboard_arrow_up: ChevronUp, keyboard_arrow_down: ChevronDown, expand_less: ChevronUp, expand_more: ChevronDown,
  arrow_back: ArrowLeft, arrow_forward: ArrowRight,
  movie: Film, movie_off: VideoOff,
  thumb_up: ThumbsUp, comment: MessageSquare,
  tune: SlidersHorizontal, casino: Dices, refresh: RefreshCw, open_in_new: ExternalLink,
  notifications: Bell, picture_in_picture_alt: PictureInPicture,
  favorite: Heart, heart_broken: HeartCrack, bookmark: Bookmark,
  skip_previous: SkipBack, skip_next: SkipForward, volume_off: VolumeX, volume_down: Volume1, volume_up: Volume2,
  subtitles: Captions, more_horiz: MoreHorizontal, graphic_eq: AudioLines, monitoring: Activity,
  video_library: ListVideo, repeat: Repeat,
  fullscreen: Maximize, fullscreen_exit: Minimize, fast_forward: FastForward,
  grid_view: LayoutGrid, format_list_bulleted: List, star: Star, crop_square: Square,
  recommend: Sparkles, explore: Compass, local_fire_department: Flame, history: History, person: User, settings: Settings, speed: Gauge,
  movie_filter: Clapperboard, leaderboard: BarChart3, new_releases: Sparkles,
  lock: Lock, lock_open: Unlock, download: Download, share: Share2,
  visibility: Eye, visibility_off: EyeOff,
  eco: Leaf, nutrition: Apple,
};

export function Msi({ className = '', style, children, size, strokeWidth = 1.75, ...rest }) {
  const name = typeof children === 'string' ? children.trim() : '';
  const Ico = MAP[name] || Activity;
  const m = /text-\[(\d+(?:\.\d+)?)px\]/.exec(className);
  const px = size != null ? size : (m ? Number(m[1]) : 20);
  const fvs = style && style.fontVariationSettings;
  const filled = /\bis-filled\b/.test(className) || (typeof fvs === 'string' && /FILL'\s*1/.test(fvs));
  const clean = className
    .replace(/\bmaterial-symbols-outlined\b/g, '')
    .replace(/\bis-filled\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return <Ico width={px} height={px} strokeWidth={strokeWidth} fill={filled ? 'currentColor' : 'none'} className={clean} style={style} aria-hidden="true" {...rest} />;
}

export default Msi;
