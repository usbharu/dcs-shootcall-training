import {
  angleDelta,
  bearingBetween,
  cartesianToPolar,
  compass8,
  rangeBetween,
  subtractVec,
  unitFromPolar,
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
  resolveTrackMode,
} from './calls.js';
import {
  formatAltitudeWords,
  formatBullseyeDigits,
  formatBullseyeForSpeech,
  formatBullseyeShort,
  formatCallsignForSpeech,
  integerToWords,
} from './format.js';

const TOLERANCE_NM = 0.9;
const FORBIDDEN_TOKENS = ['undefined', 'NaN', '[object', 'null'];

function forbiddenToken(value) {
  if (typeof value !== 'string') return null;
  return FORBIDDEN_TOKENS.find((token) => value.includes(token)) ?? null;
}

function projectOffset(formation, group) {
  const u = unitFromPolar(formation.axisBearing);
  const v = { x: u.y, y: -u.x };
  const offset = subtractVec(group, formation.center);
  return {
    depth: offset.x * u.x + offset.y * u.y,
    lateral: offset.x * v.x + offset.y * v.y,
  };
}

function closeTo(actual, expected, tolerance = TOLERANCE_NM) {
  return Math.abs(actual - expected) <= tolerance;
}

function contactsFillIn(group) {
  if (group.contacts >= 3) {
    return `, HEAVY, ${integerToWords(group.contacts)} CONTACTS`;
  }
  if (group.contacts === 2) {
    return ', TWO CONTACTS';
  }
  return '';
}

function expectedGroupText(group, includeBe, trackMode) {
  const fillIns = contactsFillIn(group);
  const designation = includeBe
    ? `${group.name} BULLSEYE ${formatBullseyeDigits(group.be.bearing, group.be.range)}`
    : group.name;
  const trackText = trackMode === 'PER_GROUP' ? `, TRACK ${group.trackName}` : '';
  return `${designation}, ${formatAltitudeWords(group.alt)}${trackText}, HOSTILE${fillIns}.`;
}

function expectedGroupSpeak(group, includeBe, trackMode) {
  const fillIns = contactsFillIn(group);
  const designation = includeBe
    ? `${group.name} BULLSEYE ${formatBullseyeForSpeech(group.be.bearing, group.be.range)}`
    : group.name;
  const trackText = trackMode === 'PER_GROUP' ? `, TRACK ${group.trackName}` : '';
  return `${designation}, ${formatAltitudeWords(group.alt).toLowerCase()}${trackText}, HOSTILE${fillIns}.`;
}

function answerText(scenario, group, target = null) {
  const be = target?.be ?? group.be;
  const alt = target?.alt ?? group.alt;
  return `${scenario.callsign}, FOX 3 ${group.name} BULLSEYE ${formatBullseyeDigits(be.bearing, be.range)}, ${formatAltitudeWords(alt)}, HOSTILE.`;
}

function validateGroupNaming(scenario, addError) {
  const { formation, groups } = scenario;
  const names = groups.map((group) => group.name);
  if (new Set(names).size !== names.length) {
    addError('GROUP names are not unique');
  }
  if (groups.some((group) => !/^[A-Z -]+ GROUP$/.test(group.name))) {
    addError('GROUP name is not in AFTTP cardinal/range form');
  }

  const count = (suffix) => names.filter((name) => name.endsWith(suffix)).length;
  switch (formation.kind) {
    case 'AZIMUTH':
      if (names.length !== 2) addError('AZIMUTH must have two GROUPs');
      if (count('LEAD GROUP') + count('TRAIL GROUP') + count('MIDDLE GROUP') !== 0) {
        addError('AZIMUTH must use cardinal GROUP names');
      }
      break;
    case 'RANGE':
      if (count('LEAD GROUP') !== 1 || count('TRAIL GROUP') !== 1) {
        addError('RANGE must use LEAD GROUP and TRAIL GROUP');
      }
      break;
    case 'WALL':
      if (names.length !== 3) addError('WALL must have three GROUPs');
      if (count('MIDDLE GROUP') !== 1) addError('WALL must have one MIDDLE GROUP');
      if (count('LEAD GROUP') + count('TRAIL GROUP') !== 0) {
        addError('WALL outer GROUPs must use cardinal GROUP names');
      }
      break;
    case 'VIC':
      if (count('LEAD GROUP') !== 1 || count('TRAIL GROUP') !== 2) {
        addError('VIC must have one LEAD GROUP and two TRAIL GROUPs');
      }
      break;
    case 'CHAMPAGNE':
      if (count('LEAD GROUP') !== 2 || count('TRAIL GROUP') !== 1) {
        addError('CHAMPAGNE must have two LEAD GROUPs and one TRAIL GROUP');
      }
      break;
    case 'BOX':
      if (count('LEAD GROUP') !== 2 || count('TRAIL GROUP') !== 2) {
        addError('BOX must have two LEAD GROUPs and two TRAIL GROUPs');
      }
      break;
    default:
      addError(`Unknown formation kind: ${formation.kind}`);
  }

  for (const group of groups) {
    if (group.role === 'LEAD' && !group.name.endsWith('LEAD GROUP') && group.name !== 'LEAD GROUP') {
      addError(`${group.name} does not match LEAD role`);
    }
    if (group.role === 'TRAIL' && !group.name.endsWith('TRAIL GROUP')) {
      addError(`${group.name} does not match TRAIL role`);
    }
    if (group.role === 'MIDDLE' && group.name !== 'MIDDLE GROUP') {
      addError(`${group.name} does not match MIDDLE role`);
    }
    if (
      group.role === 'SIDE' &&
      /(?:LEAD|TRAIL|MIDDLE) GROUP$/.test(group.name)
    ) {
      addError(`${group.name} must use a cardinal GROUP name for a SIDE role`);
    }
  }
}

function validateFormationGeometry(scenario, addError) {
  const { formation, groups } = scenario;
  const expected = [];
  switch (formation.kind) {
    case 'AZIMUTH':
      expected.push(
        { depth: 0, lateral: -formation.width / 2 },
        { depth: 0, lateral: formation.width / 2 },
      );
      break;
    case 'RANGE':
      expected.push(
        { depth: -formation.depth / 2, lateral: 0 },
        { depth: formation.depth / 2, lateral: 0 },
      );
      break;
    case 'WALL':
      expected.push(
        { depth: 0, lateral: -formation.width / 2 },
        { depth: 0, lateral: 0 },
        { depth: 0, lateral: formation.width / 2 },
      );
      break;
    case 'VIC':
      expected.push(
        { depth: -formation.depth / 2, lateral: 0 },
        { depth: formation.depth / 2, lateral: -formation.width / 2 },
        { depth: formation.depth / 2, lateral: formation.width / 2 },
      );
      break;
    case 'CHAMPAGNE':
      expected.push(
        { depth: -formation.depth / 2, lateral: -formation.width / 2 },
        { depth: -formation.depth / 2, lateral: formation.width / 2 },
        { depth: formation.depth / 2, lateral: 0 },
      );
      break;
    case 'BOX':
      expected.push(
        { depth: -formation.depth / 2, lateral: -formation.width / 2 },
        { depth: -formation.depth / 2, lateral: formation.width / 2 },
        { depth: formation.depth / 2, lateral: -formation.width / 2 },
        { depth: formation.depth / 2, lateral: formation.width / 2 },
      );
      break;
    default:
      addError(`Unknown formation kind: ${formation.kind}`);
      return;
  }

  if (expected.length !== groups.length) {
    addError('Formation geometry does not match GROUP count');
    return;
  }

  for (const expectedOffset of expected) {
    const matched = groups.some((group) => {
      const actual = projectOffset(formation, group);
      return (
        closeTo(actual.depth, expectedOffset.depth) &&
        closeTo(actual.lateral, expectedOffset.lateral)
      );
    });
    if (!matched) {
      addError(
        `Formation geometry mismatch: expected depth ${expectedOffset.depth.toFixed(1)} lateral ${expectedOffset.lateral.toFixed(1)}`,
      );
    }
  }

  if (![0, 1].includes(Math.abs(formation.width) % 5)) {
    addError('Formation width is not a 5 nm increment');
  }
  if (![0, 1].includes(Math.abs(formation.depth) % 5)) {
    addError('Formation depth is not a 5 nm increment');
  }
}

function validateGroups(scenario, addError, addWarning) {
  const { groups, ownship, formation, bullseye } = scenario;
  if (![2, 3, 4].includes(groups.length)) {
    addError(`Expected 2-4 GROUPs, got ${groups.length}`);
  }
  if (formation.count !== groups.length) {
    addError('Formation count does not match GROUP count');
  }
  if (formation.call !== buildFormationCall(formation)) {
    addError('C2 formation call does not match formation data');
  }

  const ids = new Set();
  const names = new Set();
  const altitudes = new Set();
  for (const group of groups) {
    if (ids.has(group.id)) addError(`Duplicate GROUP id: ${group.id}`);
    ids.add(group.id);
    if (names.has(group.name)) addError(`Duplicate GROUP name: ${group.name}`);
    names.add(group.name);
    if (altitudes.has(group.alt)) addWarning(`Duplicate GROUP altitude: ${group.alt}`);
    altitudes.add(group.alt);

    if (group.declaration !== 'HOSTILE') {
      addError(`${group.name} is not declared HOSTILE`);
    }
    if (!Number.isFinite(group.alt) || group.alt < 10000 || group.alt > 39000 || group.alt % 1000 !== 0) {
      addError(`${group.name} altitude is invalid: ${group.alt}`);
    }
    if (!Number.isFinite(group.heading) || group.heading < 0 || group.heading >= 360) {
      addError(`${group.name} heading is invalid`);
    }
    if (!Number.isFinite(group.speed) || group.speed < 250 || group.speed > 700) {
      addError(`${group.name} speed is invalid`);
    }
    if (group.trackName !== compass8(group.heading)) {
      addError(`${group.name} track name does not match heading`);
    }
    if (group.aspect === 'HOT') {
      const losToOwn = bearingBetween(group, ownship);
      if (Math.abs(angleDelta(group.heading, losToOwn)) > 45) {
        addError(`${group.name} HOT aspect is stale for its heading`);
      }
    }
    if (!Number.isInteger(group.contacts) || group.contacts < 1 || group.contacts > 3) {
      addError(`${group.name} contact count is invalid`);
    }
    if (
      !Array.isArray(group.contactTargets) ||
      group.contactTargets.length !== group.contacts
    ) {
      addError(`${group.name} contact target count is invalid`);
    } else {
      const targetIds = new Set();
      for (const target of group.contactTargets) {
        if (target.groupId !== group.id || targetIds.has(target.id)) {
          addError(`${group.name} contact target identity is invalid`);
        }
        if (!Number.isFinite(target.offsetNm) || Math.abs(target.offsetNm) > 2) {
          addError(`${group.name} contact target offset is invalid`);
        }
        targetIds.add(target.id);
      }
    }

    const saRange = rangeBetween(ownship, group);
    const beRange = rangeBetween(bullseye, group);
    if (Math.abs(saRange - group.rangeFromOwn) > 0.05) {
      addError(`${group.name} rangeFromOwn is stale`);
    }
    if (Math.abs(beRange - group.rangeFromBullseye) > 0.05) {
      addError(`${group.name} rangeFromBullseye is stale`);
    }
    if (group.rangeFromOwn < 5 || group.rangeFromOwn > 79) {
      addError(`${group.name} is outside the 80 nm SA display`);
    }
    if (Math.abs(angleDelta(group.bearingFromOwn, ownship.heading)) > 69) {
      addError(`${group.name} is outside the RDR ATTK azimuth limits`);
    }
    if (beRange < 6) {
      addError(`${group.name} is too close to BULLSEYE (use AT BULLSEYE rule)`);
    }

    const roundedBe = cartesianToPolar(group.x, group.y);
    if (Math.abs(group.be.bearing - Math.round(roundedBe.bearing) % 360) > 1) {
      addError(`${group.name} BULLSEYE bearing is stale`);
    }
    if (Math.abs(group.be.range - Math.max(1, Math.round(roundedBe.range))) > 1) {
      addError(`${group.name} BULLSEYE range is stale`);
    }
    const roundedBra = cartesianToPolar(group.x - ownship.x, group.y - ownship.y);
    if (Math.abs(group.bra.bearing - Math.round(roundedBra.bearing) % 360) > 1) {
      addError(`${group.name} BRA bearing is stale`);
    }
    if (Math.abs(group.bra.range - Math.max(1, Math.round(roundedBra.range))) > 1) {
      addError(`${group.name} BRA range is stale`);
    }
  }

  if (scenario.ownBe.bearing !== Math.round(cartesianToPolar(ownship.x, ownship.y).bearing) % 360) {
    addError('Ownship BULLSEYE bearing is stale');
  }
  if (scenario.ownBe.range !== Math.max(1, Math.round(cartesianToPolar(ownship.x, ownship.y).range))) {
    addError('Ownship BULLSEYE range is stale');
  }

  for (let i = 0; i < groups.length; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      if (rangeBetween(groups[i], groups[j]) < 6) {
        addError(`${groups[i].name} and ${groups[j].name} are too close together`);
      }
    }
  }
}

function validateC2Messages(scenario, addError) {
  const { groups, c2Messages, difficulty, callsign, anchorGroupId } = scenario;
  if (!Array.isArray(c2Messages) || c2Messages.length !== 2) {
    addError('C2 must contain exactly a PICTURE and a TARGET message');
    return;
  }
  const [picture, directive] = c2Messages;
  if (picture.kind !== 'picture' || directive.kind !== 'target') {
    addError('C2 message order must be PICTURE then TARGET');
  }
  if (picture.speaker !== scenario.controller || directive.speaker !== scenario.controller) {
    addError('C2 speaker is not the controller');
  }
  if (
    picture.net !== 'c2' ||
    picture.voice !== 'c2' ||
    directive.net !== 'c2' ||
    directive.voice !== 'c2'
  ) {
    addError('C2 net/voice mapping is wrong');
  }

  const expectedMessages = buildC2Messages(scenario, difficulty);
  if (JSON.stringify(expectedMessages) !== JSON.stringify(c2Messages)) {
    addError('Stored C2 messages are stale or inconsistent with scenario data');
  }

  const target = groups.find((group) => group.id === scenario.c2TargetGroupId);
  if (!target) {
    addError('C2 TARGET GROUP does not exist');
    return;
  }
  const { trackMode, commonTrack } = resolveTrackMode(groups);
  if (picture.trackMode !== trackMode) {
    addError(`C2 track mode mismatch: expected ${trackMode}, got ${picture.trackMode}`);
  }
  if (picture.commonTrack !== commonTrack) {
    addError('C2 common TRACK direction mismatch');
  }
  if (!groups.some((group) => group.id === anchorGroupId)) {
    addError('C2 anchor GROUP does not exist');
  }
  if (picture.anchorGroupId !== anchorGroupId) {
    addError('C2 PICTURE anchor does not match scenario anchor');
  }

  if (picture.groups[0]?.groupId !== anchorGroupId) {
    addError('C2 PICTURE does not lead with the anchor GROUP');
  }

  const included = picture.groups.filter((entry) => entry.includeBe);
  if (difficulty === 'EASY') {
    if (included.length !== groups.length) {
      addError('EASY PICTURE must include BULLSEYE for every GROUP');
    }
  } else if (included.length !== 1 || included[0].groupId !== anchorGroupId) {
    addError('HARD PICTURE must include BULLSEYE for the anchor GROUP only');
  }

  for (const entry of picture.groups) {
    const group = groups.find((item) => item.id === entry.groupId);
    if (!group) {
      addError(`C2 PICTURE references unknown GROUP: ${entry.groupId}`);
      continue;
    }
    if (entry.name !== group.name) {
      addError(`C2 GROUP name mismatch: ${entry.name} vs ${group.name}`);
    }
    const beDigits = formatBullseyeDigits(group.be.bearing, group.be.range);
    const beShort = formatBullseyeShort(group.be.bearing, group.be.range);
    const beVoice = formatBullseyeForSpeech(group.be.bearing, group.be.range);
    if (entry.beDigits !== beDigits) addError(`${group.name} C2 BULLSEYE digits mismatch`);
    if (entry.beShort !== beShort) addError(`${group.name} C2 BULLSEYE short mismatch`);
    if (entry.beVoice !== beVoice) addError(`${group.name} C2 BULLSEYE voice mismatch`);
    if (entry.altFeet !== group.alt) addError(`${group.name} C2 altitude mismatch`);
    if (entry.altWords !== formatAltitudeWords(group.alt)) {
      addError(`${group.name} C2 altitude words mismatch`);
    }
    if (entry.trackName !== compass8(group.heading)) {
      addError(`${group.name} C2 track mismatch`);
    }
    if (entry.trackIncluded !== (trackMode === 'PER_GROUP')) {
      addError(`${group.name} C2 track inclusion mismatch`);
    }
    if (entry.declaration !== 'HOSTILE') addError(`${group.name} C2 declaration mismatch`);
    if (entry.fillIns !== contactsFillIn(group)) {
      addError(`${group.name} C2 fill-in mismatch`);
    }
    if (entry.textLine !== expectedGroupText(group, entry.includeBe, trackMode)) {
      addError(`${group.name} C2 text line mismatch`);
    }
    if (entry.speakLine !== expectedGroupSpeak(group, entry.includeBe, trackMode)) {
      addError(`${group.name} C2 spoken line mismatch`);
    }
    if (!picture.text.includes(entry.textLine)) {
      addError(`${group.name} C2 text line is missing from PICTURE`);
    }
    if (!picture.speak.includes(entry.speakLine)) {
      addError(`${group.name} C2 spoken line is missing from PICTURE`);
    }
    if (entry.includeBe && !picture.text.includes(`BULLSEYE ${beDigits}`)) {
      addError(`${group.name} C2 BULLSEYE is missing from PICTURE`);
    }
    if (entry.includeBe && !picture.speak.includes(`BULLSEYE ${beVoice}`)) {
      addError(`${group.name} spoken BULLSEYE is missing from PICTURE`);
    }
  }

  const formationCall = buildFormationCall(
    scenario.formation,
    trackMode === 'COMMON' ? commonTrack : null,
  );
  if (!picture.text.startsWith(`${scenario.controller}, ${formationCall}`)) {
    addError('C2 PICTURE does not start with the controller callsign and formation call');
  }
  if (!picture.speak.startsWith(`${formatCallsignForSpeech(scenario.controller)}, ${formationCall}`)) {
    addError('C2 PICTURE speech does not start with the controller callsign and formation call');
  }
  if (trackMode === 'OMIT') {
    if (picture.text.includes('TRACK ')) addError('C2 PICTURE voices TRACK while all GROUPs are HOT');
    if (picture.speak.includes('TRACK ')) addError('C2 PICTURE speech voices TRACK while all GROUPs are HOT');
  } else if (trackMode === 'COMMON') {
    const textTrackCount = picture.text.split(`TRACK ${commonTrack}`).length - 1;
    const speakTrackCount = picture.speak.split(`TRACK ${commonTrack}`).length - 1;
    if (textTrackCount !== 1) addError('C2 PICTURE must voice the common TRACK exactly once');
    if (speakTrackCount !== 1) addError('C2 PICTURE speech must voice the common TRACK exactly once');
  }

  if (directive.targetGroupId !== target.id) {
    addError('C2 TARGET directive points at the wrong GROUP');
  }
  if (directive.targetName !== target.name) {
    addError('C2 TARGET directive name mismatch');
  }
  if (directive.text !== `${callsign}, TARGET ${target.name}.`) {
    addError('C2 TARGET text mismatch');
  }
  if (directive.speak !== `${formatCallsignForSpeech(callsign)}, TARGET ${target.name}.`) {
    addError('C2 TARGET speech mismatch');
  }
  if (!picture.groups.some((entry) => entry.groupId === target.id)) {
    addError('C2 TARGET GROUP is absent from the PICTURE');
  }

  for (const message of [picture, directive]) {
    for (const field of ['text', 'speak']) {
      const token = forbiddenToken(message[field]);
      if (token) addError(`C2 ${message.kind} ${field} contains forbidden token ${token}`);
    }
  }
}

function validateFlightMessages(scenario, addError) {
  const {
    groups,
    callsign,
    flightLead,
    controller,
    c2TargetGroupId,
    c2Messages,
    flightMessages,
    otherFlight,
    otherFlightMessage,
    radioSequence,
  } = scenario;

  if (!flightLead || flightLead === callsign || flightLead === controller) {
    addError('Flight lead callsign is missing or conflicts with the player or controller');
    return;
  }
  const playerParts = callsign.split(/[ -]/);
  const leadParts = flightLead.split(/[ -]/);
  const [playerBase] = playerParts;
  const [leadBase] = leadParts;
  const playerNumber = playerParts.at(-1);
  const leadNumber = leadParts.at(-1);
  if (playerBase !== leadBase) {
    addError('Player and flight lead must share a callsign base');
  }
  const validPairs = [
    ['1', '2'],
    ['3', '4'],
  ];
  if (!validPairs.some(([lead, player]) => lead === leadNumber && player === playerNumber)) {
    addError('Player must be -2 or -4 with a -1 or -3 flight lead');
  }
  if (!Array.isArray(flightMessages) || flightMessages.length !== 2) {
    addError('Flight comms must contain a PICTURE request and a TARGETED update');
    return;
  }

  const [pictureRequest, targeting] = flightMessages;
  if (pictureRequest.kind !== 'picture-request' || targeting.kind !== 'targeted') {
    addError('Flight comms order must be PICTURE request then TARGETED');
  }
  if (pictureRequest.speaker !== flightLead || targeting.speaker !== flightLead) {
    addError('Flight comms speaker is not the flight lead');
  }
  if (
    pictureRequest.net !== 'c2' ||
    pictureRequest.voice !== 'flight' ||
    targeting.net !== 'c2' ||
    targeting.voice !== 'flight'
  ) {
    addError('Flight lead net/voice mapping is wrong');
  }

  const expected = buildFlightMessages(scenario);
  if (JSON.stringify(expected) !== JSON.stringify(flightMessages)) {
    addError('Stored flight comms are stale or inconsistent with scenario data');
  }

  if (pictureRequest.text !== `${controller}, ${flightLead}, PICTURE.`) {
    addError('Flight lead PICTURE request text mismatch');
  }
  if (
    pictureRequest.speak !==
    `${formatCallsignForSpeech(controller)}, ${formatCallsignForSpeech(flightLead)}, PICTURE.`
  ) {
    addError('Flight lead PICTURE request speech mismatch');
  }

  if (targeting.targetGroupId === c2TargetGroupId) {
    addError('Flight lead TARGETED must not use the player TARGET GROUP');
  }
  const leadTarget = groups.find((group) => group.id === targeting.targetGroupId);
  if (!leadTarget) {
    addError('Flight lead TARGETED GROUP does not exist');
  } else {
    if (targeting.targetName !== leadTarget.name) {
      addError('Flight lead TARGETED name mismatch');
    }
    if (targeting.text !== `${flightLead}, TARGETED ${leadTarget.name}.`) {
      addError('Flight lead TARGETED text mismatch');
    }
    if (
      targeting.speak !==
      `${formatCallsignForSpeech(flightLead)}, TARGETED ${leadTarget.name}.`
    ) {
      addError('Flight lead TARGETED speech mismatch');
    }
  }

  if (otherFlight) {
    if (!otherFlight.callsign) {
      addError('Other flight callsign is missing');
      return;
    }
    if (
      otherFlight.callsign === callsign ||
      otherFlight.callsign === flightLead ||
      otherFlight.callsign === controller
    ) {
      addError('Other flight callsign conflicts with the player, flight lead, or controller');
    }
    if (!otherFlightMessage || otherFlightMessage.kind !== 'flight-update') {
      addError('Other flight update is missing');
    } else {
      const expectedOther = buildOtherFlightMessage(scenario);
      if (JSON.stringify(expectedOther) !== JSON.stringify(otherFlightMessage)) {
        addError('Stored other flight update is stale or inconsistent with scenario data');
      }
      if (otherFlightMessage.speaker !== otherFlight.callsign) {
        addError('Other flight update speaker mismatch');
      }
      if (otherFlightMessage.net !== 'c2' || otherFlightMessage.voice !== 'c2') {
        addError('Other flight net/voice mapping is wrong');
      }
      if (groups.some((group) => otherFlightMessage.text.includes(group.name))) {
        addError('Other flight update must not reference a PICTURE GROUP');
      }
      for (const field of ['text', 'speak']) {
        const token = forbiddenToken(otherFlightMessage[field]);
        if (token) addError(`Other flight ${field} contains forbidden token ${token}`);
      }
    }
  } else {
    if (otherFlightMessage) {
      addError('Other flight update must be absent when the other flight is disabled');
    }
  }

  const sortMessages = scenario.sortMessages ?? [];
  const expectedSequence = otherFlight
    ? [
        pictureRequest,
        c2Messages[0],
        targeting,
        otherFlightMessage,
        c2Messages[1],
        ...sortMessages,
      ]
    : [pictureRequest, c2Messages[0], targeting, c2Messages[1], ...sortMessages];
  const expectedLength = (otherFlight ? 5 : 4) + sortMessages.length;
  if (!Array.isArray(radioSequence) || radioSequence.length !== expectedLength) {
    addError(`Radio sequence must contain ${expectedLength} transmissions`);
  } else if (JSON.stringify(radioSequence) !== JSON.stringify(expectedSequence)) {
    addError('Radio sequence is stale or out of order');
  }

  for (const message of flightMessages) {
    for (const field of ['text', 'speak']) {
      const token = forbiddenToken(message[field]);
      if (token) addError(`Flight ${message.kind} ${field} contains forbidden token ${token}`);
    }
  }
}

function validateSort(scenario, addError) {
  const {
    sort,
    sortAck,
    sortMessages,
    groups,
    c2TargetGroupId,
    callsign,
    flightLead,
    otherElementLead,
    otherElementWingman,
  } = scenario;

  if (!sort) {
    if (sortAck) addError('SORT acknowledgment must be absent without a SORT');
    if (Array.isArray(sortMessages) && sortMessages.length) {
      addError('SORT comms must be absent without a SORT');
    }
    return;
  }

  const target = groups.find((group) => group.id === c2TargetGroupId);
  if (!target) {
    addError('SORT target GROUP does not exist');
    return;
  }
  if (sort.targetGroupId !== c2TargetGroupId) {
    addError('SORT target is not the C2 TARGET GROUP');
  }
  if (sort.targetName !== target.name) {
    addError('SORT target name mismatch');
  }
  if (target.contacts !== 2) {
    addError('SORT target GROUP must have two contacts');
  }
  if (!['EASTERN', 'WESTERN'].includes(sort.playerSide)) {
    addError('SORT player side must be EASTERN or WESTERN');
  }
  if (sort.otherSide !== (sort.playerSide === 'EASTERN' ? 'WESTERN' : 'EASTERN')) {
    addError('SORT element sides must be opposite');
  }
  if (!otherElementLead || !otherElementWingman) {
    addError('Other element callsigns are missing');
    return;
  }
  if (
    otherElementLead === flightLead ||
    otherElementWingman === callsign ||
    otherElementWingman === otherElementLead
  ) {
    addError('Other element callsigns conflict with the player element');
  }

  const expectedAck = buildSortAck(scenario);
  if (!sortAck || JSON.stringify(sortAck) !== JSON.stringify(expectedAck)) {
    addError('SORT acknowledgment is stale or inconsistent with scenario data');
  }
  const expectedMessages = buildSortMessages(scenario);
  if (
    !Array.isArray(sortMessages) ||
    JSON.stringify(expectedMessages) !== JSON.stringify(sortMessages)
  ) {
    addError('Stored SORT comms are stale or inconsistent with scenario data');
  }
  if (!Array.isArray(sortMessages) || sortMessages.length !== 3) {
    addError('SORT comms must contain three transmissions');
  } else {
    const [otherSort, otherSorted, playerSort] = sortMessages;
    if (otherSort.kind !== 'sort' || otherSorted.kind !== 'sorted' || playerSort.kind !== 'sort') {
      addError('SORT comms order must be SORT, SORTED, player SORT');
    }
    if (otherSort.text !== `${otherElementWingman}, SORT ${sort.otherSide}, ${target.name}.`) {
      addError('Other element SORT text mismatch');
    }
    if (otherSorted.text !== `${otherElementWingman}, SORTED ${sort.otherSide}, ${target.name}.`) {
      addError('Other element SORTED text mismatch');
    }
    if (playerSort.text !== `${callsign}, SORT ${sort.playerSide}, ${target.name}.`) {
      addError('Player SORT text mismatch');
    }
  }

  for (const message of sortMessages ?? []) {
    if (message.net !== 'flight' || message.voice !== 'flight') {
      addError('SORT net/voice mapping is wrong');
    }
    for (const field of ['text', 'speak']) {
      const token = forbiddenToken(message[field]);
      if (token) addError(`SORT ${message.kind} ${field} contains forbidden token ${token}`);
    }
  }
}

function validateAnswers(scenario, addError) {
  const { groups, callsign, c2TargetGroupId } = scenario;
  const targetGroup = groups.find((group) => group.id === c2TargetGroupId);
  if (!targetGroup) {
    addError('Target answer cannot be built without a TARGET GROUP');
    return;
  }

  const validateOne = (group, target, stored, label) => {
    const be = target?.be ?? group.be;
    const alt = target?.alt ?? group.alt;
    const answer = buildShotCall(scenario, group, target);
    const expected = answerText(scenario, group, target);
    if (!stored) {
      addError(`${label} answer is missing`);
    } else if (JSON.stringify(stored) !== JSON.stringify(answer)) {
      addError(`${label} stored answer is stale`);
    }
    if (answer.text !== expected) {
      addError(`${label} shot call text mismatch`);
    }
    if (!answer.text.startsWith(`${callsign}, FOX 3 ${group.name} BULLSEYE `)) {
      addError(`${label} shot call is missing a field`);
    }
    if (answer.beDigits !== formatBullseyeDigits(be.bearing, be.range)) {
      addError(`${label} shot call BULLSEYE is wrong`);
    }
    if (answer.altWords !== formatAltitudeWords(alt)) {
      addError(`${label} shot call altitude is wrong`);
    }
    if (answer.declaration !== 'HOSTILE') {
      addError(`${label} shot call declaration is wrong`);
    }
    const [bearingPart, rangePart] = answer.beDigits.split('/');
    const bearing = Number(bearingPart.replaceAll('-', ''));
    const range = Number(rangePart);
    if (bearing !== be.bearing || range !== be.range) {
      addError(`${label} shot call BULLSEYE does not match the target data`);
    }
    if (!answer.speak.includes(formatCallsignForSpeech(callsign))) {
      addError(`${label} spoken shot call is missing the callsign`);
    }
    if (!answer.speak.includes(formatBullseyeForSpeech(be.bearing, be.range))) {
      addError(`${label} spoken shot call is missing the BULLSEYE`);
    }
    const sort = scenario.sort?.targetGroupId === group.id ? scenario.sort : null;
    const sortPhrase = sort ? ` SORTED ${sort.playerSide},` : '';
    const combinedExpected = `${callsign}, TARGETED, FOX 3${sortPhrase} ${group.name} BULLSEYE ${answer.beDigits}, ${answer.altWords}, HOSTILE.`;
    if (answer.combinedText !== combinedExpected) {
      addError(`${label} combined TARGETED/FOX 3 call is wrong`);
    }
    if (sort && answer.text.includes('SORTED')) {
      addError(`${label} standalone shot call must not embed SORTED`);
    }
    if (sort && !answer.combinedText.includes(`SORTED ${sort.playerSide},`)) {
      addError(`${label} combined call is missing the SORT side`);
    }
    for (const field of ['text', 'speak', 'combinedText', 'combinedSpeak']) {
      const token = forbiddenToken(answer[field]);
      if (token) addError(`${label} answer ${field} contains ${token}`);
    }
  };

  for (const group of groups) {
    const firstTarget = group.contactTargets?.[0] ?? null;
    validateOne(group, firstTarget, scenario.answers?.[group.id], group.name);
    for (const contact of group.contactTargets ?? []) {
      validateOne(
        group,
        contact,
        scenario.contactAnswers?.[contact.id],
        `${group.name} ${contact.id}`,
      );
    }
  }

  const targetAnswer = buildShotCall(
    scenario,
    targetGroup,
    targetGroup.contactTargets?.[0] ?? null,
  );
  if (
    !scenario.targetAnswer ||
    JSON.stringify(scenario.targetAnswer) !== JSON.stringify(targetAnswer)
  ) {
    addError('Stored target answer is stale');
  }
  const ack = buildTargetingAck(scenario, targetGroup);
  if (!scenario.targetingAck || JSON.stringify(scenario.targetingAck) !== JSON.stringify(ack)) {
    addError('Stored TARGETED acknowledgment is stale');
  }
  if (ack.text !== `${callsign}, TARGETED ${targetGroup.name}.`) {
    addError('TARGETED acknowledgment text mismatch');
  }
}

export function validateC2Communications(scenario) {
  const errors = [];
  const warnings = [];
  const addError = (message) => errors.push(message);
  const addWarning = (message) => warnings.push(message);

  if (!scenario || typeof scenario !== 'object') {
    return { ok: false, errors: ['Scenario is missing'], warnings, summary: null };
  }
  if (!scenario.callsign || !scenario.controller) {
    addError('Callsign or controller is missing');
  }
  if (!Array.isArray(scenario.groups) || scenario.groups.length === 0) {
    return {
      ok: false,
      errors: [...errors, 'Scenario has no GROUPs'],
      warnings,
      summary: null,
    };
  }
  if (!scenario.formation) {
    return {
      ok: false,
      errors: [...errors, 'Scenario has no formation'],
      warnings,
      summary: null,
    };
  }

  validateGroups(scenario, addError, addWarning);
  validateGroupNaming(scenario, addError);
  validateFormationGeometry(scenario, addError);
  validateC2Messages(scenario, addError);
  validateFlightMessages(scenario, addError);
  validateSort(scenario, addError);
  validateAnswers(scenario, addError);

  if (scenario.validation && !scenario.validation.ok) {
    addWarning('Scenario was previously marked invalid');
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      seed: scenario.seed,
      difficulty: scenario.difficulty,
      groups: scenario.groups.length,
      formation: scenario.formation.kind,
      target: scenario.c2TargetName,
      sort: scenario.sort ? `${scenario.sort.playerSide} ${scenario.sort.targetName}` : null,
      messages: scenario.c2Messages?.length ?? 0,
      radioMessages: scenario.radioSequence?.length ?? 0,
      checkedAt: new Date().toISOString(),
    },
  };
}

export function validateShotCall(scenario, groupId, targetId = null) {
  if (!scenario) {
    return { ok: false, errors: ['Scenario is missing'], answer: null };
  }
  const group = scenario.groups?.find((item) => item.id === groupId);
  if (!group) {
    return { ok: false, errors: [`GROUP not found: ${groupId}`], answer: null };
  }
  const target = targetId
    ? group.contactTargets?.find((item) => item.id === targetId) ?? null
    : group.contactTargets?.[0] ?? null;
  const errors = [];
  if (targetId && !target) {
    errors.push(`TARGET not found: ${targetId}`);
  }
  const be = target?.be ?? group.be;
  const alt = target?.alt ?? group.alt;
  const answer = buildShotCall(scenario, group, target);
  if (answer.text !== answerText(scenario, group, target)) {
    errors.push('Shot call text does not match the current TARGET data');
  }
  if (answer.beDigits !== formatBullseyeDigits(be.bearing, be.range)) {
    errors.push('Shot call BULLSEYE does not match the current TARGET data');
  }
  if (answer.altWords !== formatAltitudeWords(alt)) {
    errors.push('Shot call altitude does not match the current TARGET data');
  }
  if (answer.declaration !== 'HOSTILE') {
    errors.push('Shot call declaration is not HOSTILE');
  }
  const [bearingPart, rangePart] = answer.beDigits.split('/');
  if (
    Number(bearingPart.replaceAll('-', '')) !== be.bearing ||
    Number(rangePart) !== be.range
  ) {
    errors.push('Shot call BULLSEYE is not the L&S B/E');
  }
  if (!answer.text.startsWith(`${scenario.callsign}, FOX 3 `)) {
    errors.push('Shot call does not start with callsign and FOX 3');
  }
  if (!answer.text.endsWith(', HOSTILE.')) {
    errors.push('Shot call does not end with HOSTILE');
  }
  const sort = scenario.sort?.targetGroupId === group.id ? scenario.sort : null;
  if (sort && answer.text.includes('SORTED')) {
    errors.push('Standalone shot call must not embed SORTED');
  }
  if (sort && !answer.combinedText.includes(`SORTED ${sort.playerSide},`)) {
    errors.push('Combined call is missing the SORT side');
  }
  if (!sort && answer.combinedText.includes('SORTED')) {
    errors.push('Combined call must not include SORTED for an unsorted GROUP');
  }
  if (sort && !scenario.sortAck) {
    errors.push('SORT acknowledgment is missing');
  }
  const stored = target
    ? scenario.contactAnswers?.[target.id]
    : scenario.answers?.[groupId];
  if (stored && JSON.stringify(stored) !== JSON.stringify(answer)) {
    errors.push('Shot call is stale relative to the stored scenario answer');
  }
  return { ok: errors.length === 0, errors, answer, targetId: target?.id ?? null };
}
