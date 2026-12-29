import {
  ASYNC_CONFIG,
  DEFAULT_DEVICE_IDS,
  MQTT_TOPICS,
  type AccessEventPayload,
  type DoorCommand,
  type DoorState,
  type LightState,
  type MotionState,
} from '@repo/contracts';
import { parseMqttCommandPayload, RfidLogDataSchema } from '@repo/validators';
import { parseLogPayload } from './mqttLogAdapter';
import { ServerApiClient, ServerApiError } from './serverApiClient';

export interface RawServerLogEntry {
  topic?: unknown;
  raw?: unknown;
  ts_ms?: unknown;
}

export interface ColdJoinSnapshot {
  esp32Online: boolean | null;
  lightState: LightState | null;
  doorState: DoorState | null;
  doorJammed?: boolean | null;
  motionState: MotionState | null;
  lastAccessEvent: AccessEventPayload | null;
  isSecurityAlert?: boolean | null;
}

export function deriveColdJoinSnapshot(
  entries: unknown,
  nowMs: number = Date.now()
): ColdJoinSnapshot | null {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  let esp32Online: boolean | null = null;
  let lightState: LightState | null = null;
  let doorState: DoorState | null = null;
  let motionState: MotionState | null = null;
  let lastAccessEvent: AccessEventPayload | null = null;
  let foundAnyValidLog = false;
  let seenDoorLog = false;
  let unansweredDoorCmd: { action: DoorCommand; tsMs: number | null } | null = null;

  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as RawServerLogEntry;
    if (typeof rec.raw !== 'string') continue;

    if (rec.topic === MQTT_TOPICS.CMD) {
      // Only check the newest unanswered DOOR command emitted while ESP32 is online
      if (!seenDoorLog && esp32Online !== false && unansweredDoorCmd === null) {
        const parsedCmd = parseMqttCommandPayload(rec.raw);
        if (
          parsedCmd.success &&
          parsedCmd.data &&
          parsedCmd.data.device === 'DOOR' &&
          parsedCmd.data.id === DEFAULT_DEVICE_IDS.DOOR &&
          (parsedCmd.data.action === 'OPEN' || parsedCmd.data.action === 'CLOSE')
        ) {
          unansweredDoorCmd = {
            action: parsedCmd.data.action,
            tsMs: typeof rec.ts_ms === 'number' && Number.isFinite(rec.ts_ms) ? rec.ts_ms : null,
          };
        }
      }
      continue;
    }

    if (rec.topic !== MQTT_TOPICS.LOGS) continue;

    const log = parseLogPayload(rec.raw);
    if (!log) continue;
    foundAnyValidLog = true;

    if (log.device === 'SYSTEM') {
      if (esp32Online === null) {
        if (log.action === 'ONLINE') esp32Online = true;
        else if (log.action === 'OFFLINE') esp32Online = false;
      }
      continue;
    }

    // Any hardware log newer than SYSTEM/OFFLINE proves ESP32 was alive when emitted
    if (
      esp32Online === null &&
      (log.device === 'LIGHT' ||
        log.device === 'DOOR' ||
        log.device === 'MOTION_SENSOR' ||
        log.device === 'RFID_READER')
    ) {
      esp32Online = true;
    }

    if (log.device === 'LIGHT' && log.id === DEFAULT_DEVICE_IDS.LIGHT && log.success && lightState === null) {
      if (log.action === 'ON' || log.action === 'OFF') {
        lightState = log.action;
      }
    } else if (log.device === 'DOOR' && log.id === DEFAULT_DEVICE_IDS.DOOR && log.success && doorState === null) {
      if (log.action === 'OPEN') {
        doorState = 'OPEN';
        seenDoorLog = true;
      } else if (log.action === 'CLOSE' || log.action === 'CLOSED') {
        doorState = 'CLOSED';
        seenDoorLog = true;
      }
    } else if (
      log.device === 'MOTION_SENSOR' &&
      log.id === DEFAULT_DEVICE_IDS.MOTION_SENSOR &&
      motionState === null
    ) {
      if (log.action === 'MOTION_DETECTED') motionState = 'DETECTED';
      else if (log.action === 'MOTION_CLEAR') motionState = 'CLEAR';
    } else if (
      log.device === 'RFID_READER' &&
      log.id === DEFAULT_DEVICE_IDS.RFID_READER &&
      log.action === 'RFID_TAG_DETECTED' &&
      lastAccessEvent === null
    ) {
      const parsed = RfidLogDataSchema.safeParse(log.data);
      if (parsed.success) {
        lastAccessEvent = {
          uid: parsed.data.tagId,
          result: log.success ? 'GRANTED' : 'DENIED',
        };
      }
    }
  }

  if (!foundAnyValidLog) return null;

  let doorJammed: boolean | null = null;
  if (esp32Online === false) {
    doorJammed = false;
  } else if (unansweredDoorCmd !== null) {
    const targetState: DoorState = unansweredDoorCmd.action === 'OPEN' ? 'OPEN' : 'CLOSED';
    if (doorState !== null && doorState === targetState) {
      doorJammed = false;
    } else if (unansweredDoorCmd.tsMs !== null) {
      doorJammed = nowMs - unansweredDoorCmd.tsMs >= ASYNC_CONFIG.WATCHDOG_DOOR_MS ? true : null;
    }
  } else if (seenDoorLog) {
    doorJammed = false;
  }

  return {
    esp32Online,
    lightState,
    doorState,
    doorJammed,
    motionState,
    lastAccessEvent,
  };
}

export interface FetchColdJoinOptions {
  client?: ServerApiClient;
  onAuthRequired?: () => void;
}

export async function fetchServerColdJoinSnapshot(
  options: FetchColdJoinOptions = {}
): Promise<ColdJoinSnapshot | null> {
  if (!options.client) return null;

  try {
    const entries = await options.client.fetchLogs({
      limit: ASYNC_CONFIG.RING_BUFFER_MAX_SIZE,
    });
    return deriveColdJoinSnapshot(entries);
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 401) {
      options.onAuthRequired?.();
    }
    return null;
  }
}
