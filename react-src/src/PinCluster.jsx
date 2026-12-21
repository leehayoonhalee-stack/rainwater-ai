'use client';
import { useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Location01Icon, Cancel01Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import './PinCluster.css';

const symbol = p => p.icon ?? <HugeiconsIcon icon={Location01Icon} size={18} />;
const paint = p => p.color ?? '#96c5ff';

/**
 * 붙여 넣은 PinCluster 를 지도 마커로 옮긴 것. 동작은 같다:
 *  접힌 상태 = 겹친 원 3개 + 개수 · 누르면 핀이 방사형으로 펼쳐짐 · 7개 초과 시 '더 보기' · 방향키/Home/End/Esc
 *  달라진 점: 카드·거리 지도는 빼고(지도는 부모), 상세 카드는 부모(지도)가 그린다 → onPeek(pin|null)
 */
export default function PinCluster({
  pins,
  value,
  onChange,
  open,
  defaultOpen = false,
  onOpenChange,
  onPeek,
  radius = 74,
  pinSize = 38,
  rotation = 0,
  stagger = 0.024,
  bounce = 0.2,
  surfaceColor = '#19191b',
  inkColor = '#fafafa',
  showLines = true,
  disabled = false,
  ariaLabel = '근처 장소'
}) {
  const uid = useId();
  const trigger = useRef(null);
  const [expanded, setExpanded] = useState(defaultOpen);
  const [peek, setPeekState] = useState(null);
  const [page, setPage] = useState(0);
  const reduced = useReducedMotion();
  const active = open ?? expanded;
  const selected = value;
  const chosen = pins.find(p => p.id === selected);
  const stack = chosen ? [chosen, ...pins.filter(pin => pin.id !== selected)] : pins;
  const size = Math.min(7, pins.length);
  const pages = Math.ceil(pins.length / 7);
  const start = pages > 1 ? (page % pages) * 7 : 0;
  const visible = pins.slice(start, start + size);
  const preview = visible.find(p => p.id === peek) ?? visible.find(p => p.id === selected);
  const spring = reduced ? { duration: 0 } : { type: 'spring', duration: 0.42, bounce };
  const setPeek = id => {
    setPeekState(id);
    onPeek?.(id == null ? null : pins.find(p => p.id === id) ?? null);
  };
  const shift = next => {
    if (disabled || next === active) return;
    setPeek(null);
    if (open === undefined) setExpanded(next);
    onOpenChange?.(next);
    if (!next) trigger.current?.focus({ preventScroll: true });
  };
  const keyDown = e => {
    if (disabled || !active) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      shift(false);
      return;
    }
    const buttons = Array.from(e.currentTarget.querySelectorAll('button[data-place]'));
    const current = buttons.indexOf(e.target);
    const next = {
      ArrowRight: current + 1,
      ArrowDown: current + 1,
      ArrowLeft: current <= 0 ? buttons.length - 1 : current - 1,
      ArrowUp: current <= 0 ? buttons.length - 1 : current - 1,
      Home: 0,
      End: buttons.length - 1
    };
    if (!Object.prototype.hasOwnProperty.call(next, e.key)) return;
    e.preventDefault();
    buttons[next[e.key] % buttons.length]?.focus();
  };
  return (
    <div className="pin-marker" role="group" aria-label={ariaLabel} onKeyDown={keyDown} style={{ color: inkColor, opacity: disabled ? 0.55 : 1 }} data-preview={preview?.id}>
      <div className="pin-orbit">
        <motion.button
          type="button"
          className="pin-trigger"
          disabled={disabled}
          aria-label={active ? '장소 닫기' : `장소 ${pins.length}곳 펼치기`}
          aria-expanded={active}
          aria-controls={uid}
          ref={trigger}
          onClick={e => {
            e.stopPropagation();
            shift(!active);
          }}
          initial={false}
          animate={{ width: active ? 32 : 68 + Math.min(3, pins.length) * 17, height: active ? 32 : 46 }}
          whileTap={disabled || reduced ? undefined : { scale: 0.93 }}
          transition={spring}
          style={{ background: surfaceColor }}
        >
          <AnimatePresence initial={false}>
            {active ? (
              <motion.span
                className="pin-content"
                key="close"
                initial={{ opacity: 0, rotate: reduced ? 0 : -45 }}
                animate={{ opacity: 1, rotate: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduced ? 0 : 0.14 }}
              >
                <HugeiconsIcon icon={Cancel01Icon} size={17} strokeWidth={2} />
              </motion.span>
            ) : (
              <motion.span
                className="pin-content"
                key="count"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduced ? 0 : 0.14 }}
              >
                <span className="pin-stack">
                  {stack.slice(0, 3).map(p => (
                    <span className="pin-disc" key={p.id} style={{ background: paint(p), boxShadow: `0 0 0 2px ${surfaceColor}` }}>
                      {symbol(p)}
                    </span>
                  ))}
                </span>
                <span className="pin-count">{pins.length}</span>
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
        <div id={uid}>
          {visible.map((pin, i) => {
            const angle = ((rotation - 90) / 180) * Math.PI + (i * Math.PI * 2) / visible.length;
            const x = Math.cos(angle) * radius;
            const y = Math.sin(angle) * radius;
            const hot = preview?.id === pin.id;
            const isChosen = selected === pin.id;
            const transition = { ...spring, delay: active && !reduced ? stagger * i : 0 };
            return (
              <div key={pin.id}>
                {showLines && (
                  <motion.span
                    className="pin-arm"
                    aria-hidden="true"
                    style={{ width: radius, rotate: `${angle}rad`, background: surfaceColor }}
                    initial={false}
                    animate={{ scaleX: active ? 1 : 0, opacity: active ? (hot ? 1 : 0.58) : 0 }}
                    transition={transition}
                  />
                )}
                <motion.button
                  type="button"
                  data-place={pin.id}
                  className="pin-point"
                  aria-label={pin.title}
                  aria-pressed={isChosen}
                  aria-hidden={!active}
                  disabled={disabled || !active}
                  initial={false}
                  animate={{ x: active ? x : 0, y: active ? y : 0, opacity: active ? 1 : 0, scale: !active ? 0.5 : hot ? 1.13 : 1 }}
                  transition={{ ...transition, scale: spring }}
                  whileTap={reduced || disabled ? undefined : { scale: 0.94 }}
                  style={{ background: paint(pin), width: pinSize, height: pinSize, pointerEvents: active ? 'auto' : 'none', zIndex: hot ? 3 : 2 }}
                  onPointerEnter={e => {
                    if (!disabled && e.pointerType !== 'touch') setPeek(pin.id);
                  }}
                  onPointerLeave={() => setPeek(null)}
                  onFocus={() => setPeek(pin.id)}
                  onBlur={() => setPeek(null)}
                  onClick={e => {
                    e.stopPropagation();
                    onChange?.(pin.id);
                    setPeek(pin.id);
                  }}
                >
                  {symbol(pin)}
                  {isChosen && (
                    <span className="pin-check" style={{ background: surfaceColor, color: inkColor }}>
                      <HugeiconsIcon icon={Tick02Icon} size={12} strokeWidth={2.5} />
                    </span>
                  )}
                </motion.button>
              </div>
            );
          })}
        </div>
      </div>
      {active && pages > 1 && (
        <button
          type="button"
          className="pin-next"
          style={{ background: surfaceColor, position: 'absolute', top: radius + 34, left: -36, width: 72, textAlign: 'center' }}
          disabled={disabled}
          onClick={e => {
            e.stopPropagation();
            setPage((page + 1) % pages);
            setPeek(null);
          }}
        >
          더 보기
        </button>
      )}
    </div>
  );
}
