// 관제 작업 기록 백업 · 복원 (JSON 파일). 서버 없이 이 기기 기록을 다른 곳에 보관하거나 옮길 때 쓴다.
//  - 내보내기: 지금 점검 주기 + 보관한 주기 전체. 신고인 정보는 처음부터 없다 (주소·상태·차량·시각만).
//  - 복원: 파일을 고른 뒤 검사(ops-state.js checkBackup)하고, 바뀌는 내용을 미리 보여 준 다음 확인을 받는다.
//    합치기 = 장소마다 더 최근 기록을 남김(지우지 않음) · 교체 = 지금 기록을 파일 내용으로 바꿈.
import { el } from './ui.js';
import { exportData, checkBackup, applyBackup, mergePlan, mergeBackup, work } from './ops-state.js';
import { modal, toast } from './ops-ui.js';

const pad = (n) => String(n).padStart(2, '0');
const stampName = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
const dt = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** JSON 파일로 내려받기. 반환: 파일 이름 */
export function downloadBackup() {
  const name = `달빗_관제기록_${stampName()}.json`;
  const blob = new Blob([JSON.stringify(exportData(), null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a'); a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  work.markBackup();
  toast(`작업 기록을 ${name} 파일로 내보냈습니다`);
  return name;
}

/** 파일 고르기 → 검사 → 미리보기 → 확인하면 덮어쓰기 */
export function restoreBackup() {
  const inp = el('input'); inp.type = 'file'; inp.accept = 'application/json,.json'; inp.style.display = 'none';
  document.body.appendChild(inp);
  // 파일 대화상자를 취소해도 숨은 입력을 남기지 않는다
  inp.addEventListener('cancel', () => inp.remove(), { once: true });
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; inp.remove();
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { await modal({ title: '복원할 수 없음', body: '파일이 너무 큽니다 (2MB 넘음).' }); return; }
    let obj = null;
    try { obj = JSON.parse(await f.text()); } catch { await modal({ title: '복원할 수 없음', body: 'JSON 파일을 읽지 못했습니다.' }); return; }
    const c = checkBackup(obj);
    if (!c.ok) { await modal({ title: '복원할 수 없음', body: c.error }); return; }
    const now = work.counts();
    const P = c.preview;
    const tb = el('table', 'o-dlg-tbl');
    const row = (k, a, b) => { const tr = el('tr'); tr.appendChild(el('th', '', k)); tr.appendChild(el('td', '', a)); tr.appendChild(el('td', 'to', b)); tb.appendChild(tr); };
    const hr = el('tr'); for (const t of ['', '지금 기록', '파일 내용']) hr.appendChild(el('th', '', t)); tb.appendChild(hr);
    row('이번 주기 시작', work.start() ? dt(work.start()) : '—', P.start ? dt(P.start) : '—');
    row('점검 배정', `${now.assigned}곳`, `${P.current.assigned}곳`);
    row('점검 완료', `${now.done}곳`, `${P.current.done}곳`);
    row('현장 메모', `${work.noteCount()}곳`, `${P.notes}곳`);
    row('보관한 주기', `${work.cycles().length}개`, `${P.cycles}개`);
    const body = [el('p', '', `${f.name} · 내보낸 시각 ${P.exportedAt ? dt(P.exportedAt) : '—'}`), tb];
    if (P.dropped) body.push(el('p', 'o-dlg-warn', `형식이 맞지 않는 항목 ${P.dropped}개는 빼고 복원합니다.`));
    if (P.droppedCycles) body.push(el('p', 'o-dlg-warn', `형식이 맞지 않는 보관 주기 ${P.droppedCycles}개는 빼고 복원합니다.`));
    if (P.over) body.push(el('p', 'o-dlg-warn', `보관 주기는 최근 ${P.cycles}개까지만 복원합니다 (${P.over}개 제외).`));
    // 합치기 미리보기 (한 줄): 장소마다 더 최근 기록을 남긴다
    const m = mergePlan(c);
    const mp = el('p', 'o-mergep');
    mp.appendChild(el('b', '', '합치기'));
    if (m.blocked) mp.append(` 불가 · 보관 주기가 500개를 ${m.over}개 넘음 (백업 후 정리)`);
    else mp.append(` ${m.add}곳 추가 · ${m.upd}곳 갱신` + (m.del ? ` · ${m.del}곳 해제` : '') + (m.keep ? ` · ${m.keep}곳 그대로(이 기기가 최신)` : '') + (m.conflict ? ` · 충돌 ${m.conflict}곳 유지` : '') + (m.noteAdd + m.noteUpd ? ` · 메모 ${m.noteAdd + m.noteUpd}` : '') + (m.cycAdd ? ` · 보관 주기 +${m.cycAdd}` : ''));
    body.push(mp);
    if (m.conflict && !m.blocked) body.push(el('p', 'o-fine', '충돌 = 시각이 없거나 같음 · 이 기기 것을 둠'));
    if (m.otherCycle) body.push(el('p', 'o-fine', '다른 주기 기록 · 지금 주기에 더함'));
    const rp = el('p', 'o-mergep'); rp.appendChild(el('b', '', '교체')); rp.append(' 지금 기록을 파일 내용으로 바꿈'); body.push(rp);
    body.push(el('p', 'o-fine', '되돌리려면 먼저 지금 기록 내보내기'));
    const nothing = m.blocked || (!m.add && !m.upd && !m.del && !m.noteAdd && !m.noteUpd && !m.cycAdd);
    const v = await modal({ title: '작업 기록 복원 미리보기', body, actions: [{ label: '취소', kind: 'quiet', value: null }, { label: '지금 기록 내보내기', kind: 'quiet', value: 'export' }, { label: '교체', kind: 'quiet', value: 'apply' }, { label: m.blocked ? '합치기 불가' : nothing ? '합치기 (바뀜 없음)' : `합치기 (${m.add + m.upd + m.del}곳)`, kind: 'primary', value: nothing ? null : 'merge' }] });
    if (v === 'export') { downloadBackup(); return; }
    if (v === 'merge') {
      const r = mergeBackup(c);
      if (r.blocked) toast(r.err, { tone: 'dz', ms: 8000 });
      else if (r.ok) toast(`합쳤습니다 · ${r.add}곳 추가 · ${r.upd}곳 갱신${r.del ? ` · ${r.del}곳 해제` : ''}`);
      else if (r.rolledBack) toast(`합치지 못했습니다 (저장 실패${r.err ? ' · ' + r.err : ''}) · 지금 기록은 그대로입니다`, { tone: 'dz', ms: 8000 });
      else toast('합쳤지만 이 기기 저장소를 쓸 수 없어 이 화면에만 반영됐습니다 · JSON 으로 내보내 두세요', { tone: 'dz', ms: 8000 });
      return;
    }
    if (v !== 'apply') return;
    const r = applyBackup(c);
    if (r.ok) toast('작업 기록을 바꿨습니다 (교체)');
    else if (r.rolledBack) toast(`복원하지 못했습니다 (저장 실패${r.err ? ' · ' + r.err : ''}) · 지금 기록은 그대로입니다`, { tone: 'dz', ms: 8000 });
    else toast('복원했지만 이 기기 저장소를 쓸 수 없어 이 화면에만 반영됐습니다 · JSON 으로 내보내 두세요', { tone: 'dz', ms: 8000 });
  });
  inp.click();
}
