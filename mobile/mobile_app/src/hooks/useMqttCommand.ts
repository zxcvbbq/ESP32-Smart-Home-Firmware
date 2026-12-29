import { useCallback } from 'react';
import { useDevice } from '../context/DeviceContext';
import { useAuth } from '../context/AuthContext';
import type { CommandExecutionResult } from '../services/commandOrchestrator';

export type { CommandExecutionResult };

export function useMqttCommand() {
  const {
    lightFsm,
    doorFsm,
    brokerConnected,
    canSendCommands,
    sendLightCommand,
    sendDoorCommand,
    confirmLightState,
    confirmDoorState,
  } = useDevice();
  const { requireUnlock } = useAuth();

  const gatedSendDoorCommand = useCallback(
    async (targetCmd: Parameters<typeof sendDoorCommand>[0]): Promise<CommandExecutionResult> => {
      if (targetCmd === 'OPEN') {
        // L5: fail fast while offline — no auth prompt for a command that
        // could not be delivered anyway (same reason mapping as the orchestrator).
        if (!canSendCommands) {
          const reason = !brokerConnected ? 'BROKER_DOWN' : 'ESP32_OFFLINE';
          return {
            success: false,
            reason,
            error: `DOOR OPEN blocked offline: ${reason}`,
          };
        }
        if (!(await requireUnlock())) {
          return {
            success: false,
            reason: 'AUTH_REQUIRED',
            error: 'DOOR OPEN blocked: unlock gate not satisfied',
          };
        }
      }
      return sendDoorCommand(targetCmd);
    },
    [brokerConnected, canSendCommands, requireUnlock, sendDoorCommand]
  );

  return {
    sendLightCommand,
    sendDoorCommand: gatedSendDoorCommand,
    confirmLightState,
    confirmDoorState,
    isLightPending: lightFsm === 'PENDING_ON' || lightFsm === 'PENDING_OFF',
    isDoorPending: doorFsm === 'PENDING_OPEN' || doorFsm === 'PENDING_CLOSE',
    isDoorJammed: doorFsm === 'JAMMED',
  };
}
