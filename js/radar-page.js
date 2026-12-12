import {
  angleDelta,
  cartesianToPolar,
  DEG,
  normalizeDeg,
  polarToCartesian,
} from './geometry.js';
import {
  formatAltitudeHafu,
  formatBearing3,
  formatBullseyeShort,
  formatMach,
  formatSigned,
} from './format.js';
import {
  bracketBox,
  circle,
  COLORS,
  diamond,
  drawHafu,
  drawPanelBox,
  line,
  northArrow,
  prepareCanvas,
  text,
  vectorStem,
} from './render-utils.js';

const MAX_RANGE_NM = 80;
const MAX_AZIMUTH_DEG = 70;

export class RadarPage {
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
      highlight: null,
      expanded: false,
    };
    this.hoverGroupId = null;
    this.hoverTargetId = null;
    this.tdc = null;
    this.expandedTdc = null;
    this.tdcTargetId = null;
    this.lastSelectedGroupId = null;
    this.lastSelectedTargetId = null;
    this.layout = null;
    this.renderPending = false;
    this.bindEvents();
  }

  setState(partial) {
    const newScenario = Boolean(partial.scenario && partial.scenario !== this.state.scenario);
    const wasExpanded = this.state.expanded;
    if (newScenario) {
      this.hoverGroupId = null;
      this.hoverTargetId = null;
      this.tdc = this.defaultTdc(partial.scenario);
      this.expandedTdc = null;
      this.tdcTargetId = null;
      this.lastSelectedGroupId = null;
      this.lastSelectedTargetId = null;
    }
    this.state = { ...this.state, ...partial };

    const selectedId = this.state.selectedGroupId;
    const selectedTargetId = this.state.selectedTargetId;
    if (
      !newScenario &&
      (selectedId !== this.lastSelectedGroupId ||
        selectedTargetId !== this.lastSelectedTargetId)
    ) {
      if (selectedId) {
        const group = this.scenario()?.groups.find((item) => item.id === selectedId);
        const target = group
          ? this.contactTargets(group).find(
              (item) => item.id === selectedTargetId,
            ) ?? this.contactTargets(group)[0]
          : null;
        if (target) {
          const world = this.contactWorld(target);
          this.tdc = world;
          this.expandedTdc = world;
          this.tdcTargetId = target.id;
        }
      } else {
        this.expandedTdc = null;
        this.tdcTargetId = null;
      }
      this.lastSelectedGroupId = selectedId;
      this.lastSelectedTargetId = selectedTargetId;
    }
    if (this.state.expanded && this.expandedTdc === null) {
      const selected = this.selectedTarget();
      if (selected) this.expandedTdc = this.contactWorld(selected);
    }
    if (wasExpanded && !this.state.expanded) {
      const selected = this.selectedTarget();
      if (selected) this.tdc = this.contactWorld(selected);
      this.expandedTdc = null;
    }
    this.requestRender();
  }

  defaultTdc(scenario) {
    const ahead = polarToCartesian(scenario.ownship.heading, 40);
    return {
      x: scenario.ownship.x + ahead.x,
      y: scenario.ownship.y + ahead.y,
    };
  }

  currentTdc() {
    const scenario = this.scenario();
    if (!scenario) return null;
    if (this.state.expanded) {
      if (this.expandedTdc) return this.expandedTdc;
      const selected = this.selectedTarget();
      if (selected) return this.contactWorld(selected);
    }
    if (!this.tdc) this.tdc = this.defaultTdc(scenario);
    return this.tdc;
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

  contactWorld(target) {
    return { x: target.x + target.offsetNm, y: target.y };
  }

  contactScreen(target) {
    const base = this.toScreenPoint(this.contactWorld(target));
    if (!this.layout || this.state.expanded) return base;
    const minimum = Math.max(6, 4 * this.layout.unit);
    const offset = target.offsetNm
      ? Math.sign(target.offsetNm) * minimum
      : 0;
    return { ...base, x: base.x + offset };
  }

  tdcScreen() {
    if (this.tdcTargetId) {
      const scenario = this.scenario();
      for (const group of scenario?.groups ?? []) {
        const target = this.contactTargets(group).find(
          (item) => item.id === this.tdcTargetId,
        );
        if (target) return this.contactScreen(target);
      }
    }
    return this.toScreenPoint(this.currentTdc());
  }

  computeLayout(size) {
    const unit = size / 600;
    const left = size * 0.075;
    const right = size * 0.925;
    const top = size * 0.115;
    const bottom = size * 0.905;
    const aotHeight = size * 0.035;
    const regionTop = top + aotHeight;
    return {
      unit,
      size,
      width: size,
      height: size,
      left,
      right,
      top,
      bottom,
      aotHeight,
      regionTop,
      cx: size / 2,
      xHalf: size * 0.425,
      yScale: (bottom - regionTop) / MAX_RANGE_NM,
    };
  }

  expandedView(target) {
    const scenario = this.scenario();
    if (!scenario || !target) return null;
    const world = this.contactWorld(target);
    const polar = cartesianToPolar(
      world.x - scenario.ownship.x,
      world.y - scenario.ownship.y,
    );
    let rangeStart = Math.max(0, polar.range - 5);
    let rangeEnd = rangeStart + 10;
    if (rangeEnd > MAX_RANGE_NM) {
      rangeEnd = MAX_RANGE_NM;
      rangeStart = rangeEnd - 10;
    }
    return {
      centerBearing: polar.bearing,
      centerRange: polar.range,
      rangeStart,
      rangeEnd,
      azimuthHalf: 10,
    };
  }

  toScreenPoint(world) {
    const scenario = this.scenario();
    if (!scenario || !this.layout) return { x: 0, y: 0, rel: 0, range: 0 };
    if (this.state.expanded) {
      const selected = this.selectedTarget();
      const view = this.expandedView(selected);
      if (view) {
        const { cx, xHalf, bottom, regionTop } = this.layout;
        const polar = cartesianToPolar(
          world.x - scenario.ownship.x,
          world.y - scenario.ownship.y,
        );
        const rel = angleDelta(polar.bearing, view.centerBearing);
        const x = cx + (rel / view.azimuthHalf) * xHalf;
        const y =
          bottom -
          ((polar.range - view.rangeStart) / (view.rangeEnd - view.rangeStart)) *
            (bottom - regionTop);
        return { x, y, rel, range: polar.range };
      }
    }
    const { cx, xHalf, bottom, yScale, regionTop } = this.layout;
    const polar = cartesianToPolar(world.x - scenario.ownship.x, world.y - scenario.ownship.y);
    const rel = angleDelta(polar.bearing, scenario.ownship.heading);
    const clampedRel = Math.max(-MAX_AZIMUTH_DEG, Math.min(MAX_AZIMUTH_DEG, rel));
    const x = cx + (clampedRel / MAX_AZIMUTH_DEG) * xHalf;
    const y = Math.max(
      regionTop,
      Math.min(bottom, bottom - Math.min(polar.range, MAX_RANGE_NM) * yScale),
    );
    return { x, y, rel, range: polar.range };
  }

  toScreen(group) {
    return this.toScreenPoint(group);
  }

  toWorldFromScreen(screenX, screenY) {
    const scenario = this.scenario();
    if (!scenario || !this.layout) return null;
    if (this.state.expanded) return null;
    const { cx, left, right, bottom, regionTop, xHalf, yScale } = this.layout;
    if (screenX < left || screenX > right || screenY < regionTop || screenY > bottom) {
      return null;
    }
    const rel = ((screenX - cx) / xHalf) * MAX_AZIMUTH_DEG;
    const range = Math.max(0, Math.min(MAX_RANGE_NM, (bottom - screenY) / yScale));
    const bearing = normalizeDeg(scenario.ownship.heading + rel);
    const offset = polarToCartesian(bearing, range);
    return {
      x: scenario.ownship.x + offset.x,
      y: scenario.ownship.y + offset.y,
    };
  }

  getTdcBullseye() {
    if (this.tdcTargetId) {
      for (const group of this.scenario()?.groups ?? []) {
        const target = this.contactTargets(group).find(
          (item) => item.id === this.tdcTargetId,
        );
        if (target) return target.be;
      }
    }
    const tdc = this.currentTdc();
    if (!tdc) return null;
    const polar = cartesianToPolar(tdc.x, tdc.y);
    return {
      bearing: Math.round(polar.bearing) % 360,
      range: Math.max(1, Math.round(polar.range)),
    };
  }

  getLsBullseye() {
    const selected = this.selectedTarget();
    return selected ? selected.be : null;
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
      const nextHover = hit?.group.id ?? null;
      const nextHoverTarget = hit?.target.id ?? null;
      const point = this.eventPoint(event);
      let changed = false;
      if (nextHover !== this.hoverGroupId) {
        this.hoverGroupId = nextHover;
        this.onHoverGroup(nextHover);
        changed = true;
      }
      if (nextHoverTarget !== this.hoverTargetId) {
        this.hoverTargetId = nextHoverTarget;
        changed = true;
      }
      if (this.state.expanded) {
        if (hit) {
          this.expandedTdc = this.contactWorld(hit.target);
          this.tdcTargetId = hit.target.id;
          changed = true;
        }
        this.canvas.style.cursor = hit ? 'pointer' : 'default';
        if (changed) this.requestRender();
        return;
      }
      if (hit) {
        this.tdc = this.contactWorld(hit.target);
        this.tdcTargetId = hit.target.id;
        changed = true;
      } else {
        const world = this.toWorldFromScreen(point.x, point.y);
        if (world) {
          this.tdc = world;
          this.tdcTargetId = null;
          changed = true;
        }
      }
      this.canvas.style.cursor = hit ? 'pointer' : 'crosshair';
      if (changed) this.requestRender();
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
        const world = this.contactWorld(hit.target);
        this.tdc = world;
        this.expandedTdc = world;
        this.tdcTargetId = hit.target.id;
        this.onSelectTarget(hit.group.id, hit.target.id);
        this.requestRender();
        return;
      }
      if (this.state.expanded) return;
      const point = this.eventPoint(event);
      const world = this.toWorldFromScreen(point.x, point.y);
      if (world) {
        this.tdc = world;
        this.tdcTargetId = null;
        this.requestRender();
      }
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

  closureRate(group) {
    const scenario = this.scenario();
    if (!scenario) return 0;
    const own = scenario.ownship;
    const ownVelocity = polarToCartesian(own.heading, own.speed);
    const targetVelocity = polarToCartesian(group.heading, group.speed);
    const dx = group.x - own.x;
    const dy = group.y - own.y;
    const range = Math.hypot(dx, dy) || 1;
    const los = { x: dx / range, y: dy / range };
    const relative = {
      x: targetVelocity.x - ownVelocity.x,
      y: targetVelocity.y - ownVelocity.y,
    };
    return -(relative.x * los.x + relative.y * los.y);
  }

  render() {
    const prepared = prepareCanvas(this.canvas);
    if (!prepared) return;
    const { ctx, width, height, size } = prepared;
    const unit = size / 600;
    const compact = size < 480;
    const layout = this.computeLayout(size);
    if (compact) {
      layout.left = 24;
      layout.right = size - 24;
      layout.top = 76;
      layout.bottom = size - 70;
      layout.aotHeight = 8;
      layout.regionTop = layout.top + layout.aotHeight;
      layout.cx = size / 2;
      layout.xHalf = size * 0.4;
      layout.yScale = (layout.bottom - layout.regionTop) / MAX_RANGE_NM;
      layout.unit = 1;
      layout.compact = true;
    }
    this.layout = layout;

    const scenario = this.scenario();
    if (!scenario) {
      this.renderStandby(ctx, width, height, layout);
      return;
    }

    const selected = this.selectedGroup();
    if (this.state.expanded && selected) {
      this.renderExpanded(ctx, layout, scenario, compact);
      return;
    }

    const { cx, left, right, top, bottom, regionTop, xHalf, yScale, aotHeight, unit: u } = layout;
    const tdc = this.currentTdc();
    const tdcPos = tdc ? this.tdcScreen() : null;

    ctx.save();
    ctx.strokeStyle = COLORS.greenFaint;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1);
    ctx.beginPath();
    ctx.moveTo(left, regionTop);
    ctx.lineTo(right, regionTop);
    ctx.strokeStyle = COLORS.greenDim;
    ctx.stroke();
    ctx.restore();

    text(ctx, 'AOT', left + 5 * u, top + aotHeight / 2, {
      size: compact ? 8.5 : 8.5 * u,
      color: COLORS.greenDim,
    });

    for (const range of [20, 40, 60]) {
      const y = bottom - range * yScale;
      line(ctx, left, y, right, y, {
        color: COLORS.greenFaint,
        width: 1,
        alpha: 0.22,
        dash: [2 * u, 5 * u],
      });
      line(ctx, left, y, left + 7 * u, y, {
        color: COLORS.greenDim,
        width: 1,
      });
      text(ctx, String(range), left - 5 * u, y, {
        size: compact ? 10 : 10 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
    }

    for (const azimuth of [-60, -30, 30, 60]) {
      const x = cx + (azimuth / MAX_AZIMUTH_DEG) * xHalf;
      line(ctx, x, top, x, top + 6 * u, {
        color: COLORS.greenDim,
        width: 1,
      });
      line(ctx, x, bottom - 6 * u, x, bottom, {
        color: COLORS.greenDim,
        width: 1,
      });
      text(ctx, String(Math.abs(azimuth)), x, top - 7 * u, {
        size: compact ? 9.5 : 9.5 * u,
        color: COLORS.greenDim,
        align: 'center',
      });
    }

    line(ctx, cx, bottom, cx, regionTop, {
      color: COLORS.greenFaint,
      width: 1,
      alpha: 0.18,
      dash: [3 * u, 6 * u],
    });

    ctx.save();
    ctx.translate(cx, bottom);
    ctx.strokeStyle = COLORS.greenBright;
    ctx.lineWidth = 1.6 * u;
    ctx.beginPath();
    ctx.moveTo(0, -10 * u);
    ctx.lineTo(6 * u, 5 * u);
    ctx.lineTo(0, 2.5 * u);
    ctx.lineTo(-6 * u, 5 * u);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    circle(ctx, cx, bottom, 2 * u, {
      stroke: COLORS.greenBright,
      fill: COLORS.greenBright,
      width: 1,
    });

    this.renderBullseye(ctx, layout, scenario);

    const ranked = [...scenario.groups].sort((a, b) => a.rangeFromOwn - b.rangeFromOwn);
    const rankById = new Map(ranked.map((group, index) => [group.id, index + 1]));
    const highlightedTarget =
      this.state.highlight?.active && this.state.highlight?.c2TargetGroupId
        ? scenario.groups.find((group) => group.id === this.state.highlight.c2TargetGroupId)
        : null;

    for (const group of scenario.groups) {
      const groupPos = this.toScreen(group);
      const stemAngle = normalizeDeg(group.heading - group.bearingFromOwn) * DEG;
      const isSelectedGroup = group.id === this.state.selectedGroupId;
      vectorStem(ctx, groupPos.x, groupPos.y, stemAngle, 12 * u, {
        color: COLORS.red,
        width: 1.2 * u,
        alpha: isSelectedGroup ? 0.95 : 0.7,
      });

      const targets = this.contactTargets(group);
      for (const target of targets) {
        const pos = this.contactScreen(target);
        const isSelected = target.id === this.state.selectedTargetId;
        const isHover = target.id === this.hoverTargetId;
        drawHafu(ctx, pos.x, pos.y, {
          size: targets.length > 1 ? 6 * u : 7 * u,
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

    const selectedTarget = this.selectedTarget();
    if (selectedTarget) {
      const pos = this.contactScreen(selectedTarget);
      const targetY = pos.y;
      line(ctx, right - 9 * u, targetY, right, targetY, {
        color: COLORS.amber,
        width: 1.2 * u,
      });
      line(ctx, right - 3 * u, targetY - 4 * u, right, targetY, {
        color: COLORS.amber,
        width: 1.2 * u,
      });
      line(ctx, right - 3 * u, targetY + 4 * u, right, targetY, {
        color: COLORS.amber,
        width: 1.2 * u,
      });
      text(ctx, `Vc ${formatSigned(this.closureRate(selected))}`, right - 3 * u, targetY - 10 * u, {
        size: compact ? 9.5 : 9.5 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
    }

    if (!compact) {
      this.renderBullseyeReadout(ctx, layout, selected);
    }
    if (tdcPos) {
      this.drawTdcCursor(ctx, tdcPos.x, tdcPos.y, u);
    }

    this.renderTopAndBottom(ctx, layout, scenario, selected, compact);
  }

  drawTdcCursor(ctx, x, y, unit) {
    const halfWidth = 4.2 * unit;
    const halfHeight = 8 * unit;
    ctx.save();
    ctx.strokeStyle = COLORS.greenBright;
    ctx.lineWidth = 1.25 * unit;
    ctx.beginPath();
    ctx.moveTo(x - halfWidth, y - halfHeight);
    ctx.lineTo(x - halfWidth, y + halfHeight);
    ctx.moveTo(x + halfWidth, y - halfHeight);
    ctx.lineTo(x + halfWidth, y + halfHeight);
    ctx.stroke();
    ctx.restore();
  }

  renderBullseyeReadout(ctx, layout, selected) {
    const { left, regionTop, unit: u } = layout;
    const tdcBe = this.getTdcBullseye();
    const lsBe = this.getLsBullseye();
    const x = left + 7 * u;
    const y = regionTop + 8 * u;
    const width = 150 * u;
    const height = 40 * u;
    drawPanelBox(ctx, x, y, width, height, u);

    text(ctx, 'L&S BE', x + 7 * u, y + 14 * u, {
      size: 10 * u,
      color: COLORS.greenDim,
    });
    text(ctx, lsBe ? formatBullseyeShort(lsBe.bearing, lsBe.range) : '---/--', x + 52 * u, y + 14 * u, {
      size: 12.5 * u,
      color: lsBe ? COLORS.greenBright : COLORS.greenDim,
      weight: 'bold',
    });

    text(ctx, 'TDC BE', x + 7 * u, y + 30 * u, {
      size: 10 * u,
      color: COLORS.greenDim,
    });
    text(ctx, tdcBe ? formatBullseyeShort(tdcBe.bearing, tdcBe.range) : '---/--', x + 52 * u, y + 30 * u, {
      size: 12.5 * u,
      color: COLORS.green,
    });
  }

  renderBullseye(ctx, layout, scenario) {
    const { cx, bottom, yScale, xHalf, unit: u } = layout;
    const dx = -scenario.ownship.x;
    const dy = -scenario.ownship.y;
    const polar = cartesianToPolar(dx, dy);
    const rel = angleDelta(polar.bearing, scenario.ownship.heading);
    if (Math.abs(rel) > MAX_AZIMUTH_DEG || polar.range > MAX_RANGE_NM) return;
    const x = cx + (rel / MAX_AZIMUTH_DEG) * xHalf;
    const y = bottom - polar.range * yScale;
    circle(ctx, x, y, 4.2 * u, {
      stroke: COLORS.greenBright,
      width: 1.1 * u,
    });
    circle(ctx, x, y, 1.1 * u, {
      stroke: COLORS.greenBright,
      fill: COLORS.greenBright,
      width: 1,
    });
    northArrow(ctx, x, y, -scenario.ownship.heading * DEG, 13 * u, {
      color: COLORS.greenDim,
      width: 1,
      labelSize: 8 * u,
    });
    text(ctx, '59', x + 7 * u, y + 8 * u, {
      size: Math.max(10, 10 * u),
      color: COLORS.greenDim,
    });
  }

  renderExpanded(ctx, layout, scenario, compact) {
    const { cx, left, right, top, bottom, regionTop, xHalf, unit: u } = layout;
    const selectedGroup = this.selectedGroup();
    const selectedTarget = this.selectedTarget();
    if (!selectedGroup || !selectedTarget) return;
    const view = this.expandedView(selectedTarget);
    if (!view) return;

    ctx.save();
    ctx.strokeStyle = COLORS.greenFaint;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1);
    ctx.beginPath();
    ctx.moveTo(left, regionTop);
    ctx.lineTo(right, regionTop);
    ctx.strokeStyle = COLORS.greenDim;
    ctx.stroke();
    ctx.restore();

    text(ctx, 'AOT', left + 5 * u, top + layout.aotHeight / 2, {
      size: compact ? 8.5 : 8.5 * u,
      color: COLORS.greenDim,
    });

    for (let range = Math.ceil(view.rangeStart / 2) * 2; range < view.rangeEnd; range += 2) {
      if (range <= 0) continue;
      const y =
        bottom -
        ((range - view.rangeStart) / (view.rangeEnd - view.rangeStart)) *
          (bottom - regionTop);
      line(ctx, left, y, right, y, {
        color: COLORS.greenFaint,
        width: 1,
        alpha: 0.22,
        dash: [2 * u, 5 * u],
      });
      line(ctx, left, y, left + 7 * u, y, {
        color: COLORS.greenDim,
        width: 1,
      });
      text(ctx, String(range), left - 5 * u, y, {
        size: compact ? 10 : 10 * u,
        color: COLORS.greenDim,
        align: 'right',
      });
    }

    for (const offset of [-10, -5, 5, 10]) {
      const x = cx + (offset / view.azimuthHalf) * xHalf;
      line(ctx, x, top, x, top + 6 * u, {
        color: COLORS.greenDim,
        width: 1,
      });
      line(ctx, x, bottom - 6 * u, x, bottom, {
        color: COLORS.greenDim,
        width: 1,
      });
      text(ctx, String(Math.abs(offset)), x, top - 7 * u, {
        size: compact ? 9.5 : 9.5 * u,
        color: COLORS.greenDim,
        align: 'center',
      });
    }

    line(ctx, cx, bottom, cx, regionTop, {
      color: COLORS.greenFaint,
      width: 1,
      alpha: 0.18,
      dash: [3 * u, 6 * u],
    });

    const sort = scenario.sort?.targetGroupId === selectedGroup.id ? scenario.sort : null;
    if (sort) {
      text(ctx, `EXP  SORT ${sort.playerSide}`, left + 7 * u, bottom - 8 * u, {
        size: compact ? 10 : 9.5 * u,
        color: COLORS.greenBright,
      });
    } else {
      text(ctx, 'EXP  10 NM', left + 7 * u, bottom - 8 * u, {
        size: compact ? 10 : 9.5 * u,
        color: COLORS.greenBright,
      });
    }

    const ranked = [...scenario.groups].sort((a, b) => a.rangeFromOwn - b.rangeFromOwn);
    const rankById = new Map(ranked.map((group, index) => [group.id, index + 1]));

    for (const group of scenario.groups) {
      const groupPos = this.toScreen(group);
      const targets = this.contactTargets(group);
      const inView = targets.some((target) => {
        const pos = this.contactScreen(target);
        return (
          pos.x >= left - 20 * u &&
          pos.x <= right + 20 * u &&
          pos.y >= regionTop - 20 * u &&
          pos.y <= bottom + 20 * u
        );
      });
      if (!inView) continue;

      const stemAngle = normalizeDeg(group.heading - group.bearingFromOwn) * DEG;
      vectorStem(ctx, groupPos.x, groupPos.y, stemAngle, 12 * u, {
        color: COLORS.red,
        width: 1.2 * u,
        alpha: group.id === this.state.selectedGroupId ? 0.95 : 0.7,
      });

      for (const target of targets) {
        const pos = this.contactScreen(target);
        if (pos.x < left - 20 * u || pos.x > right + 20 * u) continue;
        if (pos.y < regionTop - 20 * u || pos.y > bottom + 20 * u) continue;
        const isSelected = target.id === this.state.selectedTargetId;
        const isHover = target.id === this.hoverTargetId;
        const playerSide = sort ? target.side === sort.playerSide : false;
        drawHafu(ctx, pos.x, pos.y, {
          size: targets.length > 1 ? 6 * u : 7 * u,
          selected: isSelected,
          hover: isHover,
          rank:
            targets.length === 1 && !isSelected
              ? rankById.get(group.id)
              : null,
          unit: u,
        });
        if (playerSide) {
          bracketBox(ctx, pos.x, pos.y, 11 * u, {
            color: COLORS.amber,
            width: 1.2 * u,
            alpha: 0.95,
          });
        }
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
        if (targets.length > 1) {
          const label = target.side === 'EASTERN' ? 'E' : target.side === 'WESTERN' ? 'W' : 'C';
          text(ctx, label, pos.x + 9 * u, pos.y - 8 * u, {
            size: compact ? 10 : 9.5 * u,
            color: playerSide ? COLORS.greenBright : COLORS.greenDim,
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

    const tdcPos = this.tdcScreen();
    this.drawTdcCursor(ctx, tdcPos.x, tdcPos.y, u);

    this.renderBullseyeReadout(ctx, layout, selectedGroup);
    text(ctx, `Vc ${formatSigned(this.closureRate(selectedGroup))}`, right - 3 * u, bottom - 8 * u, {
      size: compact ? 9.5 : 9.5 * u,
      color: COLORS.greenDim,
      align: 'right',
    });

    this.renderTopAndBottom(ctx, layout, scenario, selectedGroup, compact, true);
  }

  renderTopAndBottom(ctx, layout, scenario, selected, compact = false, expanded = false) {
    const { width, height, left, right, unit: u } = layout;
    const selectedTarget = this.selectedTarget();
    const bra = selectedTarget?.bra ?? selected?.bra;
    const selectedTrack = selected ? formatBearing3(selected.heading) : '----';
    const braText = bra
      ? `BRA ${formatBearing3(bra.bearing)}/${bra.range}`
      : 'BRA ---/--';

    if (compact) {
      const lsBe = this.getLsBullseye();
      const tdcBe = this.getTdcBullseye();
      text(ctx, 'L&S BE', 12, 12, {
        size: 10,
        color: COLORS.greenDim,
      });
      text(ctx, lsBe ? formatBullseyeShort(lsBe.bearing, lsBe.range) : '---/--', 12, 27, {
        size: 13,
        color: lsBe ? COLORS.greenBright : COLORS.greenDim,
        weight: 'bold',
      });
      text(ctx, 'TDC BE', 12, 42, {
        size: 10,
        color: COLORS.greenDim,
      });
      text(ctx, tdcBe ? formatBullseyeShort(tdcBe.bearing, tdcBe.range) : '---/--', 12, 57, {
        size: 12.5,
        color: COLORS.green,
      });
      text(ctx, expanded ? '10' : '80', right, 12, {
        size: 12,
        color: COLORS.greenBright,
        align: 'right',
      });
      text(ctx, expanded ? 'SCL 10' : 'SCL', right, 27, {
        size: 9,
        color: COLORS.greenDim,
        align: 'right',
      });

      text(ctx, 'OWN BE', left, height - 38, {
        size: 10,
        color: COLORS.greenDim,
      });
      text(ctx, formatBullseyeShort(scenario.ownBe.bearing, scenario.ownBe.range), left, height - 22, {
        size: 12,
        color: COLORS.greenBright,
        weight: 'bold',
      });
      text(ctx, 'A/A WP 59', width / 2, height - 22, {
        size: 9.5,
        color: COLORS.greenDim,
        align: 'center',
      });
      text(ctx, braText, right, height - 22, {
        size: 9.5,
        color: selected ? COLORS.green : COLORS.greenDim,
        align: 'right',
      });
      return;
    }

    text(ctx, expanded ? 'RDR ATTK  EXP' : 'RDR ATTK', width / 2, 21 * u, {
      size: 17 * u,
      color: COLORS.green,
      align: 'center',
      weight: 'bold',
    });

    text(ctx, 'L&S', left, 40 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
    });
    text(ctx, selectedTrack, left, 54 * u, {
      size: 13 * u,
      color: COLORS.greenBright,
      weight: 'bold',
    });
    text(ctx, '4B 40', left, 66 * u, {
      size: 9.5 * u,
      color: COLORS.greenDim,
    });

    text(ctx, expanded ? '10' : '80', right, 40 * u, {
      size: 16 * u,
      color: COLORS.greenBright,
      align: 'right',
      weight: 'bold',
    });
    text(ctx, expanded ? 'SCL 10' : 'SCL', right, 54 * u, {
      size: 9.5 * u,
      color: COLORS.greenDim,
      align: 'right',
    });

    text(ctx, 'OWN BE', left, height - 39 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
    });
    text(ctx, formatBullseyeShort(scenario.ownBe.bearing, scenario.ownBe.range), left, height - 22 * u, {
      size: 14 * u,
      color: COLORS.greenBright,
      weight: 'bold',
    });

    text(ctx, 'A/A WP 59', width / 2, height - 22 * u, {
      size: 10.5 * u,
      color: COLORS.greenDim,
      align: 'center',
    });

    text(ctx, braText, right, height - 22 * u, {
      size: 10.5 * u,
      color: selected ? COLORS.green : COLORS.greenDim,
      align: 'right',
    });
  }

  renderStandby(ctx, width, height, layout) {
    const { unit: u, left, right, top, bottom } = layout;
    ctx.save();
    ctx.strokeStyle = COLORS.greenFaint;
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, right - left, bottom - top);
    ctx.restore();
    text(ctx, expanded ? 'RDR ATTK  EXP' : 'RDR ATTK', width / 2, 21 * u, {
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
    text(ctx, 'NO RADAR DATA', width / 2, height / 2 + 24 * u, {
      size: 9 * u,
      color: COLORS.greenDim,
      align: 'center',
    });
    diamond(ctx, width / 2, height / 2 - 42 * u, 6 * u, {
      stroke: COLORS.red,
      width: 1.2 * u,
    });
  }
}
