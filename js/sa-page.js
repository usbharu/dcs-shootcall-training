import {
  cartesianToPolar,
  clamp,
  DEG,
  normalizeDeg,
  polarToCartesian,
} from './geometry.js';
import {
  formatAltitudeHafu,
  formatAltitudeShort,
  formatBearing3,
  formatBullseyeShort,
  formatMach,
} from './format.js';
import {
  circle,
  COLORS,
  crosshair,
  diamond,
  drawHafu,
  drawPanelBox,
  line,
  northArrow,
  prepareCanvas,
  star,
  text,
  vectorStem,
} from './render-utils.js';

const MAX_RANGE_NM = 80;

export class SaPage {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.onSelectTarget =
      callbacks.onSelectTarget ??
      ((groupId) => callbacks.onSelectGroup?.(groupId) ?? undefined);
    this.onHoverGroup = callbacks.onHoverGroup ?? (() => {});
    this.onStepTarget = callbacks.onStepTarget ?? (() => {});
    this.state = {
      scenario: null,
      selectedGroupId: null,
      selectedTargetId: null,
      orientation: 'HDG_UP',
      highlight: null,
    };
    this.hoverGroupId = null;
    this.hoverTargetId = null;
    this.freeTdc = { x: 0, y: 0 };
    this.lastSelectedGroupId = null;
    this.layout = null;
    this.renderPending = false;
    this.bindEvents();
  }

  setState(partial) {
    const newScenario = Boolean(partial.scenario && partial.scenario !== this.state.scenario);
    if (newScenario) {
      const ahead = polarToCartesian(partial.scenario.ownship.heading, 40);
      this.freeTdc = {
        x: partial.scenario.ownship.x + ahead.x,
        y: partial.scenario.ownship.y + ahead.y,
      };
      this.hoverGroupId = null;
      this.hoverTargetId = null;
      this.lastSelectedGroupId = null;
    }
    this.state = { ...this.state, ...partial };

    const selectedId = this.state.selectedGroupId;
    if (!newScenario && selectedId !== this.lastSelectedGroupId) {
      if (selectedId) {
        const group = this.scenario()?.groups.find((item) => item.id === selectedId);
        if (group) this.freeTdc = { x: group.x, y: group.y };
      }
      this.lastSelectedGroupId = selectedId;
    }
    this.requestRender();
  }

  requestRender() {
    if (this.renderPending) return;
    this.renderPending = true;
    requestAnimationFrame(() => {
      this.renderPending = false;
      this.render();
    });
  }

  scenario() {
    return this.state.scenario;
  }

  selectedGroup() {
    const scenario = this.scenario();
    if (!scenario || !this.state.selectedGroupId) return null;
    return scenario.groups.find((group) => group.id === this.state.selectedGroupId) ?? null;
  }

  contactTargets(group) {
    return group.contactTargets?.length
      ? group.contactTargets
      : [
          {
            id: `${group.id}-t0`,
            groupId: group.id,
            index: 0,
            offsetNm: 0,
            be: group.be,
            bra: group.bra,
            alt: group.alt,
            speed: group.speed,
            heading: group.heading,
            rangeFromOwn: group.rangeFromOwn,
            bearingFromOwn: group.bearingFromOwn,
          },
        ];
  }

  selectedTarget() {
    const group = this.selectedGroup();
    if (!group) return null;
    const targets = this.contactTargets(group);
    return (
      targets.find((target) => target.id === this.state.selectedTargetId) ??
      targets[0] ??
      null
    );
  }

  contactScreen(target) {
    const base = this.toScreen(target);
    if (!this.layout) return base;
    const minimum = Math.max(7, 5 * this.layout.unit);
    const offset = target.offsetNm
      ? Math.sign(target.offsetNm) * minimum
      : 0;
    return { ...base, x: base.x + offset };
  }

  computeLayout(size) {
    const unit = size / 600;
    return {
      unit,
      size,
      width: size,
      height: size,
      cx: size / 2,
      cy: size * 0.515,
      roseRadius: size * 0.355,
      nmToPx: (size * 0.355) / MAX_RANGE_NM,
      topInset: 14 * unit,
      leftInset: 16 * unit,
      rightInset: 16 * unit,
      bottomInset: 18 * unit,
    };
  }

  northOffset() {
    const scenario = this.scenario();
    return this.state.orientation === 'HDG_UP' && scenario ? scenario.ownship.heading : 0;
  }

  toScreen(worldPoint) {
    const scenario = this.scenario();
    if (!scenario || !this.layout) return { x: 0, y: 0, range: 0, bearing: 0 };
    const { cx, cy, nmToPx } = this.layout;
    const dx = worldPoint.x - scenario.ownship.x;
    const dy = worldPoint.y - scenario.ownship.y;
    const polar = cartesianToPolar(dx, dy);
    const displayBearing = normalizeDeg(polar.bearing - this.northOffset());
    const radius = Math.min(polar.range, MAX_RANGE_NM) * nmToPx;
    const angle = displayBearing * DEG;
    return {
      x: cx + Math.sin(angle) * radius,
      y: cy - Math.cos(angle) * radius,
      range: polar.range,
      bearing: polar.bearing,
    };
  }

  toWorld(screenX, screenY) {
    const scenario = this.scenario();
    if (!scenario || !this.layout) return { x: 0, y: 0 };
    const { cx, cy, nmToPx } = this.layout;
    const dx = screenX - cx;
    const dy = -(screenY - cy);
    const range = clamp(Math.hypot(dx, dy) / nmToPx, 0, MAX_RANGE_NM);
    const screenBearing = normalizeDeg(Math.atan2(dx, dy) / DEG);
    const worldBearing = normalizeDeg(screenBearing + this.northOffset());
    return {
      x: scenario.ownship.x + Math.sin(worldBearing * DEG) * range,
      y: scenario.ownship.y + Math.cos(worldBearing * DEG) * range,
    };
  }

  eventPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  hitTest(event) {
    const scenario = this.scenario();
    if (!scenario || !this.layout) return null;
    const point = this.eventPoint(event);
    let best = null;
    let bestDistance = Infinity;
    for (const group of scenario.groups) {
      for (const target of this.contactTargets(group)) {
        const screen = this.contactScreen(target);
        const distance = Math.hypot(screen.x - point.x, screen.y - point.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { group, target };
        }
      }
    }
    return bestDistance <= Math.max(18 * this.layout.unit, 22) ? best : null;
  }

  bindEvents() {
    this.canvas.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      const scenario = this.scenario();
      if (!scenario || !this.layout) return;
      const hit = this.hitTest(event);
      const nextHover = hit?.id ?? null;
      const point = this.eventPoint(event);
      if (nextHover !== this.hoverGroupId) {
        this.hoverGroupId = nextHover;
        this.onHoverGroup(nextHover);
      }
      if (hit) {
        this.freeTdc = { x: hit.x, y: hit.y };
      } else {
        this.freeTdc = this.toWorld(point.x, point.y);
      }
      this.canvas.style.cursor = hit ? 'pointer' : 'crosshair';
      this.requestRender();
    });

    this.canvas.addEventListener('pointerleave', () => {
      if (this.hoverGroupId || this.hoverTargetId) {
        this.hoverGroupId = null;
        this.hoverTargetId = null;
        this.onHoverGroup(null);
        this.requestRender();
      }
    });

    this.canvas.addEventListener('click', (event) => {
      const scenario = this.scenario();
      if (!scenario) return;
      this.canvas.focus({ preventScroll: true });
      const hit = this.hitTest(event);
      if (hit) {
        this.onSelectTarget(hit.group.id, hit.target.id);
        return;
      }
      const point = this.eventPoint(event);
      this.freeTdc = this.toWorld(point.x, point.y);
      this.onSelectTarget(null, null);
      this.requestRender();
    });

    this.canvas.addEventListener('keydown', (event) => {
      const scenario = this.scenario();
      if (!scenario || scenario.groups.length === 0) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      this.onStepTarget(direction);
    });
  }

  tdcBullseye() {
    const scenario = this.scenario();
    if (!scenario) return null;
    const selected = this.selectedTarget();
    if (selected) return selected.be;
    const polar = cartesianToPolar(this.freeTdc.x, this.freeTdc.y);
    return {
      bearing: Math.round(polar.bearing) % 360,
      range: Math.max(1, Math.round(polar.range)),
    };
  }

  render() {
    const prepared = prepareCanvas(this.canvas);
    if (!prepared) return;
    const { ctx, width, height, size } = prepared;
    const unit = size / 600;
    const compact = size < 480;
    const layout = this.computeLayout(size);
    if (compact) {
      layout.cy = size * 0.44;
      layout.roseRadius = size * 0.26;
      layout.nmToPx = layout.roseRadius / MAX_RANGE_NM;
      layout.unit = 1;
      layout.compact = true;
    }
    this.layout = layout;

    const scenario = this.scenario();
    if (!scenario) {
      this.renderStandby(ctx, width, height, layout);
      return;
    }

    const { cx, cy, roseRadius, unit: u } = layout;
    const northOffset = this.northOffset();
    const selected = this.selectedGroup();
    const highlightedTarget =
      this.state.highlight?.active && this.state.highlight?.c2TargetGroupId
        ? scenario.groups.find((group) => group.id === this.state.highlight.c2TargetGroupId)
        : null;

    this.renderRose(ctx, layout, northOffset, scenario);
    this.renderBullseye(ctx, layout, northOffset, scenario);

    const ranked = [...scenario.groups].sort((a, b) => a.rangeFromOwn - b.rangeFromOwn);
    const rankById = new Map(ranked.map((group, index) => [group.id, index + 1]));

    for (const group of scenario.groups) {
      const groupPos = this.toScreen(group);
      const stemAngle = (group.heading - northOffset) * DEG;
      const isSelectedGroup = group.id === this.state.selectedGroupId;
      vectorStem(ctx, groupPos.x, groupPos.y, stemAngle, 12 * u, {
        color: COLORS.red,
        width: 1.2 * u,
        alpha: isSelectedGroup ? 0.95 : 0.65,
      });

      const targets = this.contactTargets(group);
      for (const target of targets) {
        const pos = this.contactScreen(target);
        const isSelected = target.id === this.state.selectedTargetId;
        const isHover = target.id === this.hoverTargetId;
        drawHafu(ctx, pos.x, pos.y, {
          size: targets.length > 1 ? 5.5 * u : 7 * u,
          selected: isSelected,
          hover: isHover,
          rank:
            targets.length === 1 && !isSelected
              ? rankById.get(group.id)
              : null,
          unit: u,
        });
        if (isSelected || isHover) {
          const labelSize = compact ? 11 : 10.5 * u;
          const labelGap = compact ? 18 : 15 * u;
          text(ctx, formatAltitudeHafu(group.alt), pos.x - labelGap, pos.y, {
            size: labelSize,
            color: COLORS.greenBright,
            align: 'right',
          });
          text(ctx, formatMach(group.speed), pos.x + labelGap, pos.y, {
            size: labelSize,
            color: COLORS.greenBright,
            align: 'left',
          });
        }
      }

      if (targets.length > 1) {
        text(ctx, String(rankById.get(group.id)), groupPos.x - 10 * u, groupPos.y - 10 * u, {
          size: compact ? 10 : 9.5 * u,
          color: COLORS.greenDim,
          align: 'right',
        });
      }
    }

    if (this.state.highlight?.active) {
      if (highlightedTarget && highlightedTarget.id !== this.state.selectedGroupId) {
        const pos = this.toScreen(highlightedTarget);
        circle(ctx, pos.x, pos.y, 14 * u, {
          stroke: COLORS.amber,
          width: 1.4 * u,
          dash: [4 * u, 3 * u],
          alpha: 0.95,
        });
      }
      if (selected) {
        const pos = this.toScreen(selected);
        circle(ctx, pos.x, pos.y, 14 * u, {
          stroke: COLORS.amber,
          width: 1.2 * u,
          alpha: 0.65,
        });
      }
    }

    if (!this.state.selectedTargetId) {
      const tdcPos = this.toScreen(this.freeTdc);
      crosshair(ctx, tdcPos.x, tdcPos.y, 8 * u, {
        color: COLORS.greenDim,
        width: 1,
        gap: 3 * u,
      });
      circle(ctx, tdcPos.x, tdcPos.y, 2.2 * u, {
        stroke: COLORS.greenDim,
        width: 1,
      });
    }

    this.renderTopAndBottom(ctx, layout, scenario, selected, compact);
  }

  renderRose(ctx, layout, northOffset, scenario) {
    const { cx, cy, roseRadius, unit: u } = layout;

    for (const range of [20, 40, 60]) {
      circle(ctx, cx, cy, (range / MAX_RANGE_NM) * roseRadius, {
        stroke: COLORS.greenFaint,
        width: 1,
        alpha: 0.55,
      });
    }
    circle(ctx, cx, cy, roseRadius, {
      stroke: COLORS.greenDim,
      width: 1.2 * u,
      alpha: 0.8,
    });

    for (let bearing = 0; bearing < 360; bearing += 10) {
      const display = normalizeDeg(bearing - northOffset);
      const angle = display * DEG;
      const major = bearing % 30 === 0;
      const outer = roseRadius;
      const inner = roseRadius - (major ? 8 : 4) * u;
      const x1 = cx + Math.sin(angle) * inner;
      const y1 = cy - Math.cos(angle) * inner;
      const x2 = cx + Math.sin(angle) * outer;
      const y2 = cy - Math.cos(angle) * outer;
      line(ctx, x1, y1, x2, y2, {
        color: major ? COLORS.greenDim : COLORS.greenFaint,
        width: major ? 1.1 * u : 1,
        alpha: major ? 0.85 : 0.55,
      });
      if (major) {
        const labelRadius = roseRadius + 12 * u;
        const lx = cx + Math.sin(angle) * labelRadius;
        const ly = cy - Math.cos(angle) * labelRadius;
        const cardinal =
          bearing === 0 ? 'N' : bearing === 90 ? 'E' : bearing === 180 ? 'S' : bearing === 270 ? 'W' : null;
        text(ctx, cardinal ?? formatBearing3(bearing), lx, ly, {
          size: cardinal ? Math.max(12, 12 * u) : Math.max(10.5, 10.5 * u),
          color: cardinal ? COLORS.greenBright : COLORS.greenDim,
          align: 'center',
          baseline: 'middle',
          weight: cardinal ? 'bold' : 'normal',
        });
      }
    }

    const topX = cx;
    const topY = cy - roseRadius;
    line(ctx, topX, topY - 5 * u, topX, topY - 13 * u, {
      color: COLORS.greenDim,
      width: 1,
    });
    star(ctx, topX, topY - 16 * u, 3.4 * u, 1.5 * u, { fill: COLORS.greenDim });

    const ownAngle = this.state.orientation === 'HDG_UP' ? 0 : scenario.ownship.heading * DEG;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ownAngle);
    ctx.strokeStyle = COLORS.greenBright;
    ctx.lineWidth = 1.7 * u;
    ctx.beginPath();
    ctx.moveTo(0, -12 * u);
    ctx.lineTo(7 * u, 7 * u);
    ctx.lineTo(0, 3.5 * u);
    ctx.lineTo(-7 * u, 7 * u);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    circle(ctx, cx, cy, 2.2 * u, {
      stroke: COLORS.greenBright,
      fill: COLORS.greenBright,
      width: 1,
    });
  }

  renderBullseye(ctx, layout, northOffset, scenario) {
    const { unit: u } = layout;
    const pos = this.toScreen(scenario.bullseye);
    circle(ctx, pos.x, pos.y, 4.4 * u, {
      stroke: COLORS.greenBright,
      width: 1.1 * u,
    });
    circle(ctx, pos.x, pos.y, 1.2 * u, {
      stroke: COLORS.greenBright,
      fill: COLORS.greenBright,
      width: 1,
    });
    northArrow(ctx, pos.x, pos.y, (-northOffset * DEG), 14 * u, {
      color: COLORS.greenDim,
      width: 1,
      labelSize: 8.5 * u,
    });
    text(ctx, '59', pos.x + 8 * u, pos.y + 9 * u, {
      size: Math.max(10, 10 * u),
      color: COLORS.greenDim,
      align: 'left',
    });
  }

  renderTopAndBottom(ctx, layout, scenario, selected, compact = false) {
    const { width, height, unit: u } = layout;
    const tdcBe = this.tdcBullseye();
    const target = this.selectedTarget();
    const bra = target?.bra ?? selected?.bra;
    const be = target?.be ?? selected?.be;
    const alt = target?.alt ?? selected?.alt;

    if (compact) {
      text(ctx, 'TDC BE', 12, 16, {
        size: 10.5,
        color: COLORS.greenDim,
      });
      text(ctx, tdcBe ? formatBullseyeShort(tdcBe.bearing, tdcBe.range) : '---/--', 12, 32, {
        size: 14,
        color: COLORS.greenBright,
        weight: 'bold',
      });
      text(ctx, '80', width - 12, 16, {
        size: 12,
        color: COLORS.greenBright,
        align: 'right',
      });
      text(ctx, 'NM', width - 12, 28, {
        size: 9,
        color: COLORS.greenDim,
        align: 'right',
      });

      const stripTop = height - 80;
      line(ctx, 12, stripTop, width - 12, stripTop, {
        color: COLORS.greenFaint,
        width: 1,
      });
      if (selected) {
        text(ctx, `TGT ${selected.type}`, 12, stripTop + 13, {
          size: 10,
          color: COLORS.green,
        });
        text(ctx, `BRA ${formatBearing3(bra.bearing)}/${bra.range}`, width - 12, stripTop + 13, {
          size: 9.5,
          color: COLORS.greenDim,
          align: 'right',
        });
        text(ctx, 'BE', 12, stripTop + 36, {
          size: 11,
          color: COLORS.greenDim,
        });
        text(ctx, `${formatBearing3(be.bearing)}/${be.range}`, 32, stripTop + 36, {
          size: 16,
          color: COLORS.greenBright,
          weight: 'bold',
        });
        text(ctx, 'ALT', width - 76, stripTop + 36, {
          size: 10,
          color: COLORS.greenDim,
          align: 'right',
        });
        text(ctx, formatAltitudeShort(alt), width - 12, stripTop + 36, {
          size: 13,
          color: COLORS.greenBright,
          align: 'right',
        });
        text(ctx, `GS ${selected.speed} / ${formatBearing3(selected.heading)}`, 12, stripTop + 57, {
          size: 9.5,
          color: COLORS.greenDim,
        });
        text(ctx, 'SCL 80', width - 12, stripTop + 57, {
          size: 9.5,
          color: COLORS.greenDim,
          align: 'right',
        });
      } else {
        text(ctx, 'TGT ----', 12, stripTop + 13, {
          size: 10,
          color: COLORS.greenDim,
        });
        text(ctx, 'BE ---/--', 12, stripTop + 36, {
          size: 13,
          color: COLORS.greenDim,
        });
        text(ctx, 'ALT --', width - 12, stripTop + 36, {
          size: 12,
          color: COLORS.greenDim,
          align: 'right',
        });
        text(ctx, 'TDC NO TARGET', 12, stripTop + 57, {
          size: 9.5,
          color: COLORS.greenDim,
        });
      }
      return;
    }

    text(ctx, 'A/A WP 59', 16 * u, 18 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
    });
    text(ctx, 'TDC BE', 16 * u, 34 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
    });
    text(ctx, tdcBe ? formatBullseyeShort(tdcBe.bearing, tdcBe.range) : '---/--', 16 * u, 49 * u, {
      size: 14 * u,
      color: COLORS.greenBright,
      weight: 'bold',
    });

    text(ctx, 'SA', width / 2, 21 * u, {
      size: 18 * u,
      color: COLORS.green,
      align: 'center',
      weight: 'bold',
    });

    text(ctx, 'TDC', width - 16 * u, 18 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
      align: 'right',
    });
    diamond(ctx, width - 22 * u, 35 * u, 4.2 * u, {
      stroke: COLORS.greenBright,
      width: 1.1 * u,
    });
    text(ctx, '80 NM', width - 16 * u, 52 * u, {
      size: 11.5 * u,
      color: COLORS.greenBright,
      align: 'right',
    });

    text(ctx, 'OWN BE', 16 * u, height - 39 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
    });
    text(ctx, formatBullseyeShort(scenario.ownBe.bearing, scenario.ownBe.range), 16 * u, height - 22 * u, {
      size: 14 * u,
      color: COLORS.greenBright,
      weight: 'bold',
    });

    text(ctx, `HDG ${formatBearing3(scenario.ownship.heading)}`, width / 2, height - 21 * u, {
      size: 11 * u,
      color: COLORS.greenDim,
      align: 'center',
    });

    const boxWidth = 200 * u;
    const boxHeight = 80 * u;
    const boxX = width - 16 * u - boxWidth;
    const boxY = height - 13 * u - boxHeight;
    drawPanelBox(ctx, boxX, boxY, boxWidth, boxHeight, u);

    if (selected) {
      text(ctx, `TGT ${selected.type}`, width - 22 * u, boxY + 13 * u, {
        size: 10.5 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
      text(ctx, `GS ${selected.speed} / ${formatBearing3(selected.heading)}`, width - 22 * u, boxY + 29 * u, {
        size: 10.5 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
      text(
        ctx,
        `BRA ${formatBearing3(bra.bearing)}/${bra.range}  ${formatAltitudeHafu(alt)}K`,
        width - 22 * u,
        boxY + 46 * u,
        {
          size: 10.5 * u,
          color: COLORS.green,
          align: 'right',
        },
      );
      text(
        ctx,
        `BE ${formatBearing3(be.bearing)}/${be.range}`,
        width - 22 * u,
        boxY + 64 * u,
        {
          size: 14 * u,
          color: COLORS.greenBright,
          align: 'right',
          weight: 'bold',
        },
      );
    } else {
      text(ctx, 'TGT ----', width - 22 * u, boxY + 26 * u, {
        size: 11 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
      text(ctx, 'TDC NO TARGET', width - 22 * u, boxY + 48 * u, {
        size: 11 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
    }
  }

  renderStandby(ctx, width, height, layout) {
    const { unit: u, cx, cy, roseRadius } = layout;
    circle(ctx, cx, cy, roseRadius * 0.75, {
      stroke: COLORS.greenFaint,
      width: 1,
      alpha: 0.6,
    });
    circle(ctx, cx, cy, roseRadius * 0.15, {
      stroke: COLORS.greenFaint,
      width: 1,
      alpha: 0.5,
    });
    text(ctx, 'SA', width / 2, 22 * u, {
      size: 17 * u,
      color: COLORS.green,
      align: 'center',
      weight: 'bold',
    });
    text(ctx, 'STANDBY', width / 2, height / 2, {
      size: 18 * u,
      color: COLORS.green,
      align: 'center',
      weight: 'bold',
    });
    text(ctx, 'NO TRACK DATA', width / 2, height / 2 + 24 * u, {
      size: 9 * u,
      color: COLORS.greenDim,
      align: 'center',
    });
    star(ctx, cx, cy - 24 * u, 5 * u, 2 * u, { fill: COLORS.greenDim });
  }
}
