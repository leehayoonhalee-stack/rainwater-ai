import { createRoot } from 'react-dom/client';
import HomeMap from './HomeMap.jsx';

/** 홈 지도. props: {geo, pins, onPhoto, labels}. 반환 {update(props), destroy()} */
export function mountHomeMap(host, props) {
  const root = createRoot(host);
  root.render(<HomeMap {...props} />);
  return { update: (p) => root.render(<HomeMap {...p} />), destroy: () => root.unmount() };
}
