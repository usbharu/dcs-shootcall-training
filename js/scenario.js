import {
  addVec,
  bearingBetween,
  cartesianToPolar,
  compass8,
  compass8FromVector,
  mulberry32,
  normalizeDeg,
  pick,
  polarToCartesian,
  randomFloat,
  randomInt,
  scaleVec,
  shuffled,
  unitFromPolar,
  weightedPick,
} from './geometry.js';
import {
  buildC2Messages,
  buildFlightMessages,
  buildFormationCall,
  buildOtherFlightMessage,
  buildShotCall,
  buildSortAck,
  buildSortMessages,
  buildTargetingAck,
} from './calls.js';
import { validateC2Communications } from './validate.js';

const FORMATION_TYPES = [
  { variant: 'AZIMUTH_2', kind: 'AZIMUTH', count: 2, weight: 3 },
  { variant: 'RANGE_2', kind: 'RANGE', count: 2, weight: 3 },
  { variant: 'WALL_3', kind: 'WALL', count: 3, weight: 3 },
  { variant: 'VIC_3', kind: 'VIC', count: 3, weight: 3 },
  { variant: 'CHAMPAGNE_3', kind: 'CHAMPAGNE', count: 3, weight: 2 },
  { variant: 'BOX_4', kind: 'BOX', count: 4, weight: 2 },
];

const AIRCRAFT_TYPES = ['FLANKER', 'FULCRUM', 'SU-30', 'J-11', 'MIG-29', 'FOXBAT'];
const ASPECTS = [
  { aspect: 'HOT', weight: 48 },
  { aspect: 'FLANK', weight: 27 },
  { aspect: 'BEAM', weight: 15 },
  { aspect: 'DRAG', weight: 10 },
];

export const CONTROLLER = 'GAMBLER';
const PLAYER_ELEMENTS = [
  {
    lead: 'HORNET 1-1',
    player: 'HORNET 1-2',
    otherLead: 'HORNET 1-3',
    otherWing: 'HORNET 1-4',
  },
  {
    lead: 'HORNET 1-3',
    player: 'HORNET 1-4',
    otherLead: 'HORNET 1-1',
    otherWing: 'HORNET 1-2',
  },
];
const OTHER_FLIGHT_NAMES = ['VIPER', 'COBRA', 'EAGLE', 'RAPTOR'];
const SORT_CHANCE = 1 / 3;

export function randomSeed() {
  if (globalThis.crypto?.getRandomValues) {
    const values = new Uint32Array(1);
    globalThis.crypto.getRandomValues(values);
    return values[0];
  }
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

function chooseFormation(rng) {
  return weightedPick(rng, FORMATION_TYPES);
}

function formationDimensions(rng, variant) {
  switch (variant) {
    case 'AZIMUTH_2':
      return { width: pick(rng, [20, 25, 30]), depth: 0 };
    case 'RANGE_2':
      return { width: 0, depth: pick(rng, [10, 15, 20]) };
    case 'WALL_3':
      return { width: pick(rng, [25, 30, 35]), depth: 0 };
    case 'VIC_3':
      return { width: pick(rng, [20, 25, 30]), depth: pick(rng, [10, 15]) };
    case 'CHAMPAGNE_3':
      return { width: pick(rng, [20, 25, 30]), depth: pick(rng, [10, 15]) };
    case 'BOX_4':
      return { width: pick(rng, [20, 25, 30]), depth: pick(rng, [15, 20]) };
    default:
      return { width: 0, depth: 0 };
  }
}

function offsetsForFormation(variant, width, depth) {
  switch (variant) {
    case 'AZIMUTH_2':
      return [
        { lateral: -width / 2, depth: 0, role: 'SIDE' },
        { lateral: width / 2, depth: 0, role: 'SIDE' },
      ];
    case 'RANGE_2':
      return [
        { lateral: 0, depth: -depth / 2, role: 'LEAD' },
        { lateral: 0, depth: depth / 2, role: 'TRAIL' },
      ];
    case 'WALL_3':
      return [
        { lateral: -width / 2, depth: 0, role: 'SIDE' },
        { lateral: 0, depth: 0, role: 'MIDDLE' },
        { lateral: width / 2, depth: 0, role: 'SIDE' },
      ];
    case 'VIC_3':
      return [
        { lateral: 0, depth: -depth / 2, role: 'LEAD' },
        { lateral: -width / 2, depth: depth / 2, role: 'TRAIL' },
        { lateral: width / 2, depth: depth / 2, role: 'TRAIL' },
      ];
    case 'CHAMPAGNE_3':
      return [
        { lateral: -width / 2, depth: -depth / 2, role: 'LEAD' },
        { lateral: width / 2, depth: -depth / 2, role: 'LEAD' },
        { lateral: 0, depth: depth / 2, role: 'TRAIL' },
      ];
    case 'BOX_4':
      return [
        { lateral: -width / 2, depth: -depth / 2, role: 'LEAD' },
        { lateral: width / 2, depth: -depth / 2, role: 'LEAD' },
        { lateral: -width / 2, depth: depth / 2, role: 'TRAIL' },
        { lateral: width / 2, depth: depth / 2, role: 'TRAIL' },
      ];
    default:
      return [];
  }
}

function cardinalLateral(v, lateral) {
  if (Math.abs(lateral) < 0.001) return null;
  const sign = Math.sign(lateral);
  return compass8FromVector(v.x * sign, v.y * sign);
}

function groupNameFor(variant, role, lateral, v) {
  const cardinal = cardinalLateral(v, lateral);
  switch (variant) {
    case 'AZIMUTH_2':
      return cardinal ? `${cardinal} GROUP` : 'SIDE GROUP';
    case 'RANGE_2':
      return role === 'LEAD' ? 'LEAD GROUP' : 'TRAIL GROUP';
    case 'WALL_3':
      return role === 'MIDDLE' ? 'MIDDLE GROUP' : cardinal ? `${cardinal} GROUP` : 'SIDE GROUP';
    case 'VIC_3':
      return role === 'LEAD'
        ? 'LEAD GROUP'
        : cardinal
          ? `${cardinal} TRAIL GROUP`
          : 'TRAIL GROUP';
    case 'CHAMPAGNE_3':
      return role === 'TRAIL'
        ? 'TRAIL GROUP'
        : cardinal
          ? `${cardinal} LEAD GROUP`
          : 'LEAD GROUP';
    case 'BOX_4':
      if (role === 'LEAD') {
        return cardinal ? `${cardinal} LEAD GROUP` : 'LEAD GROUP';
      }
      return cardinal ? `${cardinal} TRAIL GROUP` : 'TRAIL GROUP';
    default:
      return role === 'LEAD' ? 'LEAD GROUP' : 'TRAIL GROUP';
  }
}

function targetHeading(rng, ownship, position, aspect) {
  const lineOfSight = bearingBetween(position, ownship);
  const spread = (min, max) => randomFloat(rng, min, max) * (rng() < 0.5 ? -1 : 1);
  switch (aspect) {
    case 'HOT':
      return normalizeDeg(lineOfSight + spread(0, 22));
    case 'FLANK':
      return normalizeDeg(lineOfSight + (rng() < 0.5 ? 1 : -1) * randomFloat(rng, 55, 120));
    case 'BEAM':
      return normalizeDeg(lineOfSight + (rng() < 0.5 ? 1 : -1) * randomFloat(rng, 78, 102));
    case 'DRAG':
      return normalizeDeg(lineOfSight + 180 + spread(0, 22));
    default:
      return normalizeDeg(lineOfSight + 180);
  }
}

export function generateScenario({
  seed = randomSeed(),
  difficulty = 'EASY',
  otherFlightEnabled = true,
  sortPattern = 'random',
} = {}) {
  const rng = mulberry32(seed >>> 0);
  const element = pick(rng, PLAYER_ELEMENTS);
  const otherFlight = { callsign: `${pick(rng, OTHER_FLIGHT_NAMES)} 2-1` };
  const sortActive =
    sortPattern === 'on' || (sortPattern === 'random' && rng() < SORT_CHANCE);
  const sortPlayerSide = pick(rng, ['EASTERN', 'WESTERN']);
  const sortOtherSide = sortPlayerSide === 'EASTERN' ? 'WESTERN' : 'EASTERN';
  const ownBearing = randomFloat(rng, 0, 360);
  const ownRange = randomFloat(rng, 18, 35);
  const ownPosition = polarToCartesian(ownBearing, ownRange);
  const ownship = {
    x: ownPosition.x,
    y: ownPosition.y,
    heading: randomFloat(rng, 0, 360),
    alt: 25000,
    speed: 420,
    callsign: element.player,
  };

  const formationType = chooseFormation(rng);
  const dimensions = formationDimensions(rng, formationType.variant);
  const { width, depth } = dimensions;
  const centerBearing = normalizeDeg(ownship.heading + randomFloat(rng, -22, 22));
  const centerRange = randomFloat(rng, 40, 50);
  const centerOffset = polarToCartesian(centerBearing, centerRange);
  const center = {
    x: ownship.x + centerOffset.x,
    y: ownship.y + centerOffset.y,
  };
  const axisBearing = bearingBetween(ownship, center);
  const u = unitFromPolar(axisBearing);
  const v = { x: u.y, y: -u.x };

  const offsets = offsetsForFormation(formationType.variant, width, depth);

  const altChoices = shuffled(
    rng,
    Array.from({ length: 29 }, (_, index) => (index + 10) * 1000),
  );

  const baseGroups = offsets.map((offset, index) => {
    const position = addVec(
      center,
      addVec(scaleVec(u, offset.depth), scaleVec(v, offset.lateral)),
    );
    const bePolar = cartesianToPolar(position.x, position.y);
    const braPolar = cartesianToPolar(position.x - ownship.x, position.y - ownship.y);
    const aspectChoice = weightedPick(rng, ASPECTS).aspect;
    const heading = targetHeading(rng, ownship, position, aspectChoice);
    const name = groupNameFor(formationType.variant, offset.role, offset.lateral, v);
    const contactsRoll = rng();
    const contacts = contactsRoll < 0.62 ? 1 : contactsRoll < 0.86 ? 2 : 3;
    return {
      id: `g${index + 1}`,
      formationIndex: index,
      name,
      role: offset.role,
      lateral: offset.lateral,
      depth: offset.depth,
      x: position.x,
      y: position.y,
      alt: altChoices[index],
      heading,
      speed: randomInt(rng, 380, 560),
      type: pick(rng, AIRCRAFT_TYPES),
      contacts,
      declaration: 'HOSTILE',
      aspect: aspectChoice,
      trackName: compass8(heading),
      be: {
        bearing: Math.round(bePolar.bearing) % 360,
        range: Math.max(1, Math.round(bePolar.range)),
      },
      bra: {
        bearing: Math.round(braPolar.bearing) % 360,
        range: Math.max(1, Math.round(braPolar.range)),
      },
      rangeFromOwn: braPolar.range,
      bearingFromOwn: braPolar.bearing,
      rangeFromBullseye: bePolar.range,
    };
  });

  const groups = baseGroups
    .map((group, index) => ({ ...group, id: `g${index + 1}` }))
    .sort((a, b) => a.formationIndex - b.formationIndex);

  const anchor = groups.reduce(
    (best, group) => (group.rangeFromOwn < best.rangeFromOwn ? group : best),
    groups[0],
  );
  const target =
    rng() < 0.62
      ? anchor
      : pick(rng, groups.filter((group) => group.id !== anchor.id));

  if (sortActive) {
    target.contacts = 2;
  }

  for (const group of groups) {
    const offsets =
      group.contacts === 1
        ? [0]
        : group.contacts === 2
          ? [-1.2, 1.2]
          : [-1.2, 0, 1.2];
    group.contactTargets = offsets.map((offsetNm, index) => {
      const world = { x: group.x + offsetNm, y: group.y };
      const bePolar = cartesianToPolar(world.x, world.y);
      const braPolar = cartesianToPolar(
        world.x - ownship.x,
        world.y - ownship.y,
      );
      return {
        id: `${group.id}-t${index}`,
        groupId: group.id,
        index,
        side: offsetNm < 0 ? 'WESTERN' : offsetNm > 0 ? 'EASTERN' : 'CENTER',
        offsetNm,
        x: group.x,
        y: group.y,
        be: {
          bearing: Math.round(bePolar.bearing) % 360,
          range: Math.max(1, Math.round(bePolar.range)),
        },
        bra: {
          bearing: Math.round(braPolar.bearing) % 360,
          range: Math.max(1, Math.round(braPolar.range)),
        },
        alt: group.alt,
        speed: group.speed,
        heading: group.heading,
        rangeFromOwn: braPolar.range,
        bearingFromOwn: braPolar.bearing,
      };
    });
  }

  const sort = sortActive
    ? {
        targetGroupId: target.id,
        targetName: target.name,
        playerSide: sortPlayerSide,
        otherSide: sortOtherSide,
        contacts: target.contactTargets,
      }
    : null;

  const formation = {
    variant: formationType.variant,
    kind: formationType.kind,
    count: formationType.count,
    label: formationType.kind,
    width,
    depth,
    separation: formationType.kind === 'AZIMUTH' ? width : depth,
    axisBearing,
    center,
  };
  formation.call = buildFormationCall(formation);

  const scenario = {
    seed: seed >>> 0,
    callsign: element.player,
    flightLead: element.lead,
    otherElementLead: element.otherLead,
    otherElementWingman: element.otherWing,
    controller: CONTROLLER,
    otherFlight: otherFlightEnabled ? otherFlight : null,
    difficulty,
    ownship,
    bullseye: { name: 'BULLSEYE', waypoint: 59, x: 0, y: 0 },
    ownBe: {
      bearing: Math.round(ownBearing) % 360,
      range: Math.max(1, Math.round(ownRange)),
    },
    formation,
    groups,
    anchorGroupId: anchor.id,
    c2TargetGroupId: target.id,
    c2TargetName: target.name,
    c2Messages: [],
    flightMessages: [],
    otherFlightMessage: null,
    sort,
    sortAck: null,
    sortMessages: [],
    radioSequence: [],
    answers: {},
    contactAnswers: {},
    targetAnswer: null,
    targetingAck: null,
    validation: null,
  };

  scenario.c2Messages = buildC2Messages(scenario, difficulty);
  scenario.flightMessages = buildFlightMessages(scenario);
  scenario.otherFlightMessage = scenario.otherFlight
    ? buildOtherFlightMessage(scenario)
    : null;
  scenario.sortAck = buildSortAck(scenario);
  scenario.sortMessages = buildSortMessages(scenario);
  scenario.radioSequence = [
    scenario.flightMessages[0],
    scenario.c2Messages[0],
    scenario.flightMessages[1],
    ...(scenario.otherFlightMessage ? [scenario.otherFlightMessage] : []),
    scenario.c2Messages[1],
    ...scenario.sortMessages,
  ];
  scenario.answers = Object.fromEntries(
    groups.map((group) => [
      group.id,
      buildShotCall(scenario, group, group.contactTargets[0]),
    ]),
  );
  scenario.contactAnswers = Object.fromEntries(
    groups.flatMap((group) =>
      group.contactTargets.map((contact) => [
        contact.id,
        buildShotCall(scenario, group, contact),
      ]),
    ),
  );
  scenario.targetAnswer = buildShotCall(
    scenario,
    target,
    target.contactTargets[0],
  );
  scenario.targetingAck = buildTargetingAck(scenario, target);

  return scenario;
}

export function createScenario({
  seed,
  difficulty = 'EASY',
  maxAttempts = 40,
  otherFlightEnabled = true,
  sortPattern = 'random',
} = {}) {
  const baseSeed = (seed ?? randomSeed()) >>> 0;
  const attempts = [];

  for (let index = 0; index < maxAttempts; index += 1) {
    const attemptSeed = (baseSeed + index) >>> 0;
    const scenario = generateScenario({
      seed: attemptSeed,
      difficulty,
      otherFlightEnabled,
      sortPattern,
    });
    const report = validateC2Communications(scenario);
    attempts.push({ seed: attemptSeed, ok: report.ok, errors: report.errors });
    if (report.ok) {
      scenario.seed = attemptSeed;
      scenario.validation = report;
      return scenario;
    }
    if (globalThis.console?.warn) {
      console.warn('[TAC C2 VALIDATION] rejected scenario', attemptSeed, report.errors);
    }
  }

  const error = new Error('TAC C2 communication validation failed for every scenario attempt');
  error.attempts = attempts;
  throw error;
}
