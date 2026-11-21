import React from 'react';

export const QrMatrix: React.FC<{ seed: string }> = ({ seed }) => {
  const cells: React.ReactNode[] = [];
  let s = 0;
  for (let i = 0; i < seed.length; i++) {
    s = (s * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const rnd = () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return s / 4294967295;
  };

  for (let y = 0; y < 25; y++) {
    for (let x = 0; x < 25; x++) {
      const inF = (x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16);
      const inC = x > 9 && x < 15 && y > 9 && y < 15;
      if (!inF && !inC && rnd() > 0.52) {
        cells.push(<rect key={`${x}-${y}`} x={x + 2} y={y + 2} width="1" height="1" fill="var(--qr-fg)" />);
      }
    }
  }

  const finder = (x: number, y: number, k: string) => (
    <g key={k}>
      <rect x={x} y={y} width="7" height="7" fill="none" stroke="var(--qr-fg)" strokeWidth="1" />
      <rect x={x + 2} y={y + 2} width="3" height="3" fill="var(--qr-fg)" />
    </g>
  );

  return (
    <svg viewBox="0 0 29 29" className="w-full h-full" aria-label="配对二维码（示意）">
      {cells}
      {finder(2, 2, 'f1')}
      {finder(16, 2, 'f2')}
      {finder(2, 16, 'f3')}
      <path d="M16.5 10.5 14.8 14l-3.6 1.7 1.7-3.5Z" fill="none" stroke="var(--qr-fg)" strokeWidth="0.7" />
    </svg>
  );
};
