function paintFlame(context, x, y, size, angle, time, opacity) {
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.globalAlpha = opacity;

  const glow = context.createRadialGradient(-size * .45, 0, 0, -size * .45, 0, size * 2.5);
  glow.addColorStop(0, '#ffa22b82');
  glow.addColorStop(1, '#f3651600');
  context.fillStyle = glow;
  context.fillRect(-size * 3, -size * 2.5, size * 5, size * 5);

  context.scale(size, size);
  const flicker = Math.sin(time * 31 + x * .11 + y * .09) * .29;
  const outer = context.createLinearGradient(-2.6, 0, .68, 0);
  outer.addColorStop(0, '#dc391200');
  outer.addColorStop(.37, '#f45d19d9');
  outer.addColorStop(.76, '#ffb245');
  outer.addColorStop(1, '#ffe590');
  context.fillStyle = outer;
  context.beginPath();
  context.moveTo(.73, -.03);
  context.bezierCurveTo(.69, -.63, -.62, -.77, -2.28, -.68 + flicker);
  context.bezierCurveTo(-.94, -.38, -.69, -.1, -1.42, -.13);
  context.bezierCurveTo(-1.87, -.11, -2.21, .25, -2.77, .13 - flicker);
  context.bezierCurveTo(-1.58, .75, -.44, .92, .47, .51);
  context.quadraticCurveTo(.68, .35, .73, -.03);
  context.fill();

  context.fillStyle = '#fff1aa';
  context.beginPath();
  context.moveTo(.55, .03);
  context.bezierCurveTo(.27, -.4, -.41, -.36, -1.12, -.21);
  context.bezierCurveTo(-.63, -.17, -.82, .07, -1.4, .23 + flicker * .4);
  context.bezierCurveTo(-.4, .51, .19, .38, .55, .03);
  context.fill();
  context.restore();
}

function paintSparks(context, x, y, size, time, phase, opacity) {
  const age = (time * (1.4 + phase * .05) + phase * .73) % 1;
  context.globalAlpha = opacity * (1 - age) ** 2;
  context.fillStyle = phase % 2 ? '#ffbf64' : '#ffe6a6';
  context.beginPath();
  context.arc(x - age * size * 2.2, y - age * size * (1.1 + phase % 3), size * (.07 + .05 * (1 - age)), 0, 2 * Math.PI);
  context.fill();
}

export function paintTrainingFire(context, wall, path, time, flight, burn, opacity) {
  const { vertical, x: startX, y: startY, columns, rows } = path;
  const { x, y, width, height } = wall;
  const angle = vertical ? Math.PI / 2 : 0;
  const size = Math.min(21, Math.max(9, Math.min(width, height) * .069));
  if (burn === 0) {
    const leadX = vertical ? startX : startX + (x - startX) * flight;
    const leadY = vertical ? startY + (y - startY) * flight : startY;
    const intensity = opacity * Math.min(1, flight * 5);
    paintFlame(context, leadX, leadY, size, angle, time, intensity);
    for (let i = 0; i < 5; i += 1) {
      paintSparks(context, leadX, leadY + (i - 2) * 4, size, time, i, intensity);
    }
    context.globalAlpha = 1;
    return;
  }

  const span = vertical ? height : width;
  const along = burn * (span + 1.5 * size);
  const directionStart = vertical ? y : x;
  const front = directionStart + along;
  const trail = Math.max(size * 5, span * .37);
  const heat = vertical
    ? context.createLinearGradient(x, front - trail, x, front + size)
    : context.createLinearGradient(front - trail, y, front + size, y);
  heat.addColorStop(0, '#ff591300');
  heat.addColorStop(.56, '#f77528ac');
  heat.addColorStop(.89, '#ffd478');
  heat.addColorStop(1, '#ffd47800');

  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.strokeStyle = heat;
  context.globalAlpha = opacity;
  context.lineWidth = 2;
  context.strokeRect(x + 1, y + 1, width - 2, height - 2);
  context.beginPath();
  for (let i = 1; i < columns; i += 1) {
    const seamX = x + width * i / columns;
    context.moveTo(seamX, y);
    context.lineTo(seamX, y + height);
  }
  for (let i = 1; i < rows; i += 1) {
    const seamY = y + height * i / rows;
    context.moveTo(x, seamY);
    context.lineTo(x + width, seamY);
  }
  context.stroke();
  context.fillStyle = heat;
  context.globalAlpha = opacity * .10;
  context.fillRect(x, y, width, height);

  const crossSpan = vertical ? width : height;
  for (let i = 0; i < 7; i += 1) {
    const offset = (i - 3) / 7;
    const reach = Math.min(1, along / Math.max(size, span * .26));
    const cross = crossSpan * (.5 + offset * reach);
    const lead = front - (Math.abs(offset) * .19 + .042 * Math.sin(time * 21 + i)) * span;
    const flameX = vertical ? x + cross : lead;
    const flameY = vertical ? lead : y + cross;
    const tongue = size * (1 - Math.abs(offset) * .8);
    paintFlame(context, flameX, flameY, tongue, angle, time + i * .092, opacity * (.4 + reach * .6));
    paintSparks(context, flameX, flameY, size, time, i, opacity);
  }
  context.restore();
}
