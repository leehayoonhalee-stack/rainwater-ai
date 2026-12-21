// 홈 지도·리포트 칩 React 섬을 ../react/ 로 묶는다 (사이트는 빌드 없는 정적 페이지라 결과물을 커밋한다).
import { build } from 'esbuild';
await build({
  entryPoints: { 'home-map': 'src/home-map.jsx', 'report-chips': 'src/report-chips.jsx' },
  outdir: '../react',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  jsx: 'automatic',
  target: ['chrome110', 'safari16', 'firefox110'],
  loader: { '.css': 'css' },
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'linked',
  logLevel: 'info',
});
