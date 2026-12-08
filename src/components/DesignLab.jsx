// Design Lab：B+C+D+F 工具箱样板（隔离页，仅在 location.hash === '#lab' 时挂载）
// B: @radix-ui 原语 + @headlessui；C: framer-motion；D: @radix-ui/colors + open-props；F: lucide-react
import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import * as Tooltip from '@radix-ui/react-tooltip';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Slider from '@radix-ui/react-slider';
import * as RSwitch from '@radix-ui/react-switch';
import { Switch as HSwitch } from '@headlessui/react';
import autoAnimate from '@formkit/auto-animate';
import {
  Play, Pause, Heart, Volume2, Maximize, Settings, Search,
  SkipBack, SkipForward, MoreHorizontal, Check, X, Plus, Sparkles, Zap, Trash2,
} from 'lucide-react';

import '@radix-ui/colors/tomato.css';
import '@radix-ui/colors/amber.css';
import '@radix-ui/colors/slate.css';
import 'open-props/open-props.min.css';
import './DesignLab.css';

const ICONS = [Play, Pause, Heart, Volume2, Maximize, Settings, Search, SkipBack, SkipForward, MoreHorizontal, Check, X, Plus, Sparkles, Zap, Trash2];

export default function DesignLab() {
  const [playing, setPlaying] = useState(false);
  const [panel, setPanel] = useState(true);
  const [headless, setHeadless] = useState(true);
  const [chips, setChips] = useState(['收藏', '稍后再看']);
  const listRef = useRef(null);

  useEffect(() => { if (listRef.current) autoAnimate(listRef.current); }, []);

  const addChip = () => setChips(c => [...c, `标签 ${c.length + 1}`]);
  const removeChip = i => setChips(c => c.filter((_, idx) => idx !== i));

  return (
    <div className="dl">
      <header className="dl-head">
        <h1>Design Lab · 工具箱样板</h1>
        <p>B=radix/headless · C=framer-motion · D=radix-colors/open-props · F=lucide-react。移除 URL 的 <code>#lab</code> 即回到正式应用。</p>
      </header>

      {/* F: lucide-react 图标 */}
      <section className="dl-sec">
        <h2>F · lucide-react 图标</h2>
        <div className="dl-icons">
          {ICONS.map((Ico, i) => <span key={i} className="dl-icon"><Ico size={20} strokeWidth={1.75} /></span>)}
        </div>
      </section>

      {/* C: framer-motion 按钮按压 + 面板 */}
      <section className="dl-sec">
        <h2>C · framer-motion 动效</h2>
        <div className="dl-row">
          <motion.button className="dl-play" whileTap={{ scale: 0.94 }} whileHover={{ y: -1 }}
            onClick={() => setPlaying(p => !p)}>
            {playing ? <Pause size={20} /> : <Play size={20} />}
          </motion.button>
          <motion.button className="dl-btn" whileTap={{ scale: 0.97 }} onClick={() => setPanel(p => !p)}>
            {panel ? '收起面板' : '展开面板'}
          </motion.button>
        </div>
        <AnimatePresence initial={false}>
          {panel && (
            <motion.div className="dl-panel"
              initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}>
              <div className="dl-panel-inner">弹簧/缓动过的进入退出。帧率友好，仅动 transform/opacity。</div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* B: radix 原语 */}
      <section className="dl-sec">
        <h2>B · @radix-ui 原语</h2>
        <div className="dl-row">
          <Tooltip.Provider delayDuration={150}>
            <Tooltip.Root>
              <Tooltip.Trigger asChild><button className="dl-btn"><Heart size={18} /> 悬停提示</button></Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content className="dl-tip" sideOffset={6}>无障碍 tooltip（键盘可达）</Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          </Tooltip.Provider>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><button className="dl-btn"><MoreHorizontal size={18} /> 下拉菜单</button></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="dl-menu" sideOffset={6}>
                <DropdownMenu.Item className="dl-menu-item">清晰度 · 1080P</DropdownMenu.Item>
                <DropdownMenu.Item className="dl-menu-item">倍速 · 1.25×</DropdownMenu.Item>
                <DropdownMenu.Item className="dl-menu-item">画面模式 · 适应窗口</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <div className="dl-sliderwrap">
            <Volume2 size={18} />
            <Slider.Root className="dl-slider" defaultValue={[62]} max={100} step={1} aria-label="音量">
              <Slider.Track className="dl-slider-track"><Slider.Range className="dl-slider-range" /></Slider.Track>
              <Slider.Thumb className="dl-slider-thumb" />
            </Slider.Root>
          </div>

          <label className="dl-switchrow">
            <RSwitch.Root className="dl-switch" defaultChecked><RSwitch.Thumb className="dl-switch-thumb" /></RSwitch.Root>
            <span>radix 开关</span>
          </label>
        </div>

        <div className="dl-row">
          <HSwitch checked={headless} onChange={setHeadless}
            className={`dl-hswitch ${headless ? 'is-on' : ''}`}>
            <span className={`dl-hswitch-thumb ${headless ? 'is-on' : ''}`} />
          </HSwitch>
          <span>@headlessui 开关：{headless ? '开' : '关'}</span>
        </div>
      </section>

      {/* D + auto-animate：色彩令牌 + 列表增删动效 */}
      <section className="dl-sec">
        <h2>D · radix-colors / open-props 令牌 + auto-animate</h2>
        <div className="dl-swatches">
          {[9, 10, 11].map(n => (
            <React.Fragment key={n}>
              <span className="dl-swatch" style={{ background: `var(--tomato-${n})` }} />
              <span className="dl-swatch" style={{ background: `var(--amber-${n})` }} />
              <span className="dl-swatch" style={{ background: `var(--slate-${n})` }} />
            </React.Fragment>
          ))}
        </div>
        <div className="dl-row">
          <button className="dl-btn" onClick={addChip}><Plus size={16} /> 加标签</button>
          <div className="dl-chips" ref={listRef}>
            {chips.map((c, i) => (
              <span key={c} className="dl-chip">{c}
                <button aria-label="移除" onClick={() => removeChip(i)}><X size={13} /></button>
              </span>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
