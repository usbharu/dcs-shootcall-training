import { createScenario } from './js/scenario.js';
import { validateC2Communications, validateShotCall } from './js/validate.js';
import { buildShotCall, resolveTrackMode } from './js/calls.js';
import { netPan } from './js/net-cue.js';
import {
  formatAltitudeWords,
  formatBullseyeDigits,
  formatBullseyeForSpeech,
  formatCallsignForSpeech,
} from './js/format.js';

const failures = [];
let checks = 0;

function check(name, condition, detail = '') {
  checks += 1;
  if (!condition) {
    failures.push({ name, detail });
  }
}

function checkEqual(name, actual, expected) {
  check(name, Object.is(actual, expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function recordFailure(name, detail) {
  checks += 1;
  failures.push({ name, detail });
}

const SEED_COUNT = 250;
const started = performance.now();

try {
  // Pure formatting checks ------------------------------------------------
  checkEqual('formatBullseyeDigits(270,15)', formatBullseyeDigits(270, 15), '2-7-0/15');
  checkEqual('formatBullseyeDigits(25,35)', formatBullseyeDigits(25, 35), '0-2-5/35');
  checkEqual('formatBullseyeDigits(5,5)', formatBullseyeDigits(5, 5), '0-0-5/5');
  checkEqual('formatAltitudeWords(25000)', formatAltitudeWords(25000), 'TWENTY-FIVE THOUSAND');
  checkEqual('formatAltitudeWords(10000)', formatAltitudeWords(10000), 'TEN THOUSAND');
  checkEqual('formatCallsignForSpeech', formatCallsignForSpeech('HORNET 1-1'), 'HORNET one one');
  check(
    'formatBullseyeForSpeech',
    formatBullseyeForSpeech(270, 15) === 'two seven zero, fifteen',
    formatBullseyeForSpeech(270, 15),
  );
  check('net cue C2 pans left', netPan('c2') < 0, String(netPan('c2')));
  check('net cue flight pans right', netPan('flight') > 0, String(netPan('flight')));

  // Track mode logic ------------------------------------------------------
  const hotGroups = [
    { aspect: 'HOT', trackName: 'NORTH' },
    { aspect: 'HOT', trackName: 'SOUTH' },
  ];
  checkEqual('track mode all HOT', resolveTrackMode(hotGroups).trackMode, 'OMIT');
  const commonGroups = [
    { aspect: 'FLANK', trackName: 'EAST' },
    { aspect: 'FLANK', trackName: 'EAST' },
  ];
  const common = resolveTrackMode(commonGroups);
  checkEqual('track mode common', common.trackMode, 'COMMON');
  checkEqual('track mode common direction', common.commonTrack, 'EAST');
  const perGroup = resolveTrackMode([
    { aspect: 'FLANK', trackName: 'EAST' },
    { aspect: 'DRAG', trackName: 'WEST' },
  ]);
  checkEqual('track mode per group', perGroup.trackMode, 'PER_GROUP');

  // Scenario and C2 checks ------------------------------------------------
  let scenarioCount = 0;
  let shotCallCount = 0;

  for (const difficulty of ['EASY', 'HARD']) {
    for (let seed = 1; seed <= SEED_COUNT; seed += 1) {
      let scenario;
      try {
        scenario = createScenario({ seed, difficulty });
      } catch (error) {
        recordFailure(`scenario ${seed} ${difficulty}`, error?.message ?? String(error));
        continue;
      }
      scenarioCount += 1;

      const report = validateC2Communications(scenario);
      check(
        `scenario ${seed} ${difficulty} fresh validation`,
        report.ok,
        report.errors.join(' / '),
      );
      if (!report.ok) continue;

      check(
        `scenario ${seed} ${difficulty} stored validation`,
        scenario.validation?.ok === true,
        'stored validation is not OK',
      );

      const [picture, directive] = scenario.c2Messages;
      check(`scenario ${seed} ${difficulty} message count`, scenario.c2Messages.length === 2);
      check(
        `scenario ${seed} ${difficulty} picture kind`,
        picture.kind === 'picture' && directive.kind === 'target',
      );
      check(
        `scenario ${seed} ${difficulty} picture is a controller broadcast`,
        picture.text.startsWith(`${scenario.controller}, `),
        picture.text,
      );
      check(
        `scenario ${seed} ${difficulty} picture is not addressed to the player`,
        !picture.text.startsWith(`${scenario.callsign}, `),
        picture.text,
      );
      check(
        `scenario ${seed} ${difficulty} C2 net and voice`,
        picture.net === 'c2' && picture.voice === 'c2',
        `${picture.net}/${picture.voice}`,
      );
      check(
        `scenario ${seed} ${difficulty} target directive`,
        directive.text === `${scenario.callsign}, TARGET ${scenario.c2TargetName}.`,
        directive.text,
      );
      check(
        `scenario ${seed} ${difficulty} target ack`,
        scenario.targetingAck.text === `${scenario.callsign}, TARGETED ${scenario.c2TargetName}.`,
        scenario.targetingAck.text,
      );
      const playerSuffix = scenario.callsign.split('-').at(-1);
      const leadSuffix = scenario.flightLead.split('-').at(-1);
      check(
        `scenario ${seed} ${difficulty} player is a wingman`,
        ['2', '4'].includes(playerSuffix),
        scenario.callsign,
      );
      check(
        `scenario ${seed} ${difficulty} flight lead pairs with the player`,
        (leadSuffix === '1' && playerSuffix === '2') ||
          (leadSuffix === '3' && playerSuffix === '4'),
        `${scenario.flightLead} / ${scenario.callsign}`,
      );
      check(
        `scenario ${seed} ${difficulty} flight message count`,
        scenario.flightMessages.length === 2,
      );
      const [pictureRequest, leadTargeted] = scenario.flightMessages;
      check(
        `scenario ${seed} ${difficulty} flight lead picture request`,
        pictureRequest.text === `${scenario.controller}, ${scenario.flightLead}, PICTURE.`,
        pictureRequest.text,
      );
      check(
        `scenario ${seed} ${difficulty} HORNET TAC NET uses Flight voice`,
        pictureRequest.net === 'c2' &&
          pictureRequest.voice === 'flight' &&
          leadTargeted.net === 'c2' &&
          leadTargeted.voice === 'flight',
        `${pictureRequest.net}/${pictureRequest.voice}`,
      );
      check(
        `scenario ${seed} ${difficulty} flight lead targets a different group`,
        leadTargeted.targetGroupId !== scenario.c2TargetGroupId,
        leadTargeted.targetName,
      );
      check(
        `scenario ${seed} ${difficulty} other flight callsign`,
        Boolean(scenario.otherFlight?.callsign) &&
          ![scenario.callsign, scenario.flightLead, scenario.controller].includes(
            scenario.otherFlight.callsign,
          ),
        scenario.otherFlight?.callsign,
      );
      check(
        `scenario ${seed} ${difficulty} other flight update`,
        scenario.otherFlightMessage?.kind === 'flight-update' &&
          scenario.otherFlightMessage.speaker === scenario.otherFlight.callsign,
        scenario.otherFlightMessage?.text,
      );
      check(
        `scenario ${seed} ${difficulty} other flight TAC NET uses C2 voice`,
        scenario.otherFlightMessage?.net === 'c2' &&
          scenario.otherFlightMessage?.voice === 'c2',
        `${scenario.otherFlightMessage?.net}/${scenario.otherFlightMessage?.voice}`,
      );
      check(
        `scenario ${seed} ${difficulty} other flight ignores the picture groups`,
        !scenario.groups.some((group) => scenario.otherFlightMessage.text.includes(group.name)),
        scenario.otherFlightMessage.text,
      );
      const expectedKinds = scenario.sort
        ? 'picture-request,picture,targeted,flight-update,target,sort,sorted,sort'
        : 'picture-request,picture,targeted,flight-update,target';
      check(
        `scenario ${seed} ${difficulty} radio sequence`,
        scenario.radioSequence.map((message) => message.kind).join(',') === expectedKinds,
        scenario.radioSequence.map((message) => message.kind).join(','),
      );
      if (scenario.sort) {
        const sortTarget = scenario.groups.find(
          (group) => group.id === scenario.sort.targetGroupId,
        );
        check(
          `scenario ${seed} ${difficulty} SORT target has two contacts`,
          sortTarget?.contacts === 2,
          String(sortTarget?.contacts),
        );
        check(
          `scenario ${seed} ${difficulty} SORT acknowledgment`,
          scenario.sortAck?.text ===
            `${scenario.callsign}, SORTED ${scenario.sort.playerSide}, ${scenario.sort.targetName}.`,
          scenario.sortAck?.text,
        );
        check(
          `scenario ${seed} ${difficulty} SORT intra uses Flight voice`,
          scenario.sortMessages.every(
            (message) => message.net === 'flight' && message.voice === 'flight',
          ),
          scenario.sortMessages.map((message) => `${message.net}/${message.voice}`).join(','),
        );
        check(
          `scenario ${seed} ${difficulty} SORT element sides differ`,
          scenario.sort.playerSide !== scenario.sort.otherSide,
          `${scenario.sort.playerSide}/${scenario.sort.otherSide}`,
        );
        const targetAnswer = scenario.answers[scenario.c2TargetGroupId];
        check(
          `scenario ${seed} ${difficulty} FOX 3 stays plain`,
          !targetAnswer.text.includes('SORTED'),
          targetAnswer.text,
        );
        check(
          `scenario ${seed} ${difficulty} combined call carries SORTED`,
          targetAnswer.combinedText.includes(
            `FOX 3 SORTED ${scenario.sort.playerSide},`,
          ),
          targetAnswer.combinedText,
        );
      }

      for (const group of scenario.groups) {
        check(
          `scenario ${seed} ${difficulty} ${group.name} contact targets`,
          Array.isArray(group.contactTargets) &&
            group.contactTargets.length === group.contacts,
          `${group.contactTargets?.length}/${group.contacts}`,
        );
        check(
          `scenario ${seed} ${difficulty} ${group.name} target ids`,
          new Set(group.contactTargets.map((target) => target.id)).size ===
            group.contacts,
        );
      }

      const { trackMode, commonTrack } = resolveTrackMode(scenario.groups);
      checkEqual(
        `scenario ${seed} ${difficulty} track mode`,
        picture.trackMode,
        trackMode,
      );
      if (trackMode === 'OMIT') {
        check(
          `scenario ${seed} ${difficulty} HOT track omitted`,
          !picture.text.includes('TRACK '),
          picture.text,
        );
      } else if (trackMode === 'COMMON') {
        const count = picture.text.split(`TRACK ${commonTrack}`).length - 1;
        checkEqual(`scenario ${seed} ${difficulty} common track count`, count, 1);
      } else {
        for (const group of scenario.groups) {
          check(
            `scenario ${seed} ${difficulty} ${group.name} track present`,
            picture.text.includes(`TRACK ${group.trackName}`),
            picture.text,
          );
        }
      }

      for (const entry of picture.groups) {
        check(
          `scenario ${seed} ${difficulty} ${entry.name} line in picture`,
          picture.text.includes(entry.textLine),
          entry.textLine,
        );
        check(
          `scenario ${seed} ${difficulty} ${entry.name} spoken line in picture`,
          picture.speak.includes(entry.speakLine),
          entry.speakLine,
        );
        if (entry.includeBe) {
          check(
            `scenario ${seed} ${difficulty} ${entry.name} spoken B/E`,
            picture.speak.includes(`BULLSEYE ${entry.beVoice}`),
            picture.speak,
          );
        }
      }

      for (const group of scenario.groups) {
        const answerReport = validateShotCall(scenario, group.id);
        check(
          `scenario ${seed} ${difficulty} ${group.name} shot call`,
          answerReport.ok,
          answerReport.errors.join(' / '),
        );
        shotCallCount += 1;
        for (const contact of group.contactTargets ?? []) {
          const contactReport = validateShotCall(scenario, group.id, contact.id);
          check(
            `scenario ${seed} ${difficulty} ${contact.id} shot call`,
            contactReport.ok,
            contactReport.errors.join(' / '),
          );
          const contactAnswer = buildShotCall(scenario, group, contact);
          check(
            `scenario ${seed} ${difficulty} ${contact.id} target B/E`,
            contactAnswer.beDigits ===
              formatBullseyeDigits(contact.be.bearing, contact.be.range),
            contactAnswer.beDigits,
          );
          shotCallCount += 1;
        }
        const answer = buildShotCall(scenario, group);
        check(
          `scenario ${seed} ${difficulty} ${group.name} answer text`,
          answer.text.includes(group.name) &&
            answer.text.includes(formatBullseyeDigits(group.be.bearing, group.be.range)) &&
            answer.text.includes(formatAltitudeWords(group.alt)) &&
            answer.text.endsWith(', HOSTILE.'),
          answer.text,
        );
      }

      for (const token of ['undefined', 'NaN', '[object', 'null']) {
        check(
          `scenario ${seed} ${difficulty} no ${token}`,
          !picture.text.includes(token) &&
            !picture.speak.includes(token) &&
            !directive.text.includes(token) &&
            !directive.speak.includes(token),
          'forbidden token found',
        );
      }
    }
  }

  // Reproducibility -------------------------------------------------------
  const a = createScenario({ seed: 1234, difficulty: 'EASY' });
  const b = createScenario({ seed: 1234, difficulty: 'EASY' });
  checkEqual(
    'seeded scenario reproducibility',
    JSON.stringify(a.groups.map((group) => [group.name, group.be, group.alt])),
    JSON.stringify(b.groups.map((group) => [group.name, group.be, group.alt])),
  );

  // Negative tests: the validator must reject corrupted comms ------------
  const base = createScenario({ seed: 99, difficulty: 'EASY' });

  const brokenAltitude = structuredClone(base);
  brokenAltitude.groups[0].alt += 1000;
  check(
    'validator rejects changed altitude',
    !validateC2Communications(brokenAltitude).ok,
    'validator accepted stale altitude',
  );

  const brokenTarget = structuredClone(base);
  brokenTarget.c2Messages[1].targetName = 'WRONG GROUP';
  check(
    'validator rejects wrong TARGET name',
    !validateC2Communications(brokenTarget).ok,
    'validator accepted wrong TARGET name',
  );

  const brokenBullseye = structuredClone(base);
  brokenBullseye.c2Messages[0].groups[0].beDigits = '9-9-9/99';
  check(
    'validator rejects wrong BULLSEYE',
    !validateC2Communications(brokenBullseye).ok,
    'validator accepted wrong BULLSEYE',
  );

  const brokenGroup = structuredClone(base);
  brokenGroup.groups[0].name = 'BROKEN GROUP';
  check(
    'validator rejects changed GROUP name',
    !validateC2Communications(brokenGroup).ok,
    'validator accepted changed GROUP name',
  );

  const brokenTargetId = structuredClone(base);
  const other = brokenTargetId.groups.find((group) => group.id !== brokenTargetId.c2TargetGroupId);
  brokenTargetId.c2TargetGroupId = other.id;
  check(
    'validator rejects changed TARGET group id',
    !validateC2Communications(brokenTargetId).ok,
    'validator accepted changed TARGET group id',
  );

  const brokenLeadTarget = structuredClone(base);
  brokenLeadTarget.flightMessages[1].targetGroupId = brokenLeadTarget.c2TargetGroupId;
  check(
    'validator rejects lead targeting the player GROUP',
    !validateC2Communications(brokenLeadTarget).ok,
    'validator accepted lead targeting the player GROUP',
  );

  const noTraffic = createScenario({ seed: 1234, difficulty: 'EASY', otherFlightEnabled: false });
  const noTrafficReport = validateC2Communications(noTraffic);
  check(
    'other flight can be disabled',
    noTraffic.otherFlight === null && noTraffic.otherFlightMessage === null,
    noTraffic.otherFlightMessage?.text,
  );
  check(
    'disabled other flight keeps four transmissions',
    noTraffic.radioSequence.map((message) => message.kind).join(',') ===
      'picture-request,picture,targeted,target',
    noTraffic.radioSequence.map((message) => message.kind).join(','),
  );
  check(
    'disabled other flight validates',
    noTrafficReport.ok,
    noTrafficReport.errors.join(' / '),
  );
  const withTraffic = createScenario({ seed: 1234, difficulty: 'EASY' });
  check(
    'other flight setting preserves the scenario',
    noTraffic.c2TargetGroupId === withTraffic.c2TargetGroupId &&
      JSON.stringify(noTraffic.groups) === JSON.stringify(withTraffic.groups),
    'scenario changed when the other flight was disabled',
  );

  const sorted = createScenario({ seed: 1234, difficulty: 'EASY', sortPattern: 'on' });
  check('SORT pattern can be forced on', Boolean(sorted.sort));
  check(
    'SORT target has two contacts',
    sorted.groups.find((group) => group.id === sorted.c2TargetGroupId)?.contacts === 2,
  );
  check(
    'SORT comms are present in order',
    sorted.sortMessages.map((message) => message.kind).join(',') === 'sort,sorted,sort',
    sorted.sortMessages.map((message) => message.kind).join(','),
  );
  check(
    'SORT ack and plain FOX 3 are separate',
    sorted.sortAck?.text ===
      `${sorted.callsign}, SORTED ${sorted.sort.playerSide}, ${sorted.sort.targetName}.` &&
      !sorted.answers[sorted.c2TargetGroupId].text.includes('SORTED'),
    sorted.sortAck?.text,
  );

  const sortedNoTraffic = createScenario({
    seed: 2,
    difficulty: 'EASY',
    sortPattern: 'on',
    otherFlightEnabled: false,
  });
  check(
    'SORT without the other flight keeps seven transmissions',
    sortedNoTraffic.radioSequence.map((message) => message.kind).join(',') ===
      'picture-request,picture,targeted,target,sort,sorted,sort',
    sortedNoTraffic.radioSequence.map((message) => message.kind).join(','),
  );
  check(
    'SORT without the other flight validates',
    validateC2Communications(sortedNoTraffic).ok,
    validateC2Communications(sortedNoTraffic).errors.join(' / '),
  );

  const unsorted = createScenario({ seed: 1234, difficulty: 'EASY', sortPattern: 'off' });
  check(
    'SORT pattern can be forced off',
    unsorted.sort === null && unsorted.sortAck === null && unsorted.sortMessages.length === 0,
  );
  check(
    'unsorted radio sequence has no SORT',
    !unsorted.radioSequence.some((message) => message.kind === 'sort' || message.kind === 'sorted'),
  );

  // Summary ---------------------------------------------------------------
  const elapsed = Math.round(performance.now() - started);
  const ok = failures.length === 0;
  const summaryTitle = document.getElementById('summary-title');
  const summaryDetail = document.getElementById('summary-detail');
  const output = document.getElementById('output');

  summaryTitle.textContent = ok ? 'PASS' : `FAIL (${failures.length})`;
  summaryTitle.className = ok ? 'pass' : 'fail';
  summaryDetail.textContent = ok
    ? `${checks} checks · ${scenarioCount} scenarios · ${shotCallCount} shot calls · ${elapsed} ms`
    : `${failures.length} failures out of ${checks} checks · ${scenarioCount} scenarios · ${elapsed} ms`;

  if (ok) {
    const sample = createScenario({ seed: 1234, difficulty: 'EASY' });
    output.textContent = [
      'All checks passed.',
      '',
      'Sample scenario (seed 1234, EASY):',
      `  formation : ${sample.formation.kind}`,
      `  target    : ${sample.c2TargetName}`,
      `  picture   : ${sample.c2Messages[0].text}`,
      `  target msg: ${sample.c2Messages[1].text}`,
      `  flight    : ${sample.flightMessages[0].text}`,
      `  lead      : ${sample.flightMessages[1].text}`,
      `  other     : ${sample.otherFlightMessage.text}`,
      `  answer    : ${sample.targetAnswer.text}`,
      `  speak     : ${sample.c2Messages[0].speak}`,
    ].join('\n');
    document.title = `PASS · ${checks} checks`;
  } else {
    output.textContent = failures
      .slice(0, 100)
      .map((failure, index) => `${index + 1}. ${failure.name}\n   ${failure.detail}`)
      .join('\n\n');
    if (failures.length > 100) {
      output.textContent += `\n\n… ${failures.length - 100} more failures`;
    }
    document.title = `FAIL · ${failures.length} failures`;
    console.error('[SELF TESTS] failures', failures);
  }
} catch (error) {
  const summaryTitle = document.getElementById('summary-title');
  const summaryDetail = document.getElementById('summary-detail');
  const output = document.getElementById('output');
  summaryTitle.textContent = 'ERROR';
  summaryTitle.className = 'fail';
  summaryDetail.textContent = error?.message ?? String(error);
  output.textContent = `${error?.stack ?? error}`;
  document.title = 'ERROR · self tests';
  console.error('[SELF TESTS] crashed', error);
}
