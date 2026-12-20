// 서울 25개 구를 모두 탐색한다. 자료 유무는 dashboard.js의 실제 집계로만 표시한다.
import { RegionMap } from './map.js';

export class DashboardMap extends RegionMap {
  target() {
    if (this.st?.level === 1 && this.st.sgg) return this.fit(this.st.sgg.bbox, 0.045);
    return super.target();
  }
}
