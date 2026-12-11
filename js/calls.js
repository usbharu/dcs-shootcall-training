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
    targetGroupId: target.id,
    targetName: target.name,
    text: targetText,
    speak: targetSpeak,
  };

  return [picture, directive];
}

export function buildFlightMessages(scenario) {
  const { groups, wingman, controller, c2TargetGroupId } = scenario;
  if (!wingman) {
    throw new Error('Cannot build flight comms without a wingman callsign');
  }
  const target = groups.find((group) => group.id === c2TargetGroupId);
  if (!target) {
    throw new Error(`C2 target group not found: ${c2TargetGroupId}`);
  }
  const wingmanTarget = [...groups]
    .filter((group) => group.id !== c2TargetGroupId)
    .sort((a, b) => a.rangeFromOwn - b.rangeFromOwn)[0];
  if (!wingmanTarget) {
    throw new Error('Cannot build wingman comms without a non-target GROUP');
  }

  const pictureRequest = {
    id: 'wingman-picture-request',
    kind: 'picture-request',
    speaker: wingman,
    speakerLabel: displayCallsign(wingman),
    text: `${controller}, ${wingman}, PICTURE.`,
    speak: `${formatCallsignForSpeech(controller)}, ${formatCallsignForSpeech(wingman)}, PICTURE.`,
  };

  const targeting = {
    id: 'wingman-targeted',
    kind: 'targeted',
    speaker: wingman,
    speakerLabel: displayCallsign(wingman),
    targetGroupId: wingmanTarget.id,
    targetName: wingmanTarget.name,
    text: `${wingman}, TARGETED ${wingmanTarget.name}.`,
    speak: `${formatCallsignForSpeech(wingman)}, TARGETED ${wingmanTarget.name}.`,
  };

  return [pictureRequest, targeting];
}

export function buildShotCall(scenario, group) {
  if (!group) {
    throw new Error('Cannot build a shot call without a group');
  }
  const beDigits = formatBullseyeDigits(group.be.bearing, group.be.range);
  const beShort = formatBullseyeShort(group.be.bearing, group.be.range);
  const beVoice = formatBullseyeForSpeech(group.be.bearing, group.be.range);
  const altWords = formatAltitudeWords(group.alt);
  const callsignSpoken = formatCallsignForSpeech(scenario.callsign);

  const text = `${scenario.callsign}, FOX 3 ${group.name} BULLSEYE ${beDigits}, ${altWords}, HOSTILE.`;
  const speak = `${callsignSpoken}, FOX 3 ${group.name} BULLSEYE ${beVoice}, ${altWords.toLowerCase()}, HOSTILE.`;
  const combinedText = `${scenario.callsign}, TARGETED, FOX 3 ${group.name} BULLSEYE ${beDigits}, ${altWords}, HOSTILE.`;
  const combinedSpeak = `${callsignSpoken}, TARGETED, FOX 3 ${group.name} BULLSEYE ${beVoice}, ${altWords.toLowerCase()}, HOSTILE.`;

  return {
    groupId: group.id,
    groupName: group.name,
    beDigits,
    beShort,
    beVoice,
    altFeet: group.alt,
    altWords,
    declaration: group.declaration,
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
