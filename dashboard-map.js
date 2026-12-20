// 예상 대시보드에만 적용하는 서울 범위·자료 없는 구 안내.
import { RegionMap } from './map.js';
import { el } from './ui.js';
import { SD_SGG } from './data.js';

export class DashboardMap extends RegionMap {
  constructor(root, opts) {
    super(root, opts);
    this.noDataCard = el('section', 'dh-no-data');
    this.noDataCard.hidden = true;
    this.noDataCard.setAttribute('aria-label', '시범 자료 범위');
    this.noDataName = el('b');
    const go = el('button', 'dh-b', '성동구 보기'); go.type = 'button';
    go.addEventListener('click', () => this.go(['11', SD_SGG]));
    const close = el('button', 'dh-b dh-quiet', '닫기'); close.type = 'button';
    close.addEventListener('click', () => this.hideNoData(true));
    this.noDataCard.append(this.noDataName, el('p', '', '시범 자료는 성동구만 포함 · 같은 구조로 다른 구로 넓힐 수 있음'), go, close);
    this.stage.appendChild(this.noDataCard);
    this.noDataPinned = false;
    // 마우스를 올렸을 때만 뜬 안내는 지도 밖으로 나가면 닫는다 (누른 경우에는 닫기 전까지 남긴다)
    this.svg.addEventListener('pointerleave', (e) => { if (!this.noDataCard.contains(e.relatedTarget)) this.hideNoData(false); });
  }
  hideNoData(force) {
    if (!force && this.noDataPinned) return;
    this.noDataCard.hidden = true; this.noDataPinned = false;
  }
  target() {
    // 서울의 25개 구 전체 경계에 맞춘다. 이후 크기 변경 때도 같은 범위를 쓴다.
    if (this.st?.level === 1 && this.st.sgg) return this.fit(this.st.sgg.bbox, 0.025);
    return super.target();
  }
  showNoData(code, pin) {
    if (!pin && this.noDataPinned) return;
    this.noDataName.textContent = this.st.sgg.byCode.get(String(code))?.name || '공개 시범 자료 없음';
    this.noDataCard.hidden = false;
    this.noDataPinned = !!pin;
  }
  activate(layer, code, event) {
    if (this.st?.level === 1 && layer === 'reg' && String(code) !== SD_SGG) {
      this.showNoData(code, true);
      return;
    }
    this.hideNoData(true);
    super.activate(layer, code, event);
  }
  onHover(event) {
    super.onHover(event);
    const path = event.target.closest?.('[data-code]');
    if (this.st?.level === 1 && path?.dataset.layer === 'reg' && path.dataset.code !== SD_SGG) this.showNoData(path.dataset.code, false);
    else this.hideNoData(false);
  }
}
