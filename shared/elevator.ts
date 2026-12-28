import { ROOM } from "./layout.ts";

/** The lift stands in the west wall and is always open: walking into it rides up to the rooftop. */
export const ELEVATOR = { x: -ROOM.halfW + 0.4, z: 0, halfWidth: 1.6, zoneX: -ROOM.halfW + 1.3 } as const;
export const ELEVATOR_EXIT = { x: ELEVATOR.zoneX + 2.2, z: 0, ry: Math.PI / 2 } as const;
export const ROOF_Y = 40;
export const ROOF_SPAWN = { x: 0, z: 5 } as const;
export function inElevatorZone(x: number, z: number): boolean {
  return x <= ELEVATOR.zoneX && Math.abs(z - ELEVATOR.z) <= ELEVATOR.halfWidth;
}
