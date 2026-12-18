

// Original, geometric 24 px outline icons for browser builds.
export const WEB_ICONS = {
  'chevron.left': 'm14.5 6-6 6 6 6',
  'chevron.right': 'm9.5 6 6 6-6 6',
  'chevron.up': 'm6 14.5 6-6 6 6',
  'chevron.down': 'm6 9.5 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  'barcode.viewfinder': 'M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m12-4v3a1 1 0 0 1-1 1h-3M8 8v8m4-8v8m4-8v8',
  'list.bullet.rectangle.portrait': 'M7 3h10a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 17 21H7a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 7 3zm2 5h.2M12 8h3m-6 4h.2m2.8 0h3m-6 4h.2m2.8 0h3',
  'chart.line.uptrend.xyaxis': 'M4 4v16h16M8 15l4-4 3 2 5-6m-4 0h4v4',
  'fork.knife': 'M5 3v6a3 3 0 0 0 6 0V3M8 3v18m10-18c-2.5 2-3.5 5.3-3.5 9H18m0-9v18',
  target: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zm-4.5 0a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM12 12h.01',
  calendar: 'M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2-2v4m8-4v4M4 10h16m-12 4h.1m3.9 0h.1m3.9 0h.1M8 17h.1m3.9 0h.1',
  xmark: 'm6 6 12 12M18 6 6 18',
  magnifyingglass: 'M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zm-1.8 4.2L20 20',
  gearshape: 'M10 3h4l.6 2.7 2 .9L19 5l2 3.5-2 1.9v2.2l2 1.9-2 3.5-2.4-1.6-2 .9L14 20h-4l-.6-2.7-2-.9L5 18l-2-3.5 2-1.9v-2.2L3 8.5 5 5l2.4 1.6 2-.9L10 3zm5 8.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  ellipsis: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  star: 'm12 3 2.8 5.8 6.4 1-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-1z',
  'star.fill': 'm12 3 2.8 5.8 6.4 1-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-1z',
  trash: 'M4 6h16M9 6V3h6v3m3 0-.8 13a2 2 0 0 1-2 2H8.8a2 2 0 0 1-2-2L6 6m4 4v7m4-7v7',
  pencil: 'm5 15 11-11a1.5 1.5 0 0 1 2 0l2 2a1.5 1.5 0 0 1 0 2L9 19l-5 1zm9-9 4 4',
  checkmark: 'm5 12 4.5 4.5L19 7',
  'exclamationmark.triangle': 'M10.5 4.3a1.7 1.7 0 0 1 3 0l7.2 13.2A1.7 1.7 0 0 1 19.2 20H4.8a1.7 1.7 0 0 1-1.5-2.5zM12 9v4m0 3h.01',
  photo: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm-2 12 5-5 4 4 3-3 6 5m-6-9h.01',
  'arrow.uturn.backward': 'M8 5 4 9l4 4M4 9h11a4.5 4.5 0 0 1 0 9h-3',
  'arrow.right': 'M4 12h15m-5-5 5 5-5 5',
  'doc.on.doc': 'M9 7h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm6-4H6a2 2 0 0 0-2 2v12',
  'line.3.horizontal': 'M5 6h14M5 12h14M5 18h14',
} as const;

export type IconName = keyof typeof WEB_ICONS;
