import type Phaser from "phaser";

type View = { x: number; y: number; width: number; height: number };

/**
 * Advect two infinite, jittered lattices. Invert wind and fall to find which
 * cells intersect the camera. A camera pan never enters a drop's coordinates.
 */
export function visibleRain(view: View, time: number, lowPower: boolean,
  emit: (x: number, y: number, near: boolean) => void) {
  if (view.width < 2 || view.height < 2) return;
  for (let layer = 0; layer < (lowPower ? 1 : 2); layer++) {
    const near = layer === 1;
    const spacing = near ? 85 : 62;
    const fall = time * (near ? 0.235 : 0.157);
    const wind = -fall * 0.22;
    const x0 = Math.floor((view.x - wind) / spacing);
    const y0 = Math.floor((view.y - fall - 8) / spacing);
    const x1 = Math.floor((view.x + view.width - wind + 2) / spacing);
    const y1 = Math.floor((view.y + view.height - fall) / spacing);
    for (let row = y0; row <= y1; row++) {
      for (let col = x0; col <= x1; col++) {
        let hash = Math.imul(row, 73856093) ^ Math.imul(col, 19349663) ^ layer;
        hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
        const x = Math.floor((col + (hash & 65535) / 65536) * spacing + wind);
        const y = Math.floor((row + (hash >>> 16) / 65536) * spacing + fall);
        emit(x, y, near);
      }
    }
  }
}

export function drawRain(g: Phaser.GameObjects.Graphics, view: View, time: number,
  night: boolean, lowPower: boolean) {
  g.clear();
  const color = night ? 0xbcdce8 : 0xe2f4ec;
  visibleRain(view, time, lowPower, (x, y, near) => {
    const length = near ? 4 : 2;
    const opacity = (night ? 0.45 : 0.56) * (near ? 1 : 0.72);
    g.fillStyle(color, opacity * 0.6);
    g.fillRect(x, y, 1, length);
    g.fillStyle(color, opacity);
    g.fillRect(x - 1, y + length, 1, length);
  });
}
