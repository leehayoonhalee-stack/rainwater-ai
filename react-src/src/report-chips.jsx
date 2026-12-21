import { createRoot } from 'react-dom/client';
import JellyRadio from './JellyRadio.jsx';

/** 리포트 화면 칩: items=[{value,label}], value, onChange(value). 반환: {update(props), destroy()} */
export function mountChips(host, props) {
  const root = createRoot(host);
  const draw = (p) =>
    root.render(
      <JellyRadio
        items={p.items}
        value={p.value}
        onChange={p.onChange}
        ariaLabel={p.ariaLabel}
        chipColor="#f1f3fa"
        activeColor="#2639ed"
        textColor="#282f48"
        activeTextColor="#ffffff"
        size="md"
        radius={18}
        gap={8}
      />
    );
  draw(props);
  return { update: draw, destroy: () => root.unmount() };
}
