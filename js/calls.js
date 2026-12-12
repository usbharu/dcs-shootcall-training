import {
  formatAltitudeWords,
  formatBullseyeDigits,
  formatBullseyeForSpeech,
  formatBullseyeShort,
  formatCallsignForSpeech,
  integerToWords,
} from './format.js';

export function buildFormationCall(formation, commonTrack = null) {
  const countWord = integerToWords(formation.count);
  const groupWord = formation.count === 2 ? 'GROUPS' : 'GROUP';
  let base;
  switch (formation.kind) {
    case 'AZIMUTH':
      base = `${countWord} ${groupWord} AZIMUTH ${integerToWords(formation.width)}`;
      break;
    case 'RANGE':
      base = `${countWord} ${groupWord} RANGE ${integerToWords(formation.depth)}`;
      break;
    case 'WALL':
      base = `${countWord} ${groupWord} WALL, ${integerToWords(formation.width)} WIDE`;
      break;
    case 'VIC':
      base = `${countWord} ${groupWord} VIC, ${integerToWords(formation.depth)} DEEP, ${integerToWords(formation.width)} WIDE`;
      break;
    case 'CHAMPAGNE':
      base = `${countWord} ${groupWord} CHAMPAGNE, ${integerToWords(formation.width)} WIDE, ${integerToWords(formation.depth)} DEEP`;
      break;
    case 'BOX':
      base = `${countWord} ${groupWord} BOX, ${integerToWords(formation.width)} WIDE, ${integerToWords(formation.depth)} DEEP`;
      break;
    default:
      base = `${countWord} ${groupWord}`;
  }
  return `${base}${commonTrack ? `, TRACK ${commonTrack}` : ''}.`;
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

export function displayCallsign(value) {
  return String(value)
    .toLowerCase()
    .replace(/(^|[\s-])([a-z0-9])/g, (_, prefix, character) => `${prefix}${character.toUpperCase()}`);
}

export function resolveTrackMode(groups) {
  if (groups.every((group) => group.aspect === 'HOT')) {
    return { trackMode: 'OMIT', commonTrack: null };
  }
  const trackNames = new Set(groups.map((group) => group.trackName));
  if (trackNames.size === 1) {
    return { trackMode: 'COMMON', commonTrack: groups[0].trackName };
  }
  return { trackMode: 'PER_GROUP', commonTrack: null };
}

export function buildC2Messages(scenario, difficulty = scenario.difficulty) {
  const target = scenario.groups.find((group) => group.id === scenario.c2TargetGroupId);
  if (!target) {
    throw new Error(`C2 target group not found: ${scenario.c2TargetGroupId}`);
  }

  const anchor = scenario.groups.find((group) => group.id === scenario.anchorGroupId);
  if (!anchor) {
    throw new Error(`C2 anchor group not found: ${scenario.anchorGroupId}`);
  }

  const orderedGroups = [anchor, ...scenario.groups.filter((group) => group.id !== anchor.id)];
  if (scenario.formation.kind === 'BOX') {
    const others = orderedGroups.slice(1);
    const center = scenario.formation.center;
    const anchorAngle = Math.atan2(anchor.x - center.x, anchor.y - center.y);
    const twoPi = Math.PI * 2;
    others.sort((a, b) => {
      const angleA = (Math.atan2(a.x - center.x, a.y - center.y) - anchorAngle + twoPi) % twoPi;
      const angleB = (Math.atan2(b.x - center.x, b.y - center.y) - anchorAngle + twoPi) % twoPi;
      return angleA - angleB;
    });
    orderedGroups.splice(1, orderedGroups.length - 1, ...others);
  }
  const { trackMode, commonTrack } = resolveTrackMode(orderedGroups);

  const formationCall = buildFormationCall(
    scenario.formation,
    trackMode === 'COMMON' ? commonTrack : null,
  );
  const pictureGroups = orderedGroups.map((group) => {
    const includeBe = difficulty === 'EASY' || group.id === anchor.id;
    const beDigits = formatBullseyeDigits(group.be.bearing, group.be.range);
    const beShort = formatBullseyeShort(group.be.bearing, group.be.range);
    const beVoice = formatBullseyeForSpeech(group.be.bearing, group.be.range);
    const altWords = formatAltitudeWords(group.alt);
    const trackText = trackMode === 'PER_GROUP' ? `, TRACK ${group.trackName}` : '';
    const fillIns = contactsFillIn(group);
    const textDesignation = includeBe ? `${group.name} BULLSEYE ${beDigits}` : group.name;
    const speakDesignation = includeBe ? `${group.name} BULLSEYE ${beVoice}` : group.name;
    const textLine = `${textDesignation}, ${altWords}${trackText}, HOSTILE${fillIns}.`;
    const speakLine = `${speakDesignation}, ${altWords.toLowerCase()}${trackText}, HOSTILE${fillIns}.`;

    return {
      groupId: group.id,
      name: group.name,
      includeBe,
      beDigits,
      beShort,
      beVoice,
      altFeet: group.alt,
      altWords,
      trackName: group.trackName,
      trackIncluded: trackMode === 'PER_GROUP',
      declaration: group.declaration,
      contacts: group.contacts,
      fillIns,
      textLine,
      speakLine,
    };
  });

  const pictureText = `${scenario.controller}, ${formationCall} ${pictureGroups.map((group) => group.textLine).join(' ')}`;
  const pictureSpeak = `${formatCallsignForSpeech(scenario.controller)}, ${formationCall} ${pictureGroups
    .map((group) => group.speakLine)
    .join(' ')}`;

  const picture = {
    id: 'picture',
    kind: 'picture',
    speaker: scenario.controller,
    speakerLabel: displayCallsign(scenario.controller),
    net: 'c2',
    voice: 'c2',
    difficulty,
    formationCall,
    trackMode,
    commonTrack,
    anchorGroupId: anchor.id,
    groups: pictureGroups,
    text: pictureText,
    speak: pictureSpeak,
  };

  const targetText = `${scenario.callsign}, TARGET ${target.name}.`;
  const targetSpeak = `${formatCallsignForSpeech(scenario.callsign)}, TARGET ${target.name}.`;

  const directive = {
    id: 'target',
    kind: 'target',
    speaker: scenario.controller,
    speakerLabel: displayCallsign(scenario.controller),
    net: 'c2',
    voice: 'c2',
    targetGroupId: target.id,
    targetName: target.name,
    text: targetText,
    speak: targetSpeak,
  };

  return [picture, directive];
}

export function buildFlightMessages(scenario) {
  const { groups, flightLead, controller, c2TargetGroupId } = scenario;
  if (!flightLead) {
    throw new Error('Cannot build flight comms without a flight lead callsign');
  }
  const target = groups.find((group) => group.id === c2TargetGroupId);
  if (!target) {
    throw new Error(`C2 target group not found: ${c2TargetGroupId}`);
  }
  const leadTarget = [...groups]
    .filter((group) => group.id !== c2TargetGroupId)
    .sort((a, b) => a.rangeFromOwn - b.rangeFromOwn)[0];
  if (!leadTarget) {
    throw new Error('Cannot build flight comms without a non-target GROUP');
  }

  const pictureRequest = {
    id: 'lead-picture-request',
    kind: 'picture-request',
    speaker: flightLead,
    speakerLabel: displayCallsign(flightLead),
    net: 'c2',
    voice: 'flight',
    text: `${controller}, ${flightLead}, PICTURE.`,
    speak: `${formatCallsignForSpeech(controller)}, ${formatCallsignForSpeech(flightLead)}, PICTURE.`,
  };

  const targeting = {
    id: 'lead-targeted',
    kind: 'targeted',
    speaker: flightLead,
    speakerLabel: displayCallsign(flightLead),
    net: 'c2',
    voice: 'flight',
    targetGroupId: leadTarget.id,
    targetName: leadTarget.name,
    text: `${flightLead}, TARGETED ${leadTarget.name}.`,
    speak: `${formatCallsignForSpeech(flightLead)}, TARGETED ${leadTarget.name}.`,
  };

  return [pictureRequest, targeting];
}

export function buildOtherFlightMessage(scenario) {
  const callsign = scenario.otherFlight?.callsign;
  if (!callsign) {
    throw new Error('Cannot build other flight comms without a callsign');
  }
  const altWords = formatAltitudeWords(25000);
  return {
    id: 'other-flight-update',
    kind: 'flight-update',
    speaker: callsign,
    speakerLabel: displayCallsign(callsign),
    net: 'c2',
    voice: 'c2',
    text: `${callsign}, FLIGHT, PUSHING EAST, ${altWords}.`,
    speak: `${formatCallsignForSpeech(callsign)}, FLIGHT, PUSHING EAST, ${altWords.toLowerCase()}.`,
  };
}

export function buildSortAck(scenario) {
  if (!scenario.sort) return null;
  const { playerSide, targetName, targetGroupId } = scenario.sort;
  return {
    text: `${scenario.callsign}, SORTED ${playerSide}, ${targetName}.`,
    speak: `${formatCallsignForSpeech(scenario.callsign)}, SORTED ${playerSide}, ${targetName}.`,
    side: playerSide,
    targetGroupId,
    targetName,
  };
}

export function buildSortMessages(scenario) {
  const { sort, flightLead, otherElementLead, otherElementWingman, callsign } = scenario;
  if (!sort) return [];
  if (!flightLead || !otherElementLead || !otherElementWingman) {
    throw new Error('Cannot build SORT comms without all element callsigns');
  }
  const { targetName, playerSide, otherSide } = sort;

  return [
    {
      id: 'other-element-sort',
      kind: 'sort',
      speaker: otherElementLead,
      speakerLabel: displayCallsign(otherElementLead),
      net: 'flight',
      voice: 'flight',
      text: `${otherElementWingman}, SORT ${otherSide}, ${targetName}.`,
      speak: `${formatCallsignForSpeech(otherElementWingman)}, SORT ${otherSide}, ${targetName}.`,
    },
    {
      id: 'other-element-sorted',
      kind: 'sorted',
      speaker: otherElementWingman,
      speakerLabel: displayCallsign(otherElementWingman),
      net: 'flight',
      voice: 'flight',
      text: `${otherElementWingman}, SORTED ${otherSide}, ${targetName}.`,
      speak: `${formatCallsignForSpeech(otherElementWingman)}, SORTED ${otherSide}, ${targetName}.`,
    },
    {
      id: 'player-sort',
      kind: 'sort',
      speaker: flightLead,
      speakerLabel: displayCallsign(flightLead),
      net: 'flight',
      voice: 'flight',
      text: `${callsign}, SORT ${playerSide}, ${targetName}.`,
      speak: `${formatCallsignForSpeech(callsign)}, SORT ${playerSide}, ${targetName}.`,
    },
  ];
}

export function buildShotCall(scenario, group, target = null) {
  if (!group) {
    throw new Error('Cannot build a shot call without a group');
  }
  const be = target?.be ?? group.be;
  const altFeet = target?.alt ?? group.alt;
  const beDigits = formatBullseyeDigits(be.bearing, be.range);
  const beShort = formatBullseyeShort(be.bearing, be.range);
  const beVoice = formatBullseyeForSpeech(be.bearing, be.range);
  const altWords = formatAltitudeWords(altFeet);
  const callsignSpoken = formatCallsignForSpeech(scenario.callsign);

  const text = `${scenario.callsign}, FOX 3 ${group.name} BULLSEYE ${beDigits}, ${altWords}, HOSTILE.`;
  const speak = `${callsignSpoken}, FOX 3 ${group.name} BULLSEYE ${beVoice}, ${altWords.toLowerCase()}, HOSTILE.`;
  const sort = scenario.sort?.targetGroupId === group.id ? scenario.sort : null;
  const sortPhrase = sort ? ` SORTED ${sort.playerSide},` : '';
  const combinedText = `${scenario.callsign}, TARGETED, FOX 3${sortPhrase} ${group.name} BULLSEYE ${beDigits}, ${altWords}, HOSTILE.`;
  const combinedSpeak = `${callsignSpoken}, TARGETED, FOX 3${sortPhrase} ${group.name} BULLSEYE ${beVoice}, ${altWords.toLowerCase()}, HOSTILE.`;

  return {
    groupId: group.id,
    targetId: target?.id ?? null,
    groupName: group.name,
    beDigits,
    beShort,
    beVoice,
    altFeet,
    altWords,
    declaration: group.declaration,
    sortedSide: sort?.playerSide ?? null,
    text,
    speak,
    combinedText,
    combinedSpeak,
  };
}

export function buildTargetingAck(scenario, group) {
  const beDigits = formatBullseyeDigits(group.be.bearing, group.be.range);
  return {
    groupId: group.id,
    groupName: group.name,
    text: `${scenario.callsign}, TARGETED ${group.name}.`,
    speak: `${formatCallsignForSpeech(scenario.callsign)}, TARGETED ${group.name}.`,
    textWithBullseye: `${scenario.callsign}, TARGETED ${group.name} BULLSEYE ${beDigits}.`,
    beDigits,
  };
}
