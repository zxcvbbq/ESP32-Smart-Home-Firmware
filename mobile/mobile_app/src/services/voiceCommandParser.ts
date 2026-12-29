import { DEFAULT_DEVICE_IDS, MqttCommandPayload } from '@repo/contracts';

export type VoiceIntentKey = 'LIGHT_ON' | 'LIGHT_OFF' | 'DOOR_OPEN' | 'DOOR_CLOSE';

/** Discriminated union returned by `parseVoiceCommand`. */
export type VoiceParseResult =
  | {
      matched: true;
      command: MqttCommandPayload;
      requiresConfirmation: boolean;
      intentKey: VoiceIntentKey;
      normalizedTranscript: string;
    }
  | {
      matched: false;
      reason: 'empty' | 'unsupported';
      normalizedTranscript: string;
    };

export function normalizeTranscript(text: string): string {
  const lowered = (text ?? '').toString().toLowerCase().normalize('NFD');
  return lowered
    .replace(/đ/g, 'd') // đ/Đ has no NFD decomposition; map manually
    .replace(/[\u0300-\u036f]/g, '') // strip combining tone/diacritic marks
    .replace(/[^a-z0-9]+/g, ' ') // punctuation/symbols → separators
    .replace(/\s+/g, ' ')
    .trim();
}

/** Intent phrase table (matched against the normalized transcript). */
const INTENT_PHRASES: readonly (readonly [VoiceIntentKey, readonly string[]])[] = [
  [
    'LIGHT_ON',
    [
      'bat den',
      'light on',
      'lights on',
      'turn on light',
      'turn on the light',
      'turn on lights',
      'switch on light',
      'switch on the light',
    ],
  ],
  [
    'LIGHT_OFF',
    [
      'tat den',
      'light off',
      'lights off',
      'turn off light',
      'turn off the light',
      'turn off lights',
      'switch off light',
      'switch off the light',
    ],
  ],
  [
    'DOOR_OPEN',
    ['mo cua', 'mo khoa cua', 'open door', 'open the door', 'unlock door', 'unlock the door'],
  ],
  [
    'DOOR_CLOSE',
    ['dong cua', 'khoa cua', 'close door', 'close the door', 'lock door', 'lock the door'],
  ],
];

function transcriptIncludes(transcript: string, phrase: string): boolean {
  return new RegExp(`(^| )${phrase}( |$)`).test(transcript);
}

/** Contract-v2.0.0 command payload per intent (`{device,id,action,data:{}}`). */
function buildIntentCommand(intentKey: VoiceIntentKey): MqttCommandPayload {
  switch (intentKey) {
    case 'LIGHT_ON':
      return { device: 'LIGHT', id: DEFAULT_DEVICE_IDS.LIGHT, action: 'ON', data: {} };
    case 'LIGHT_OFF':
      return { device: 'LIGHT', id: DEFAULT_DEVICE_IDS.LIGHT, action: 'OFF', data: {} };
    case 'DOOR_OPEN':
      return { device: 'DOOR', id: DEFAULT_DEVICE_IDS.DOOR, action: 'OPEN', data: {} };
    case 'DOOR_CLOSE':
    default:
      return { device: 'DOOR', id: DEFAULT_DEVICE_IDS.DOOR, action: 'CLOSE', data: {} };
  }
}

/** Negation tokens that must prevent accidental actuator execution (L-1). */
const NEGATION_PATTERN = /(^| )(don t|dont|do not|not|never|no|dung|khong|chua)( |$)/;

export function parseVoiceCommand(transcript: string): VoiceParseResult {
  const normalizedTranscript = normalizeTranscript(transcript);
  if (!normalizedTranscript) {
    return { matched: false, reason: 'empty', normalizedTranscript };
  }
  if (NEGATION_PATTERN.test(normalizedTranscript)) {
    return { matched: false, reason: 'unsupported', normalizedTranscript };
  }

  const matchedIntents = new Set<VoiceIntentKey>();
  for (const [intentKey, phrases] of INTENT_PHRASES) {
    if (phrases.some((phrase) => transcriptIncludes(normalizedTranscript, phrase))) {
      matchedIntents.add(intentKey);
    }
  }

  if (matchedIntents.size !== 1) {
    return { matched: false, reason: 'unsupported', normalizedTranscript };
  }

  const intentKey = matchedIntents.values().next().value as VoiceIntentKey;
  return {
    matched: true,
    command: buildIntentCommand(intentKey),
    // SECURITY: DOOR OPEN is never dispatched without explicit confirmation.
    requiresConfirmation: intentKey === 'DOOR_OPEN',
    intentKey,
    normalizedTranscript,
  };
}
